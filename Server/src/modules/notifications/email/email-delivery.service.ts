import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { EmailJobStatus, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser } from '../../../common/auth/auth.types';
import { TaskAccessPolicy } from '../../../common/auth/task-access.policy';
import { PrismaService } from '../../../database/prisma.service';
import {
  DAY,
  EVENT_KINDS,
  localClock,
  localTime,
  ZALO_TITLES,
  ZALO_TASK_EVENT_KINDS,
  type ZaloKind,
} from '../zalo/zalo-domain';
import {
  reminderFilter,
  ZALO_REMINDERS,
  ZaloTaskSummaries,
} from '../zalo/zalo-task-summaries';
import { GmailApi, GmailApiError } from './gmail-api';

const MAX_ATTEMPTS = 5;
const PROCESSING_LEASE_MS = 60_000;
const AUTOMATIC_EMAIL_KINDS = new Set<ZaloKind>([
  ...EVENT_KINDS,
  'ACTIVE_TASK_ASSIGNED',
  'ASSIGNEE_CHANGED',
  ...ZALO_REMINDERS,
]);
const DUE_DATE = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Ho_Chi_Minh',
});

type ClaimedEmailJob = {
  id: string;
  kind: string;
  attempts: number;
};

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[character];
  });

@Injectable()
export class EmailDeliveryService {
  private readonly logger = new Logger(EmailDeliveryService.name);
  private running = false;

  constructor(
    private readonly db: PrismaService,
    private readonly gmail: GmailApi,
    private readonly access: TaskAccessPolicy,
    private readonly summaries: ZaloTaskSummaries,
    private readonly config: ConfigService,
  ) {}

  get available() {
    return this.gmail.enabled;
  }

  async status(userId: string) {
    const user = await this.db.user.findFirst({
      where: { id: userId, status: 'ACTIVE' },
      select: { id: true, email: true },
    });
    if (!user)
      throw new NotFoundException('Không tìm thấy tài khoản đang hoạt động.');
    const preferences = await this.db.emailPreference.upsert({
      where: { userId },
      create: {
        userId,
        enabled: false,
      },
      update: {},
    });
    return {
      available: this.gmail.enabled,
      configured: this.gmail.configured,
      email: user.email,
      enabled: preferences.enabled,
    };
  }

  async savePreferences(userId: string, enabled: boolean) {
    const user = await this.db.user.findFirst({
      where: { id: userId, status: 'ACTIVE' },
      select: { id: true },
    });
    if (!user)
      throw new NotFoundException('Không tìm thấy tài khoản đang hoạt động.');
    await this.db.emailPreference.upsert({
      where: { userId },
      create: {
        userId,
        enabled,
      },
      update: { enabled },
    });
    if (!enabled) {
      await this.db.emailJob.updateMany({
        where: {
          userId,
          status: { in: [EmailJobStatus.PENDING, EmailJobStatus.PROCESSING] },
        },
        data: {
          status: EmailJobStatus.CANCELLED,
          errorCode: 'DISABLED_BY_USER',
        },
      });
    }
    return this.status(userId);
  }

  async queueTest(userId: string) {
    if (!this.gmail.enabled) {
      throw new ServiceUnavailableException('Kênh email chưa được cấu hình.');
    }
    const user = await this.db.user.findFirst({
      where: { id: userId, status: 'ACTIVE' },
      select: {
        id: true,
        email: true,
        emailPreference: { select: { enabled: true } },
      },
    });
    if (!user)
      throw new NotFoundException('Không tìm thấy tài khoản đang hoạt động.');
    if (!user.emailPreference?.enabled) {
      throw new ConflictException('Bật thông báo email trước khi gửi thư thử.');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email)) {
      throw new ConflictException('Email tài khoản không hợp lệ.');
    }
    const now = new Date();
    const job = await this.db.emailJob.create({
      data: {
        userId,
        key: `test:${randomUUID()}`,
        kind: 'TEST',
        priority: 10,
        expiresAt: new Date(now.getTime() + 60 * 60_000),
        createdAt: now,
      },
      select: { id: true, status: true },
    });
    return { queued: true, jobId: job.id, status: job.status };
  }

  async importNotification(notificationId: string) {
    if (!this.gmail.enabled) return 0;
    return this.db.$executeRaw`
      INSERT INTO email_jobs
        (id, user_id, notification_id, task_id, event_id, key, kind, priority, expires_at, created_at)
      SELECT gen_random_uuid(), n.recipient_id, n.id, n.task_id, e.id,
        'notification:' || n.business_event_id || ':' || n.recipient_id,
        CASE
          WHEN e.kind = 'ASSIGNEE_CHANGED' AND n.recipient_id::text = e.after->>'primaryAssigneeId'
            AND t.status = 'IN_PROGRESS' THEN 'ACTIVE_TASK_ASSIGNED'
          WHEN e.kind = 'ASSIGNEE_CHANGED' AND n.recipient_id::text = e.after->>'primaryAssigneeId'
            THEN 'TASK_ASSIGNED'
          WHEN e.kind = 'ASSIGNEE_CHANGED' THEN 'ASSIGNEE_CHANGED'
          ELSE n.type::text
        END,
        CASE WHEN n.type IN ('TASK_ASSIGNED', 'SUBMISSION_RECEIVED', 'SUBMISSION_RETURNED', 'TEAM_INVITED')
          OR e.kind = 'ASSIGNEE_CHANGED' THEN 5 ELSE 0 END,
        n.created_at + interval '72 hours', n.created_at
      FROM notifications n
      JOIN users u ON u.id = n.recipient_id AND u.status = 'ACTIVE'
      JOIN email_preferences p ON p.user_id = n.recipient_id AND p.enabled
      LEFT JOIN task_events e ON e.id = n.business_event_id
      LEFT JOIN tasks t ON t.id = COALESCE(n.task_id, e.task_id)
      WHERE n.id = ${notificationId}::uuid
        AND t.parent_task_id IS NULL
        AND t.type <> 'PERSONAL'
        AND n.chat_room_id IS NULL
        AND n.type::text IN (${Prisma.join(EVENT_KINDS)})
        AND (e.actor_id IS NULL OR e.actor_id <> n.recipient_id)
      ON CONFLICT (key) DO NOTHING
    `;
  }

  async importTaskEvents(eventId?: string) {
    if (!this.gmail.enabled) return 0;
    const eventFilter = eventId
      ? Prisma.sql`e.id = ${eventId}::uuid`
      : Prisma.sql`e.created_at > now() - interval '24 hours'`;
    return this.db.$executeRaw`
      INSERT INTO email_jobs
        (id, user_id, task_id, event_id, key, kind, priority, expires_at, created_at)
      SELECT gen_random_uuid(), recipient.user_id, t.id, e.id,
        'event:' || e.id || ':' || recipient.user_id,
        CASE
          WHEN e.kind = 'ASSIGNEE_CHANGED' AND recipient.user_id::text = e.after->>'primaryAssigneeId'
            AND t.status = 'IN_PROGRESS' THEN 'ACTIVE_TASK_ASSIGNED'
          WHEN e.kind = 'ASSIGNEE_CHANGED' AND recipient.user_id::text = e.after->>'primaryAssigneeId'
            THEN 'TASK_ASSIGNED'
          WHEN e.kind = 'ASSIGNEE_CHANGED' THEN 'ASSIGNEE_CHANGED'
          ELSE 'TASK_UPDATED'
        END,
        CASE WHEN e.kind = 'ASSIGNEE_CHANGED' THEN 5 ELSE 0 END,
        e.created_at + interval '72 hours', e.created_at
      FROM task_events e
      JOIN tasks t ON t.id = e.task_id AND t.archived_at IS NULL AND t.parent_task_id IS NULL AND t.type <> 'PERSONAL'
      JOIN LATERAL (
        SELECT t.created_by_id AS user_id
        UNION SELECT t.primary_assignee_id
        UNION SELECT NULLIF(e.before->>'primaryAssigneeId', '')::uuid
        UNION SELECT p.user_id FROM task_participants p
          WHERE p.task_id = t.id AND p.invitation_status = 'ACCEPTED'
      ) recipient ON recipient.user_id <> e.actor_id
      JOIN users u ON u.id = recipient.user_id AND u.status = 'ACTIVE'
      JOIN email_preferences p ON p.user_id = recipient.user_id AND p.enabled
      WHERE e.kind IN (${Prisma.join(ZALO_TASK_EVENT_KINDS)})
        AND ${eventFilter}
        AND NOT EXISTS (
          SELECT 1 FROM notifications n
          WHERE n.business_event_id = e.id AND n.recipient_id = recipient.user_id
        )
        AND NOT EXISTS (
          SELECT 1 FROM email_jobs j
          WHERE j.key = 'event:' || e.id || ':' || recipient.user_id
        )
      ORDER BY e.created_at ASC
      LIMIT 500
      ON CONFLICT (key) DO NOTHING
    `;
  }

  private schedulingReminders = false;

  @Cron('15 */30 * * * *')
  async scheduleReminders(now = new Date()) {
    if (!this.gmail.enabled || this.schedulingReminders) return;
    this.schedulingReminders = true;
    try {
      const { day } = localClock(now);
      const expiresAt = new Date(localTime(day).getTime() + DAY);
      const preferences = await this.db.emailPreference.findMany({
        where: { enabled: true, user: { status: 'ACTIVE' } },
        include: { user: true },
      });
      for (const preference of preferences) {
        const actor: AuthenticatedUser = {
          ...preference.user,
          username: preference.user.email,
          sessionId: '',
        };
        const jobs: Prisma.EmailJobCreateManyInput[] = [];
        for (const kind of ZALO_REMINDERS) {
          const key = `schedule:${kind}:${actor.id}:${day}`;
          const existing = await this.db.emailJob.findUnique({
            where: { key },
            select: { id: true },
          });
          if (existing) continue;
          const task = await this.db.task.findFirst({
            where: {
              AND: [
                reminderFilter(actor, kind, day),
                this.access.readableTaskWhere(actor),
              ],
            },
            select: { id: true },
          });
          if (task)
            jobs.push({ userId: actor.id, kind, key, priority: 2, expiresAt });
        }
        if (jobs.length) {
          await this.db.emailJob.createMany({
            data: jobs,
            skipDuplicates: true,
          });
        }
      }
    } catch {
      this.logger.warn('email_reminder_schedule_failed');
    } finally {
      this.schedulingReminders = false;
    }
  }

  @Cron('*/10 * * * * *')
  async run() {
    if (!this.gmail.enabled || this.running) return;
    this.running = true;
    try {
      await this.recoverStaleJobs();
      await this.skipExpiredJobs();
      for (let index = 0; index < 5; index++) {
        const job = (await this.claim())[0];
        if (!job) break;
        try {
          await this.deliver(job);
        } catch (error) {
          await this.fail(job, error);
        }
      }
    } catch {
      this.logger.warn('email_delivery_cycle_failed');
    } finally {
      this.running = false;
    }
  }

  async listJobs(page: number, status?: EmailJobStatus) {
    const pageSize = 50;
    const where = status ? { status } : {};
    const [items, total] = await this.db.$transaction([
      this.db.emailJob.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          kind: true,
          status: true,
          attempts: true,
          errorCode: true,
          providerId: true,
          createdAt: true,
          sentAt: true,
          failedAt: true,
          user: { select: { id: true, displayName: true, email: true } },
        },
      }),
      this.db.emailJob.count({ where }),
    ]);
    return { items, total, page, pageSize };
  }

  async retryJob(id: string) {
    const result = await this.db.emailJob.updateMany({
      where: { id, status: EmailJobStatus.FAILED },
      data: {
        status: EmailJobStatus.PENDING,
        attempts: 0,
        nextAttemptAt: new Date(),
        expiresAt: new Date(Date.now() + 72 * 60 * 60_000),
        failedAt: null,
        errorCode: null,
      },
    });
    if (!result.count)
      throw new NotFoundException('Không tìm thấy email lỗi để gửi lại.');
    return { queued: true };
  }

  async cancelJob(id: string) {
    const result = await this.db.emailJob.updateMany({
      where: { id, status: EmailJobStatus.PENDING },
      data: {
        status: EmailJobStatus.CANCELLED,
        errorCode: 'CANCELLED_BY_ADMIN',
      },
    });
    if (!result.count)
      throw new NotFoundException('Không tìm thấy email đang chờ gửi.');
    return { cancelled: true };
  }

  private async recoverStaleJobs() {
    const now = new Date();
    const lease = new Date(now.getTime() - PROCESSING_LEASE_MS);
    await this.db.emailJob.updateMany({
      where: {
        status: EmailJobStatus.PROCESSING,
        attempts: { lt: MAX_ATTEMPTS },
        startedAt: { lt: lease },
      },
      data: {
        status: EmailJobStatus.PENDING,
        startedAt: null,
        nextAttemptAt: now,
        errorCode: 'SEND_UNCONFIRMED',
      },
    });
    await this.db.emailJob.updateMany({
      where: {
        status: EmailJobStatus.PROCESSING,
        attempts: { gte: MAX_ATTEMPTS },
        startedAt: { lt: lease },
      },
      data: {
        status: EmailJobStatus.FAILED,
        failedAt: now,
        errorCode: 'SEND_UNCONFIRMED',
      },
    });
  }

  private async skipExpiredJobs() {
    await this.db.emailJob.updateMany({
      where: {
        status: EmailJobStatus.PENDING,
        expiresAt: { lte: new Date() },
      },
      data: { status: EmailJobStatus.SKIPPED, errorCode: 'EXPIRED' },
    });
  }

  private claim() {
    return this.db.$queryRaw<ClaimedEmailJob[]>`
      WITH picked AS (
        SELECT id
        FROM email_jobs
        WHERE status = 'PENDING'
          AND next_attempt_at <= NOW()
          AND expires_at > NOW()
        ORDER BY priority DESC, next_attempt_at ASC, created_at ASC, id ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      UPDATE email_jobs AS job
      SET status = 'PROCESSING',
          attempts = job.attempts + 1,
          started_at = NOW()
      FROM picked
      WHERE job.id = picked.id
      RETURNING job.id, job.kind, job.attempts
    `;
  }

  private async deliver(claimed: ClaimedEmailJob) {
    const job = await this.db.emailJob.findUnique({
      where: { id: claimed.id },
      include: {
        user: { include: { emailPreference: true } },
        notification: {
          include: { task: { include: { participants: true } } },
        },
      },
    });
    if (!job || job.status !== EmailJobStatus.PROCESSING) return;
    const user = job.user;
    if (user.status !== 'ACTIVE') {
      await this.finish(job.id, EmailJobStatus.SKIPPED, 'USER_INACTIVE');
      return;
    }

    const actor: AuthenticatedUser = {
      id: user.id,
      username: user.email,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
      status: user.status,
      jobTitle: user.jobTitle,
      department: user.department,
      phoneNumber: user.phoneNumber,
      avatarUrl: user.avatarUrl,
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt,
      sessionId: '',
    };
    let subject: string;
    let title: string;
    let body: string;
    let url: string;
    if (claimed.kind === 'TEST') {
      if (!user.emailPreference?.enabled) {
        await this.finish(
          job.id,
          EmailJobStatus.SKIPPED,
          'PREFERENCE_DISABLED',
        );
        return;
      }
      subject = 'Kiểm tra thông báo email';
      title = 'Gửi email thành công';
      body = 'Đây là thư thử từ Hệ thống quản lý công việc.';
      url = this.appLink('/profile');
    } else {
      if (!user.emailPreference?.enabled) {
        await this.finish(
          job.id,
          EmailJobStatus.SKIPPED,
          'PREFERENCE_DISABLED',
        );
        return;
      }
      if (
        !Object.hasOwn(ZALO_TITLES, claimed.kind) ||
        !AUTOMATIC_EMAIL_KINDS.has(claimed.kind as ZaloKind)
      ) {
        await this.finish(job.id, EmailJobStatus.SKIPPED, 'UNSUPPORTED_KIND');
        return;
      }

      const kind = claimed.kind as ZaloKind;
      const notification = job.notification;
      subject = ZALO_TITLES[kind];
      title = subject;

      if ((ZALO_REMINDERS as readonly string[]).includes(kind)) {
        const summary = await this.summaries.summary(
          actor,
          kind,
          new Date(),
          job.taskId,
        );
        if (!summary) {
          await this.finish(
            job.id,
            EmailJobStatus.SKIPPED,
            'NO_LONGER_RELEVANT',
          );
          return;
        }
        body = summary;
        url = this.appLink(job.taskId ? `/tasks/${job.taskId}` : '/tasks');
      } else if (notification) {
        const task = notification.task;
        if (task?.parentTaskId) {
          await this.finish(job.id, EmailJobStatus.SKIPPED, 'SUBTASK');
          return;
        }
        const pendingInvitation =
          kind === 'TEAM_INVITED' &&
          task?.type === 'TEAM' &&
          !task.archivedAt &&
          task.participants.some(
            (participant) =>
              participant.userId === user.id &&
              participant.invitationStatus === 'PENDING',
          );
        if (
          notification.taskId &&
          (!task || (!this.access.canRead(actor, task) && !pendingInvitation))
        ) {
          await this.finish(job.id, EmailJobStatus.SKIPPED, 'ACCESS_REVOKED');
          return;
        }
        body = [notification.title, notification.body]
          .filter((part) => part.trim())
          .join('\n');
        url = this.appLink(
          notification.taskId
            ? `/tasks/${notification.taskId}`
            : '/notifications',
        );
      } else if (job.taskId) {
        const task = await this.db.task.findFirst({
          where: {
            parentTaskId: null,
            AND: [{ id: job.taskId }, this.access.readableTaskWhere(actor)],
          },
          select: { id: true, code: true, dueAt: true },
        });
        if (!task) {
          await this.finish(job.id, EmailJobStatus.SKIPPED, 'ACCESS_REVOKED');
          return;
        }
        body = [
          `Mã nhiệm vụ ${task.code}`,
          task.dueAt ? `Thời hạn ${DUE_DATE.format(task.dueAt)}` : '',
        ]
          .filter(Boolean)
          .join('\n');
        url = this.appLink(`/tasks/${task.id}`);
      } else {
        await this.finish(
          job.id,
          EmailJobStatus.SKIPPED,
          'NOTIFICATION_MISSING',
        );
        return;
      }
    }

    const current = await this.db.user.findFirst({
      where: { id: user.id, status: 'ACTIVE' },
      select: {
        email: true,
        displayName: true,
        emailPreference: { select: { enabled: true } },
      },
    });
    if (!current?.emailPreference?.enabled) {
      await this.finish(job.id, EmailJobStatus.SKIPPED, 'PREFERENCE_DISABLED');
      return;
    }
    const providerId = await this.gmail.send({
      to: current.email,
      subject,
      text: `${title}\n\n${body}\n\nMở ứng dụng: ${url}`,
      html: this.renderHtml(current.displayName, title, body, url),
    });
    await this.db.emailJob.updateMany({
      where: { id: job.id, status: EmailJobStatus.PROCESSING },
      data: {
        status: EmailJobStatus.SENT,
        sentAt: new Date(),
        providerId,
        errorCode: null,
      },
    });
  }

  private appLink(path: string) {
    try {
      const base = new URL(this.config.get<string>('APP_URL', ''));
      return new URL(path, base.origin).toString();
    } catch {
      return '';
    }
  }

  private renderHtml(name: string, title: string, body: string, url: string) {
    const safeName = escapeHtml(name);
    const safeTitle = escapeHtml(title);
    const safeBody = escapeHtml(body).replace(/\r?\n/g, '<br>');
    const button = url
      ? `<p><a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 16px;background:#0f766e;color:#fff;text-decoration:none;border-radius:6px">Mở trong ứng dụng</a></p>`
      : '';
    return `<!doctype html><html lang="vi"><body style="font-family:Arial,sans-serif;color:#172033;line-height:1.6"><main style="max-width:600px;margin:24px auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px"><p>Xin chào ${safeName},</p><h2 style="font-size:20px">${safeTitle}</h2><p>${safeBody}</p>${button}<hr style="border:0;border-top:1px solid #e5e7eb"><small>Hệ thống quản lý công việc</small></main></body></html>`;
  }

  private async finish(id: string, status: EmailJobStatus, errorCode: string) {
    await this.db.emailJob.updateMany({
      where: { id, status: EmailJobStatus.PROCESSING },
      data: { status, errorCode },
    });
  }

  private async fail(job: ClaimedEmailJob, error: unknown) {
    const code =
      error instanceof GmailApiError ? error.code : 'EMAIL_DELIVERY_FAILED';
    const final = job.attempts >= MAX_ATTEMPTS;
    const retryDelay = Math.min(15 * 60_000, 1000 * 2 ** job.attempts);
    await this.db.emailJob.updateMany({
      where: { id: job.id, status: EmailJobStatus.PROCESSING },
      data: {
        status: final ? EmailJobStatus.FAILED : EmailJobStatus.PENDING,
        nextAttemptAt: new Date(Date.now() + retryDelay),
        failedAt: final ? new Date() : null,
        errorCode: code.slice(0, 64),
      },
    });
    this.logger.warn(`email_delivery_failed job=${job.id} code=${code}`);
  }
}
