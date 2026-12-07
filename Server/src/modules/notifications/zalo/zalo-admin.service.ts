import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, ZaloJobStatus } from '@prisma/client';
import { createHmac, randomUUID } from 'node:crypto';
import { PrismaService } from '../../../database/prisma.service';
import { ZaloAccountService, zaloLock } from './zalo-account.service';
import { ZaloApi, ZaloApiError } from './zalo-api';
import {
  DEFAULT_TEMPLATES,
  settingsOf,
  TEMPLATE_VARIABLES,
} from './zalo-delivery.service';
import {
  DAY,
  localClock,
  localTime,
  objectOf,
  renderZalo,
  secretMatches,
  ZALO_TITLES,
} from './zalo-domain';

@Injectable()
export class ZaloAdminService {
  constructor(
    private readonly db: PrismaService,
    private readonly api: ZaloApi,
    private readonly accounts: ZaloAccountService,
  ) {}

  async overview() {
    const day = localClock(new Date()).day;
    const today = localTime(day);
    const month = localTime(day.slice(0, 8) + '01');
    const linkedUsers: Prisma.ZaloLinkWhereInput = {
      botId: this.api.botId,
      chatId: { not: null },
      user: { status: 'ACTIVE' },
    };
    const [
      total,
      linked,
      enabled,
      states,
      sentToday,
      sentMonth,
      usedMonth,
      config,
    ] = await Promise.all([
      this.db.user.count({ where: { status: 'ACTIVE' } }),
      this.db.zaloLink.count({ where: linkedUsers }),
      this.db.zaloLink.count({ where: { ...linkedUsers, enabled: true } }),
      this.db.zaloJob.groupBy({ by: ['status'], _count: { _all: true } }),
      this.db.zaloJob.count({ where: { sentAt: { gte: today } } }),
      this.db.zaloJob.count({ where: { sentAt: { gte: month } } }),
      this.db.zaloAttempt.count({ where: { createdAt: { gte: month } } }),
      this.db.zaloConfig.findUnique({ where: { id: 1 } }),
    ]);
    return {
      available: this.api.enabled,
      botName: this.api.botName,
      polling: this.api.polling,
      total,
      linked,
      enabled,
      sentToday,
      sentMonth,
      usedMonth,
      states: Object.fromEntries(
        states.map((row) => [row.status, row._count._all]),
      ),
      settings: settingsOf(config?.settings),
      titles: ZALO_TITLES,
      templates: Object.fromEntries(
        Object.entries(objectOf(config?.templates)).filter(([key]) =>
          Object.hasOwn(ZALO_TITLES, key),
        ),
      ),
      defaultTemplates: DEFAULT_TEMPLATES,
      variables: TEMPLATE_VARIABLES,
    };
  }

  async connection() {
    const checkedAt = new Date();
    try {
      this.accounts.requireEnabled();
      const profile = objectOf(await this.api.call('getMe'));
      const webhook = objectOf(await this.api.call('getWebhookInfo'));
      let webhookUrl: string | null = null;
      if (typeof webhook.url === 'string' && webhook.url) {
        try {
          // Keep any operator-supplied credentials or query parameters out of the UI.
          const url = new URL(webhook.url);
          webhookUrl = url.origin + url.pathname;
          if (
            webhookUrl.includes(this.api.token) ||
            (this.api.webhookSecret &&
              webhookUrl.includes(this.api.webhookSecret))
          )
            webhookUrl = null;
        } catch {
          /* provider returned an invalid URL */
        }
      }
      return {
        connected: true,
        checkedAt,
        botId: String(profile.id ?? ''),
        accountName: String(profile.account_name ?? ''),
        webhookUrl,
      };
    } catch (error) {
      return {
        connected: false,
        checkedAt,
        errorCode:
          error instanceof ZaloApiError ? error.code : 'INTEGRATION_DISABLED',
      };
    }
  }

  async users(search: string, state: string, page: number) {
    const linked: Prisma.ZaloLinkWhereInput = {
      botId: this.api.botId,
      chatId: { not: null },
    };
    const where: Prisma.UserWhereInput = {
      ...(search
        ? { displayName: { contains: search, mode: 'insensitive' } }
        : {}),
      ...(state === 'linked'
        ? { zaloLink: { is: linked } }
        : state === 'unlinked'
          ? { zaloLink: { isNot: linked } }
          : {}),
    };
    const [total, rows] = await Promise.all([
      this.db.user.count({ where }),
      this.db.user.findMany({
        where,
        orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * 20,
        take: 20,
        select: {
          id: true,
          displayName: true,
          jobTitle: true,
          role: true,
          status: true,
          zaloLink: {
            select: {
              botId: true,
              chatId: true,
              enabled: true,
              linkedAt: true,
              lastSentAt: true,
              lastError: true,
            },
          },
        },
      }),
    ]);
    const items = rows.map(({ zaloLink, ...user }) => ({
      ...user,
      linked: zaloLink?.botId === this.api.botId && !!zaloLink.chatId,
      enabled: zaloLink?.enabled ?? true,
      linkedAt: zaloLink?.linkedAt,
      lastSentAt: zaloLink?.lastSentAt,
      lastError: zaloLink?.lastError,
    }));
    return { items, total, page };
  }

  async jobs(
    query: {
      userId?: string;
      status?: string;
      kind?: string;
      from?: Date;
      to?: Date;
    },
    page: number,
    take = 20,
  ) {
    const where: Prisma.ZaloJobWhereInput = {
      userId: query.userId,
      status: Object.values(ZaloJobStatus).find(
        (status) => status === query.status,
      ),
      kind: query.kind,
      ...(query.from || query.to
        ? { createdAt: { gte: query.from, lt: query.to } }
        : {}),
    };
    const [total, items] = await Promise.all([
      this.db.zaloJob.count({ where }),
      this.db.zaloJob.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * take,
        take,
        select: {
          id: true,
          userId: true,
          kind: true,
          status: true,
          attempts: true,
          createdAt: true,
          sentAt: true,
          errorCode: true,
          nextAttemptAt: true,
          user: { select: { displayName: true } },
        },
      }),
    ]);
    return { items, total, page };
  }

  async changeJob(id: string, action: 'retry' | 'cancel') {
    const result = await this.db.zaloJob.updateMany({
      where: {
        id,
        ...(action === 'retry'
          ? {
              status: 'FAILED',
              expiresAt: { gt: new Date() },
              attempts: { lt: 5 },
              errorCode: {
                in: [
                  'RATE_LIMIT',
                  'TOKEN_REJECTED',
                  'ZALO_500',
                  'ZALO_502',
                  'ZALO_503',
                  'ZALO_504',
                ],
              },
            }
          : { status: 'PENDING' }),
      },
      data:
        action === 'retry'
          ? {
              status: 'PENDING',
              nextAttemptAt: new Date(),
              startedAt: null,
              failedAt: null,
              errorCode: null,
            }
          : { status: 'CANCELLED', errorCode: 'CANCELLED_BY_ADMIN' },
    });
    if (!result.count)
      throw new BadRequestException(
        'Tin này hiện không thể thực hiện thao tác đã chọn.',
      );
    return { updated: true };
  }

  async saveConfig(actorId: string, raw: unknown, rawTemplates: unknown) {
    const input = objectOf(raw);
    const settings = settingsOf(input);
    if (
      Object.entries(input).some(
        ([key, value]) => settings[key as keyof typeof settings] !== value,
      )
    ) {
      throw new BadRequestException('Hạn mức hoặc giờ gửi không hợp lệ.');
    }
    const templates: Record<string, string> = {};
    for (const [key, value] of Object.entries(objectOf(rawTemplates))) {
      if (
        !Object.hasOwn(ZALO_TITLES, key) ||
        typeof value !== 'string' ||
        !value.trim() ||
        value.length > 1500 ||
        /[{}]/.test(
          renderZalo(
            value,
            Object.fromEntries(
              TEMPLATE_VARIABLES.map((variable) => [variable, 'x']),
            ),
          ),
        ) ||
        [...value.matchAll(/\{([a-z_]+)\}/g)].some(
          (match) => !TEMPLATE_VARIABLES.includes(match[1]),
        )
      ) {
        throw new BadRequestException(
          'Mẫu tin hoặc biến trong mẫu không hợp lệ.',
        );
      }
      templates[key] = value.trim();
    }
    await this.db.$transaction(async (tx) => {
      await zaloLock(tx, 3);
      const before = await tx.zaloConfig.findUnique({ where: { id: 1 } });
      await tx.zaloConfig.upsert({
        where: { id: 1 },
        create: { id: 1, settings, templates },
        update: { settings, templates },
      });
      await tx.auditLog.create({
        data: {
          actorId,
          action: 'ZALO_CONFIG_UPDATED',
          entity: 'ZaloConfig',
          before: before
            ? { settings: before.settings, templates: before.templates }
            : undefined,
          after: { settings, templates },
        },
      });
    });
    return { settings, templates };
  }

  async announcement(
    actorId: string,
    input: {
      title: string;
      text: string;
      userIds?: string[];
      role?: string;
      all?: boolean;
      sendAt?: Date;
      urgent?: boolean;
      confirmed?: boolean;
      requestId?: string;
      proof?: string;
    },
  ) {
    this.accounts.requireEnabled();
    if (
      [!!input.userIds?.length, !!input.role, input.all === true].filter(
        Boolean,
      ).length !== 1
    ) {
      throw new BadRequestException('Chọn đúng một nhóm người nhận.');
    }
    const now = new Date();
    const scheduled = input.sendAt ?? now;
    if (
      scheduled.getTime() < now.getTime() - 60_000 ||
      scheduled.getTime() > now.getTime() + 30 * DAY
    ) {
      throw new BadRequestException('Giờ gửi phải nằm trong 30 ngày tới.');
    }
    const user: Prisma.UserWhereInput = { status: 'ACTIVE' };
    if (
      input.role === 'MANAGER' ||
      input.role === 'DEPUTY_MANAGER' ||
      input.role === 'STAFF'
    )
      user.role = input.role;
    const recipients = await this.db.zaloLink.findMany({
      where: {
        botId: this.api.botId,
        enabled: true,
        chatId: { not: null },
        user,
        ...(input.userIds?.length ? { userId: { in: input.userIds } } : {}),
      },
      select: { userId: true, preferences: true },
    });
    const candidates = recipients.filter(
      (link) =>
        objectOf(objectOf(link.preferences).types).ANNOUNCEMENT !== false &&
        (input.urgent || objectOf(link.preferences).importantOnly !== true),
    );
    const text = `${input.title.trim()}\n${input.text.trim()}`;
    const key = input.requestId || randomUUID();
    const proof = createHmac('sha256', this.api.token)
      .update(
        JSON.stringify([
          'zalo-announcement',
          actorId,
          key,
          text,
          input.sendAt?.toISOString() ?? '',
          input.urgent === true,
          candidates.map((candidate) => candidate.userId).sort(),
        ]),
      )
      .digest('hex');
    if (!input.confirmed)
      return {
        recipients: candidates.length,
        text,
        queued: 0,
        requestId: key,
        proof,
      };
    return this.db.$transaction(async (tx) => {
      await zaloLock(tx, 3);
      const existing = await tx.auditLog.findUnique({ where: { id: key } });
      const receipt = objectOf(existing?.after);
      if (
        existing?.actorId === actorId &&
        existing.action === 'ZALO_ANNOUNCEMENT_QUEUED' &&
        typeof receipt.queued === 'number'
      ) {
        return { recipients: receipt.queued, queued: receipt.queued };
      }
      if (!secretMatches(input.proof, proof))
        throw new BadRequestException(
          'Nội dung hoặc danh sách nhận đã đổi. Hãy xem trước lại.',
        );
      const result = await tx.zaloJob.createMany({
        data: candidates.map(({ userId }) => ({
          userId,
          key: `announcement:${key}:${userId}`,
          text,
          kind: input.urgent ? 'URGENT' : 'ANNOUNCEMENT',
          priority: input.urgent ? 9 : 1,
          nextAttemptAt: scheduled,
          expiresAt: new Date(scheduled.getTime() + 3 * DAY),
        })),
        skipDuplicates: true,
      });
      await tx.auditLog.create({
        data: {
          id: key,
          actorId,
          action: 'ZALO_ANNOUNCEMENT_QUEUED',
          entity: 'ZaloJob',
          after: {
            queued: result.count,
            scheduledAt: scheduled.toISOString(),
            urgent: input.urgent === true,
          },
        },
      });
      return { recipients: candidates.length, queued: result.count };
    });
  }
}
