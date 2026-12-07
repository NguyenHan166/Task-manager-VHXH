import {
  ConflictException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, createHmac, randomInt } from 'node:crypto';
import { PrismaService } from '../../../database/prisma.service';
import { ZaloApi } from './zalo-api';
import { DAY, preferences, privateText, ZALO_TITLES } from './zalo-domain';

export async function zaloLock(tx: Prisma.TransactionClient, key: number) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(71304, ${key}::integer)`;
}

@Injectable()
export class ZaloAccountService {
  constructor(
    private readonly db: PrismaService,
    private readonly api: ZaloApi,
  ) {}

  requireEnabled() {
    if (!this.api.enabled) {
      throw new ServiceUnavailableException(
        'Kênh thông báo Zalo chưa được bật.',
      );
    }
  }

  async status(userId: string) {
    const link = await this.db.zaloLink.findUnique({ where: { userId } });
    const linked = !!link?.chatId && link.botId === this.api.botId;
    return {
      available: this.api.enabled,
      botName: this.api.botName,
      botUrl: this.api.botUrl,
      linked,
      linkedAt: linked ? link?.linkedAt : null,
      enabled: link?.enabled ?? true,
      preferences: preferences(link?.preferences),
      types: ZALO_TITLES,
    };
  }

  async createCode(userId: string) {
    this.requireEnabled();
    return this.db.$transaction(async (tx) => {
      await zaloLock(tx, 1);
      const link = await tx.zaloLink.findUnique({ where: { userId } });
      if (link?.chatId && link.botId === this.api.botId) {
        throw new ConflictException('Tài khoản này đã liên kết Zalo.');
      }
      const expiresAt = new Date(Date.now() + 5 * 60_000);
      for (let attempt = 0; attempt < 10; attempt++) {
        const code = String(randomInt(1_000_000)).padStart(6, '0');
        const codeHash = this.hashCode(code);
        if (await tx.zaloLinkCode.findUnique({ where: { codeHash } })) continue;
        await tx.zaloLinkCode.upsert({
          where: { userId },
          create: { userId, expiresAt, codeHash },
          update: { expiresAt, codeHash, usedAt: null, createdAt: new Date() },
        });
        return { code, expiresAt };
      }
      throw new ServiceUnavailableException(
        'Không thể tạo mã. Vui lòng thử lại.',
      );
    });
  }

  async unlink(userId: string) {
    await this.db.$transaction(async (tx) => {
      await zaloLock(tx, 1);
      await tx.zaloLink.updateMany({
        where: { userId },
        data: {
          botId: null,
          chatId: null,
          linkedAt: null,
          lastSentAt: null,
          lastError: null,
        },
      });
      await tx.zaloLinkCode.deleteMany({ where: { userId } });
      await tx.zaloJob.updateMany({
        where: { userId, status: 'PENDING' },
        data: { status: 'CANCELLED', errorCode: 'UNLINKED' },
      });
    });
    return { linked: false };
  }

  async savePreferences(userId: string, enabled: boolean, values: unknown) {
    const data = { enabled, preferences: preferences(values) };
    await this.db.zaloLink.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
    return this.status(userId);
  }

  async queueTest(userId: string) {
    this.requireEnabled();
    await this.db.$transaction(async (tx) => {
      await zaloLock(tx, 1);
      const link = await tx.zaloLink.findFirst({
        where: {
          userId,
          botId: this.api.botId,
          chatId: { not: null },
          user: { status: 'ACTIVE' },
        },
      });
      if (!link)
        throw new ConflictException('Hãy liên kết Zalo trước khi gửi thử.');
      await tx.zaloJob.createMany({
        data: [
          {
            userId,
            kind: 'TEST',
            key: `test:${userId}:${Math.floor(Date.now() / 60_000)}`,
            expiresAt: new Date(Date.now() + 10 * 60_000),
            priority: 10,
          },
        ],
        skipDuplicates: true,
      });
    });
    return { queued: true };
  }

  async receive(update: unknown) {
    const message = privateText(update);
    const now = Date.now();
    if (
      !message ||
      message.date < now - 15 * 60_000 ||
      message.date > now + 60_000
    )
      return null;
    const command = /^\/[a-z]+(?=\s|$)/i.exec(message.text)?.[0].toLowerCase();
    if (!command) return null;
    const chatKey = createHash('sha256')
      .update(this.api.botId)
      .update(':')
      .update(message.chatId)
      .digest('hex');
    const eventId = createHash('sha256')
      .update(chatKey)
      .update(':')
      .update(message.id)
      .digest('hex');

    return this.db.$transaction(async (tx) => {
      await zaloLock(tx, 1);
      const inserted = await tx.zaloInbound.createMany({
        data: [{ eventId, chatKey }],
        skipDuplicates: true,
      });
      if (!inserted.count) return null;
      const throttled = await tx.zaloInbound.count({
        where: { chatKey, createdAt: { gt: new Date(now - 5 * 60_000) } },
      });
      if (throttled > 5) return null;
      const link = await tx.zaloLink.findFirst({
        where: {
          botId: this.api.botId,
          chatId: message.chatId,
          user: { status: 'ACTIVE' },
        },
      });
      if (command !== '/link')
        return { chatId: message.chatId, userId: link?.userId, command };

      const suppliedCode = /^\/link\s+([0-9]{6})$/i.exec(message.text)?.[1];
      const code =
        suppliedCode &&
        (await tx.zaloLinkCode.findFirst({
          where: {
            codeHash: this.hashCode(suppliedCode),
            usedAt: null,
            expiresAt: { gt: new Date(now) },
            user: { status: 'ACTIVE' },
          },
        }));
      const total = await tx.zaloInbound.count({
        where: { createdAt: { gt: new Date(now - 60_000) } },
      });
      if (!code || link || total > 60) {
        return {
          chatId: message.chatId,
          userId: link?.userId,
          command: '/link-invalid',
        };
      }
      const owner = await tx.zaloLink.findUnique({
        where: { userId: code.userId },
      });
      if (owner?.chatId && owner.botId === this.api.botId) {
        return { chatId: message.chatId, command: '/link-invalid' };
      }
      const linkedAt = new Date();
      const data = {
        botId: this.api.botId,
        chatId: message.chatId,
        linkedAt,
        lastError: null,
        lastSentAt: null,
      };
      await tx.zaloLinkCode.update({
        where: { userId: code.userId },
        data: { usedAt: linkedAt },
      });
      await tx.zaloLink.upsert({
        where: { userId: code.userId },
        create: { userId: code.userId, ...data },
        update: data,
      });
      await tx.zaloJob.create({
        data: {
          userId: code.userId,
          key: `link:${eventId}`,
          kind: 'LINKED',
          priority: 10,
          createdAt: linkedAt,
          expiresAt: new Date(now + DAY),
        },
      });
      return null;
    });
  }

  private hashCode(code: string) {
    return createHmac('sha256', this.api.token)
      .update(`task-manager/zalo-link/${code}`)
      .digest('hex');
  }
}
