import { Injectable, Logger } from '@nestjs/common';
import { Prisma, ZaloJob } from '@prisma/client';
import { randomInt } from 'node:crypto';
import { TaskAccessPolicy } from '../../../common/auth/task-access.policy';
import type { AuthenticatedUser } from '../../../common/auth/auth.types';
import { PrismaService } from '../../../database/prisma.service';
import { zaloLock } from './zalo-account.service';
import { ZaloApi, ZaloApiError } from './zalo-api';
import {
  ACTIVE_TASK_STATES,
  DAY,
  EVENT_KINDS,
  IMPORTANT_KINDS,
  limitedMessage,
  localClock,
  localTime,
  nextAllowed,
  objectOf,
  preferences,
  renderZalo,
  ZALO_TITLES,
  ZaloKind,
  ZALO_ZONE,
} from './zalo-domain';
import { ZaloTaskSummaries } from './zalo-task-summaries';

const MAX_ATTEMPTS = 5;
const SENDING_LEASE_MS = 60_000;
const EXPLICIT_KINDS = new Set(['TEST', 'LINKED']);
const REMINDER_KINDS = new Set(['DUE_TODAY', 'OVERDUE']);
const CLOCK = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: ZALO_ZONE,
});

export const DEFAULT_TEMPLATES: Record<string, string> = {
  TASK_ASSIGNED:
    '{title}\nĐồng chí có nhiệm vụ mới để xử lý.\n{task_code}\n{deadline}',
  ACTIVE_TASK_ASSIGNED:
    '{title}\nĐồng chí được bổ sung vào nhiệm vụ đang thực hiện.\n{task_code}\n{deadline}',
  ASSIGNEE_CHANGED: '{title}\n{task_code}',
  TEAM_INVITED: '{title}\n{task_code}',
  SUBMISSION_RECEIVED:
    '{title}\nĐồng chí có kết quả công việc mới được nộp.\n{task_code}',
  SUBMISSION_RETURNED:
    '{title}\nKết quả nhiệm vụ cần được bổ sung.\n{task_code}',
  DUE_TODAY: '{title}\n{summary}',
  OVERDUE: '{title}\n{summary}',
  DEFAULT: '{title}\n{task_code}\n{deadline}\n{summary}',
};

export const TEMPLATE_VARIABLES = ['title', 'task_code', 'deadline', 'summary'];

export const settingsOf = (value: unknown) => {
  const row = objectOf(value);
  const limit = (key: string, fallback: number, upper: number) => {
    const v = row[key];
    return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= upper
      ? v
      : fallback;
  };
  const fromEnv = Number(process.env.ZALO_MONTHLY_MESSAGE_LIMIT);
  return {
    monthlyLimit: limit(
      'monthlyLimit',
      Number.isSafeInteger(fromEnv) && fromEnv >= 1 ? fromEnv : 1000,
      1_000_000,
    ),
    userDailyLimit: limit('userDailyLimit', 12, 100),
    allowUrgent: row.allowUrgent === true,
  };
};

@Injectable()
export class ZaloDeliveryService {
  private readonly logger = new Logger(ZaloDeliveryService.name);
  private running = false;

  constructor(
    private readonly db: PrismaService,
    private readonly api: ZaloApi,
    private readonly access: TaskAccessPolicy,
    private readonly summaries: ZaloTaskSummaries,
  ) {}

  async run() {
    if (!this.api.enabled || this.running) return;
    this.running = true;
    try {
      await this.db.zaloJob.updateMany({
        where: {
          status: 'PROCESSING',
          startedAt: { lt: new Date(Date.now() - SENDING_LEASE_MS) },
        },
        data: {
          status: 'FAILED',
          failedAt: new Date(),
          errorCode: 'SEND_UNCONFIRMED',
        },
      });
      for (let index = 0; index < 5; index++) {
        const job = await this.claim();
        if (!job) break;
        await this.deliver(job);
      }
    } catch {
      this.logger.warn('zalo_delivery_cycle_failed');
    } finally {
      this.running = false;
    }
  }

  async importNotifications(notificationId?: string) {
    if (!this.api.enabled) return;
    await this.db.$executeRaw`
      INSERT INTO zalo_jobs (id, user_id, key, kind, task_id, priority, expires_at, created_at)
      SELECT gen_random_uuid(), n.recipient_id, 'event:' || n.business_event_id || ':' || n.recipient_id,
        CASE
          WHEN e.kind = 'ASSIGNEE_CHANGED' AND n.recipient_id::text = e.after->>'primaryAssigneeId'
            AND t.status = 'IN_PROGRESS' THEN 'ACTIVE_TASK_ASSIGNED'
          WHEN e.kind = 'ASSIGNEE_CHANGED' AND n.type::text = 'TASK_UPDATED' THEN 'ASSIGNEE_CHANGED'
          ELSE n.type::text
        END,
        n.task_id, CASE WHEN n.type IN ('TASK_ASSIGNED', 'SUBMISSION_RECEIVED', 'SUBMISSION_RETURNED',
          'TEAM_INVITED') OR e.kind = 'ASSIGNEE_CHANGED' THEN 5 ELSE 0 END,
        n.created_at + interval '72 hours', n.created_at
      FROM notifications n
      JOIN zalo_links l ON l.user_id = n.recipient_id AND l.bot_id = ${this.api.botId}
        AND l.chat_id IS NOT NULL AND l.enabled AND l.linked_at <= n.created_at
      LEFT JOIN task_events e ON e.id = n.business_event_id
      LEFT JOIN tasks t ON t.id = n.task_id
      WHERE n.type::text IN (${Prisma.join(EVENT_KINDS)})
        AND ${notificationId ? Prisma.sql`n.id = ${notificationId}::uuid` : Prisma.sql`n.created_at > now() - interval '24 hours'`}
        AND (e.actor_id IS NULL OR e.actor_id <> n.recipient_id)
        AND NOT EXISTS (SELECT 1 FROM zalo_jobs j
          WHERE j.key = 'event:' || n.business_event_id || ':' || n.recipient_id)
      ORDER BY n.created_at ASC
      LIMIT 500
      ON CONFLICT (key) DO NOTHING`;
  }

  async importTaskEvents(eventId?: string) {
    if (!this.api.enabled) return;
    const kinds = [
      'DETAILS_UPDATED',
      'PRIORITY_CHANGED',
      'STARTED',
      'REOPENED',
      'CANCELLED',
      'COMPLETED',
      'STATUS_CHANGED',
      'ASSIGNEE_CHANGED',
      'TYPE_CHANGED',
    ];
    await this.db.$executeRaw`
      INSERT INTO zalo_jobs (id, user_id, key, kind, task_id, priority, expires_at, created_at)
      SELECT gen_random_uuid(), l.user_id, 'event:' || e.id || ':' || l.user_id,
        CASE
          WHEN e.kind = 'ASSIGNEE_CHANGED' AND l.user_id::text = e.after->>'primaryAssigneeId'
            AND t.status = 'IN_PROGRESS' THEN 'ACTIVE_TASK_ASSIGNED'
          WHEN e.kind = 'ASSIGNEE_CHANGED' AND l.user_id::text = e.after->>'primaryAssigneeId' THEN 'TASK_ASSIGNED'
          WHEN e.kind = 'ASSIGNEE_CHANGED' THEN 'ASSIGNEE_CHANGED'
          ELSE 'TASK_UPDATED'
        END, t.id, CASE WHEN e.kind = 'ASSIGNEE_CHANGED' THEN 5 ELSE 0 END,
        e.created_at + interval '72 hours', e.created_at
      FROM task_events e
      JOIN tasks t ON t.id = e.task_id AND t.archived_at IS NULL AND t.type <> 'PERSONAL'
      JOIN LATERAL (
        SELECT t.created_by_id AS user_id
        UNION SELECT t.primary_assignee_id
        UNION SELECT NULLIF(e.before->>'primaryAssigneeId', '')::uuid
        UNION SELECT p.user_id FROM task_participants p
          WHERE p.task_id = t.id AND p.invitation_status = 'ACCEPTED'
      ) recipient ON recipient.user_id <> e.actor_id
      JOIN zalo_links l ON l.user_id = recipient.user_id AND l.bot_id = ${this.api.botId}
        AND l.chat_id IS NOT NULL AND l.enabled AND l.linked_at <= e.created_at
      WHERE e.kind IN (${Prisma.join(kinds)})
        AND ${eventId ? Prisma.sql`e.id = ${eventId}::uuid` : Prisma.sql`e.created_at > now() - interval '24 hours'`}
        AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.business_event_id = e.id AND n.recipient_id = l.user_id)
        AND NOT EXISTS (SELECT 1 FROM zalo_jobs j WHERE j.key = 'event:' || e.id || ':' || l.user_id)
      ORDER BY e.created_at ASC
      LIMIT 500
      ON CONFLICT (key) DO NOTHING`;
  }

  private claim() {
    return this.db.$transaction(async (tx) => {
      await zaloLock(tx, 2);
      const now = new Date();
      await tx.zaloJob.updateMany({
        where: { status: 'PENDING', expiresAt: { lte: now } },
        data: { status: 'SKIPPED', errorCode: 'EXPIRED' },
      });
      if (await this.providerPaused(tx, now)) return null;
      const job = await tx.zaloJob.findFirst({
        where: { status: 'PENDING', nextAttemptAt: { lte: now } },
        orderBy: [
          { priority: 'desc' },
          { nextAttemptAt: 'asc' },
          { id: 'asc' },
        ],
      });
      if (!job) return null;
      const claimed = await tx.zaloJob.updateMany({
        where: { id: job.id, status: 'PENDING' },
        data: { status: 'PROCESSING', startedAt: now },
      });
      return claimed.count === 1 ? job : null;
    });
  }

  private async deliver(job: ZaloJob) {
    const now = new Date();
    const link = await this.db.zaloLink.findUnique({
      where: { userId: job.userId },
      include: { user: true },
    });
    if (
      !link?.chatId ||
      link.botId !== this.api.botId ||
      link.user.status !== 'ACTIVE' ||
      !link.linkedAt ||
      link.linkedAt > job.createdAt
    ) {
      await this.finish(job.id, { status: 'SKIPPED', errorCode: 'UNLINKED' });
      return;
    }
    const explicit = EXPLICIT_KINDS.has(job.kind);
    const pref = preferences(link.preferences);
    const kind =
      job.kind === 'URGENT' ? 'ANNOUNCEMENT' : (job.kind as ZaloKind);
    const config = await this.db.zaloConfig.findUnique({ where: { id: 1 } });
    const settings = settingsOf(config?.settings);
    if (!explicit) {
      const urgent = job.kind === 'URGENT';
      if (
        !link.enabled ||
        !pref.types[kind] ||
        (pref.importantOnly && !urgent && !IMPORTANT_KINDS.has(kind))
      ) {
        await this.finish(job.id, {
          status: 'SKIPPED',
          errorCode: 'PREFERENCE_DISABLED',
        });
        return;
      }
      const allowed =
        urgent && pref.allowUrgent && settings.allowUrgent
          ? now
          : nextAllowed(now, pref);
      if (allowed > now) {
        await this.finish(job.id, {
          status: 'PENDING',
          nextAttemptAt: allowed,
          startedAt: null,
        });
        return;
      }
    }
    const text = await this.compose(
      job,
      { ...link.user, username: link.user.email, sessionId: '' },
      config?.templates,
    );
    if (!text) {
      await this.finish(job.id, {
        status: 'SKIPPED',
        errorCode: 'NO_LONGER_RELEVANT',
      });
      return;
    }
    const reservation = await this.db.$transaction(async (tx) => {
      await zaloLock(tx, 2);
      const claim = await tx.zaloJob.findUnique({
        where: { id: job.id },
        select: { status: true, startedAt: true },
      });
      if (
        claim?.status !== 'PROCESSING' ||
        !claim.startedAt ||
        claim.startedAt.getTime() <= Date.now() - SENDING_LEASE_MS
      )
        return 'CLAIM_EXPIRED';
      const current = await tx.zaloLink.findUnique({
        where: { userId: job.userId },
        include: { user: { select: { status: true } } },
      });
      if (
        current?.chatId !== link.chatId ||
        current.botId !== this.api.botId ||
        current.linkedAt?.getTime() !== link.linkedAt?.getTime() ||
        current.user.status !== 'ACTIVE'
      )
        return 'UNLINKED';
      if (!explicit && !current.enabled) return 'PREFERENCE_DISABLED';
      if (pref.groupUpdates && job.kind === 'TASK_UPDATED' && job.taskId) {
        const duplicate = await tx.zaloJob.findFirst({
          where: {
            userId: job.userId,
            kind: job.kind,
            taskId: job.taskId,
            id: { not: job.id },
            OR: [
              { sentAt: { gt: new Date(now.getTime() - 10 * 60_000) } },
              { status: 'PROCESSING', attempts: { gt: 0 } },
            ],
          },
          select: { id: true },
        });
        if (duplicate) return 'GROUPED';
      }
      return this.reserve(
        tx,
        now,
        job.userId,
        settings,
        job.id,
        job.priority < 0,
      );
    });
    if (reservation !== 'OK') {
      const defer =
        reservation === 'MONTHLY_LIMIT' ||
        reservation === 'DAILY_LIMIT' ||
        reservation === 'QUOTA_RESERVED';
      const day = localClock(now).day;
      const retryAt =
        reservation === 'DAILY_LIMIT'
          ? new Date(localTime(day).getTime() + DAY)
          : reservation === 'MONTHLY_LIMIT' || reservation === 'QUOTA_RESERVED'
            ? localTime(
                new Date(
                  Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 1),
                )
                  .toISOString()
                  .slice(0, 10),
              )
            : now;
      const retry = defer && retryAt < job.expiresAt;
      await this.finish(job.id, {
        status: retry ? 'PENDING' : 'SKIPPED',
        errorCode: reservation,
        ...(retry ? { nextAttemptAt: retryAt, startedAt: null } : {}),
      });
      return;
    }
    try {
      const result = objectOf(
        await this.api.call('sendMessage', { chat_id: link.chatId, text }),
      );
      const sentAt = new Date();
      await this.db.$transaction([
        this.db.zaloJob.updateMany({
          where: { id: job.id, status: 'PROCESSING' },
          data: {
            status: 'SENT',
            sentAt,
            errorCode: null,
            failedAt: null,
            providerId:
              typeof result.message_id === 'string'
                ? result.message_id.slice(0, 128)
                : null,
          },
        }),
        this.db.zaloLink.updateMany({
          where: {
            userId: job.userId,
            chatId: link.chatId,
            botId: this.api.botId,
          },
          data: { lastSentAt: sentAt, lastError: null },
        }),
      ]);
    } catch (error) {
      const failure =
        error instanceof ZaloApiError
          ? error
          : new ZaloApiError('SEND_UNCONFIRMED');
      const attempts = job.attempts + 1;
      const nextAttemptAt = new Date(
        Date.now() +
          Math.max(
            failure.retryAfterMs,
            2 ** attempts * 5_000 + randomInt(1000),
          ),
      );
      if (
        failure.retryable &&
        attempts < MAX_ATTEMPTS &&
        nextAttemptAt < job.expiresAt
      ) {
        await this.finish(job.id, {
          status: 'PENDING',
          errorCode: failure.code,
          nextAttemptAt,
          startedAt: null,
        });
      } else {
        await this.finish(job.id, {
          status: 'FAILED',
          failedAt: new Date(),
          errorCode: failure.code,
        });
      }
      await this.db.zaloLink.updateMany({
        where: {
          userId: job.userId,
          chatId: link.chatId,
          botId: this.api.botId,
        },
        data: { lastError: failure.code },
      });
      this.logger.warn(
        `zalo_delivery_failed job=${job.id} code=${failure.code}`,
      );
    }
  }

  async reply(chatId: string, text: string, userId?: string) {
    if (!this.api.enabled) return;
    const reservation = await this.db.$transaction(async (tx) => {
      await zaloLock(tx, 2);
      const settings = settingsOf(
        (await tx.zaloConfig.findUnique({ where: { id: 1 } }))?.settings,
      );
      if (
        userId &&
        !(await tx.zaloLink.findFirst({
          where: {
            userId,
            chatId,
            botId: this.api.botId,
            user: { status: 'ACTIVE' },
          },
          select: { userId: true },
        }))
      )
        return 'UNLINKED';
      return this.reserve(tx, new Date(), userId ?? null, settings);
    });
    if (reservation !== 'OK') return;
    try {
      await this.api.call('sendMessage', {
        chat_id: chatId,
        text: limitedMessage(text),
      });
    } catch (error) {
      this.logger.warn(
        `zalo_reply_failed code=${error instanceof ZaloApiError ? error.code : 'UNKNOWN'}`,
      );
    }
  }

  private async reserve(
    tx: Prisma.TransactionClient,
    now: Date,
    userId: string | null,
    settings: ReturnType<typeof settingsOf>,
    jobId?: string,
    lowPriority = false,
  ) {
    if (!jobId && (await this.providerPaused(tx, now)))
      return 'PROVIDER_COOLDOWN';
    const day = localClock(now).day;
    const from = localTime(day.slice(0, 8) + '01');
    const sent = await tx.zaloAttempt.count({
      where: { createdAt: { gte: from } },
    });
    if (sent >= settings.monthlyLimit) return 'MONTHLY_LIMIT';
    if (lowPriority && sent >= Math.ceil(settings.monthlyLimit * 0.9))
      return 'QUOTA_RESERVED';
    if (
      userId &&
      (await tx.zaloAttempt.count({
        where: { userId, createdAt: { gte: localTime(day) } },
      })) >= settings.userDailyLimit
    )
      return 'DAILY_LIMIT';
    await tx.zaloAttempt.create({ data: { userId } });
    if (jobId)
      await tx.zaloJob.update({
        where: { id: jobId },
        data: { attempts: { increment: 1 } },
      });
    return 'OK';
  }

  private async providerPaused(tx: Prisma.TransactionClient, now: Date) {
    return !!(await tx.zaloJob.findFirst({
      where: {
        status: 'PENDING',
        errorCode: 'RATE_LIMIT',
        nextAttemptAt: { gt: now },
      },
      select: { id: true },
    }));
  }

  private async compose(
    job: ZaloJob,
    actor: AuthenticatedUser,
    rawTemplates: unknown,
  ) {
    if (job.kind === 'TEST')
      return limitedMessage(
        'Kiểm tra thành công. Bot có thể gửi thông báo công việc tới Zalo của đồng chí.',
        this.api.link('/profile'),
      );
    if (job.kind === 'LINKED')
      return limitedMessage(
        'Đã liên kết Zalo với tài khoản quản lý công việc. Gõ /help để xem các lệnh hỗ trợ.',
        this.api.link('/profile'),
      );
    const kind =
      job.kind === 'URGENT' ? 'ANNOUNCEMENT' : (job.kind as ZaloKind);
    if (!(kind in ZALO_TITLES)) return null;
    const task = job.taskId
      ? await this.db.task.findFirst({
          where: {
            id: job.taskId,
            AND: [this.access.readableTaskWhere(actor)],
          },
          select: {
            id: true,
            code: true,
            dueAt: true,
            status: true,
            primaryAssigneeId: true,
          },
        })
      : null;
    const invitation =
      !task &&
      job.taskId &&
      kind === 'TEAM_INVITED' &&
      (await this.db.taskParticipant.findFirst({
        where: {
          taskId: job.taskId,
          userId: actor.id,
          invitationStatus: 'PENDING',
          task: { archivedAt: null },
        },
        select: { id: true },
      }));
    if (job.taskId && !task && !invitation) return null;
    if (
      task &&
      REMINDER_KINDS.has(kind) &&
      (!ACTIVE_TASK_STATES.some((status) => status === task.status) ||
        task.primaryAssigneeId !== actor.id)
    )
      return null;
    const summary =
      REMINDER_KINDS.has(kind)
        ? await this.summaries.summary(actor, kind, new Date(), job.taskId)
        : (job.text ?? '');
    if (summary === null) return null;
    const templateValue = objectOf(rawTemplates)[kind];
    const template =
      typeof templateValue === 'string'
        ? templateValue
        : (DEFAULT_TEMPLATES[kind] ?? DEFAULT_TEMPLATES.DEFAULT);
    const title = job.kind === 'URGENT' ? 'Thông báo khẩn' : ZALO_TITLES[kind];
    const body = renderZalo(template, {
      title,
      task_code: task ? `Mã nhiệm vụ ${task.code}` : '',
      deadline: task?.dueAt ? `Thời hạn ${CLOCK.format(task.dueAt)}` : '',
      summary,
    });
    const path = task
      ? `/tasks/${task.id}`
      : invitation
        ? '/notifications'
        : '/tasks';
    return limitedMessage(body || title, this.api.link(path));
  }

  private finish(id: string, data: Prisma.ZaloJobUpdateManyMutationInput) {
    return this.db.zaloJob.updateMany({
      where: { id, status: 'PROCESSING' },
      data,
    });
  }
}
