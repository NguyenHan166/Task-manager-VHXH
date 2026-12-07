import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import {
  callZalo,
  ZaloApiError,
} from '../src/modules/notifications/zalo/zalo-api';
import { objectOf } from '../src/modules/notifications/zalo/zalo-domain';

async function main() {
  const token = process.env.ZALO_BOT_TOKEN?.trim() ?? '';
  const command = process.argv[2];
  const confirm = process.argv.includes('--confirm');
  if (command === 'token') {
    const bot = objectOf(await callZalo(token, 'getMe'));
    console.log(
      JSON.stringify({ ok: true, botId: bot.id, botName: bot.account_name }),
    );
    return;
  }
  if (command === 'webhook-info' || command === 'webhook-test') {
    const info = objectOf(
      await callZalo(
        token,
        command === 'webhook-test' ? 'testWebhook' : 'getWebhookInfo',
      ),
    );
    console.log(
      JSON.stringify({
        ok: info.ok !== false,
        configured: !!info.url,
        outcome: info.outcome,
      }),
    );
    if (info.ok === false) process.exitCode = 1;
    return;
  }
  if (command === 'webhook-set' || command === 'webhook-delete') {
    if (!confirm)
      throw new Error('Thao tác thay đổi cấu hình Zalo cần tham số --confirm.');
    if (command === 'webhook-delete') {
      await callZalo(token, 'deleteWebhook');
    } else {
      const url = new URL(process.env.ZALO_WEBHOOK_PUBLIC_URL ?? '');
      const secret = process.env.ZALO_WEBHOOK_SECRET ?? '';
      if (
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        url.hash ||
        url.search ||
        !url.pathname.endsWith('/api/notifications/zalo/webhook') ||
        secret.length < 8 ||
        secret.length > 256
      ) {
        throw new Error(
          'Kiểm tra ZALO_WEBHOOK_PUBLIC_URL và ZALO_WEBHOOK_SECRET.',
        );
      }
      const result = objectOf(
        await callZalo(token, 'setWebhook', {
          url: url.toString(),
          secret_token: secret,
        }),
      );
      const verification = objectOf(result.verification);
      console.log(
        JSON.stringify({
          registered: true,
          verified: verification.ok === true,
          outcome: verification.outcome,
        }),
      );
      if (verification.ok !== true) process.exitCode = 1;
      return;
    }
    console.log(JSON.stringify({ removed: true }));
    return;
  }
  if (command === 'send-test') {
    if (
      !confirm ||
      process.env.ZALO_BOT_ENABLED !== 'true' ||
      !/^\d+:[A-Za-z0-9_-]+$/.test(token)
    ) {
      throw new Error('Gửi tin thử cần bật tích hợp và dùng --confirm.');
    }
    const userId = process.argv[3];
    if (!userId || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(userId))
      throw new Error('Cần ID người dùng hợp lệ.');
    const db = new PrismaClient();
    try {
      const link = await db.zaloLink.findFirst({
        where: {
          userId,
          botId: token.split(':')[0],
          chatId: { not: null },
          user: { status: 'ACTIVE' },
        },
        select: { userId: true },
      });
      if (!link) throw new Error('Người dùng chưa liên kết với bot này.');
      await db.zaloJob.createMany({
        data: [
          {
            userId,
            kind: 'TEST',
            key: `test:${userId}:${Math.floor(Date.now() / 60_000)}`,
            priority: 10,
            expiresAt: new Date(Date.now() + 600_000),
          },
        ],
        skipDuplicates: true,
      });
      console.log(JSON.stringify({ queued: true }));
    } finally {
      await db.$disconnect();
    }
    return;
  }
  throw new Error(
    'Chọn token, webhook-info, webhook-test, webhook-set, webhook-delete hoặc send-test.',
  );
}

void main().catch((error: unknown) => {
  const safe =
    error instanceof ZaloApiError
      ? error.code
      : error instanceof Error &&
          ['Error'].includes(error.name) &&
          /^(Thao tác|Kiểm tra|Gửi|Cần|Người dùng|Chọn)/.test(error.message)
        ? error.message
        : 'Kiểm tra cấu hình và kết nối của lệnh quản trị Zalo.';
  console.error(safe);
  process.exitCode = 1;
});
