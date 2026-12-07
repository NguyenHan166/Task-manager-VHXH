import 'dotenv/config';
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { TaskAccessPolicy } from '../src/common/auth/task-access.policy';
import type { PrismaService } from '../src/database/prisma.service';
import { ZaloAccountService } from '../src/modules/notifications/zalo/zalo-account.service';
import { ZaloAdminService } from '../src/modules/notifications/zalo/zalo-admin.service';
import {
  ZaloApi,
  ZaloApiError,
  type ZaloMethod,
} from '../src/modules/notifications/zalo/zalo-api';
import { ZaloBotService } from '../src/modules/notifications/zalo/zalo-bot.service';
import { ZaloDeliveryService } from '../src/modules/notifications/zalo/zalo-delivery.service';
import {
  DAY,
  limitedMessage,
  localClock,
  localTime,
  nextAllowed,
  preferences,
  privateText,
  renderZalo,
  secretMatches,
} from '../src/modules/notifications/zalo/zalo-domain';
import { ZaloScheduleService } from '../src/modules/notifications/zalo/zalo-schedule.service';
import { ZaloTaskSummaries } from '../src/modules/notifications/zalo/zalo-task-summaries';
import { ZaloController } from '../src/modules/notifications/zalo/zalo.controller';

const fakeToken = '90000:test_only';
const secret = 'fixture-secret-not-real';
const quietOff = { quietFrom: '00:00', quietTo: '00:00', weekends: true };

@Module({})
class ZaloWebhookFixtureModule {}

function update(chatId: string, text: string, chatType = 'PRIVATE') {
  return {
    event_name: 'message.text.received',
    message: {
      message_id: randomUUID(),
      date: Date.now(),
      text,
      from: { id: chatId, is_bot: false },
      chat: { id: chatId, chat_type: chatType },
    },
  };
}

class FixtureZalo extends ZaloApi {
  readonly messages: Array<{ chatId: string; text: string }> = [];
  nextError: ZaloApiError | null = null;

  override call(
    method: ZaloMethod,
    body?: Record<string, unknown>,
  ): Promise<unknown> {
    assert.equal(method, 'sendMessage');
    if (this.nextError) {
      const error = this.nextError;
      this.nextError = null;
      return Promise.reject(error);
    }
    assert.equal(typeof body?.chat_id, 'string');
    assert.equal(typeof body?.text, 'string');
    this.messages.push({
      chatId: String(body?.chat_id),
      text: String(body?.text),
    });
    return Promise.resolve({ message_id: randomUUID() });
  }
}

function unit() {
  assert.equal(localClock(new Date('2026-12-07T17:00:00Z')).day, '2026-12-08');
  assert.equal(
    nextAllowed(
      localTime('2026-12-04', '23:00'),
      preferences({}),
    ).toISOString(),
    '2026-12-07T00:00:00.000Z',
  );
  assert.equal(
    nextAllowed(
      localTime('2026-12-07', '12:00'),
      preferences({ quietFrom: '11:00', quietTo: '13:00' }),
    ).toISOString(),
    '2026-12-07T06:00:00.000Z',
  );
  assert.equal(
    preferences({ types: { TASK_ASSIGNED: false } }).types.TASK_ASSIGNED,
    false,
  );
  assert.equal(
    renderZalo('{title} {missing}', { title: 'Nhắc hạn' }),
    'Nhắc hạn',
  );
  const link = 'https://workspace.example/tasks/test';
  assert.ok(limitedMessage('😀'.repeat(1200), link).length <= 2000);
  assert.ok(limitedMessage('😀'.repeat(1200), link).endsWith(link));
  assert.equal(
    privateText(update('12345678901234567890', '/link 123456'))?.chatId,
    '12345678901234567890',
  );
  assert.equal(
    privateText(update('chat-group', '/link 123456', 'GROUP')),
    null,
  );
  assert.equal(secretMatches(secret, secret), true);
  assert.equal(secretMatches(secret + 'x', secret), false);
  console.log(
    'PASS: chuẩn hóa tùy chọn, múi giờ, giờ yên lặng, định dạng tin và webhook.',
  );
}

async function integration(db: PrismaService) {
  const api = new FixtureZalo(
    new ConfigService({
      ZALO_BOT_ENABLED: 'true',
      ZALO_BOT_POLLING: 'false',
      ZALO_BOT_TOKEN: fakeToken,
      ZALO_WEBHOOK_SECRET: secret,
      APP_ENV: 'local',
      APP_URL: 'http://localhost:5173',
    }),
  );
  const access = new TaskAccessPolicy();
  const accounts = new ZaloAccountService(db, api);
  const summaries = new ZaloTaskSummaries(db, access);
  const delivery = new ZaloDeliveryService(db, api, access, summaries);
  const bot = new ZaloBotService(db, api, accounts, delivery, summaries);
  const schedule = new ZaloScheduleService(db, api, access);
  const admin = new ZaloAdminService(db, api, accounts);
  const [manager, worker, other] = await Promise.all([
    db.user.create({
      data: {
        displayName: 'Quản lý kiểm thử',
        email: 'manager@example.test',
        role: 'MANAGER',
        passwordHash: 'unused',
      },
    }),
    db.user.create({
      data: {
        displayName: 'Người nhận kiểm thử',
        email: 'worker@example.test',
        role: 'STAFF',
        passwordHash: 'unused',
      },
    }),
    db.user.create({
      data: {
        displayName: 'Người khác',
        email: 'other@example.test',
        role: 'STAFF',
        passwordHash: 'unused',
      },
    }),
  ]);
  const chat = '12345678901234567890';
  const { code: expired } = await accounts.createCode(worker.id);
  await db.zaloLinkCode.update({
    where: { userId: worker.id },
    data: { expiresAt: new Date(0) },
  });
  assert.equal(
    (await accounts.receive(update(chat, `/link ${expired}`)))?.command,
    '/link-invalid',
  );
  const { code } = await accounts.createCode(worker.id);
  const event = update(chat, `/link ${code}`);
  // tsx runs this fixture without TypeScript decorator metadata.
  Reflect.defineMetadata(
    'design:paramtypes',
    [ZaloAccountService, ZaloBotService],
    ZaloController,
  );
  const app = await NestFactory.create(
    {
      module: ZaloWebhookFixtureModule,
      controllers: [ZaloController],
      providers: [
        { provide: ZaloAccountService, useValue: accounts },
        { provide: ZaloBotService, useValue: bot },
      ],
    },
    { logger: false, abortOnError: false },
  );
  try {
    app.setGlobalPrefix('api');
    await app.listen(0, '127.0.0.1');
    const webhook = (key: string, body: unknown) =>
      app.getUrl().then((url) =>
        fetch(url + '/api/notifications/zalo/webhook', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-bot-api-secret-token': key,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(5000),
        }).then(async (response) => {
          await response.text();
          return response.status;
        }),
      );
    assert.equal(await webhook('wrong-secret', event), 403);
    assert.equal(await webhook(secret, { text: 'a'.repeat(8192) }), 413);
    assert.equal(
      await webhook(secret, update(chat, `/link ${code}`, 'GROUP')),
      200,
    );
    assert.equal((await accounts.status(worker.id)).linked, false);
    assert.equal(await webhook(secret, event), 200);
    assert.equal(await webhook(secret, event), 200);
  } finally {
    await app.close();
  }
  assert.equal((await accounts.status(worker.id)).linked, true);
  assert.equal(
    (await accounts.receive(update('another-chat', `/link ${code}`)))?.command,
    '/link-invalid',
  );
  assert.equal(await db.zaloJob.count({ where: { kind: 'LINKED' } }), 1);
  assert.notEqual(
    (await db.zaloLinkCode.findUniqueOrThrow({ where: { userId: worker.id } }))
      .codeHash,
    code,
  );
  const { code: otherCode } = await accounts.createCode(other.id);
  assert.equal(
    (await accounts.receive(update(chat, `/link ${otherCode}`)))?.command,
    '/link-invalid',
  );
  assert.equal((await accounts.status(other.id)).linked, false);
  for (let i = 0; i < 6; i++) {
    const result = await accounts.receive(
      update('attempts-chat', '/link 000000'),
    );
    assert.equal(result?.command ?? null, i < 5 ? '/link-invalid' : null);
  }
  await accounts.savePreferences(worker.id, true, quietOff);
  const day = localClock(new Date()).day;
  const task = await db.task.create({
    data: {
      code: 'CV-VERIFY-0001',
      title: 'Chi tiết nội bộ không được gửi',
      type: 'OFFICIAL',
      status: 'TODO',
      createdById: manager.id,
      primaryAssigneeId: worker.id,
      assignedAt: new Date(),
      dueAt: new Date(localTime(day).getTime() + 12 * 60 * 60_000),
    },
  });
  const emit = (
    type:
      | 'TASK_ASSIGNED'
      | 'TASK_UPDATED'
      | 'SUBMISSION_RECEIVED'
      | 'SUBMISSION_RETURNED'
      | 'SUBMISSION_APPROVED'
      | 'COMMENT_ADDED',
    taskId = task.id,
  ) =>
    db.notification.create({
      data: {
        recipientId: worker.id,
        taskId,
        type,
        title: 'Nội dung nội bộ',
        body: 'Nội dung nội bộ',
        businessEventId: randomUUID(),
      },
    });
  await emit('TASK_ASSIGNED');
  await emit('SUBMISSION_RECEIVED');
  await emit('SUBMISSION_RETURNED');
  await emit('SUBMISSION_APPROVED');
  await emit('COMMENT_ADDED');
  await db.taskEvent.create({
    data: { taskId: task.id, actorId: manager.id, kind: 'DEADLINE_CHANGED' },
  });
  await Promise.all([
    delivery.importNotifications(),
    delivery.importNotifications(),
    delivery.importTaskEvents(),
  ]);
  assert.equal(await db.zaloJob.count({ where: { kind: 'TASK_ASSIGNED' } }), 1);
  await delivery.run();
  assert.equal(api.messages.length, 4);
  assert.ok(
    api.messages.every(
      (message) => message.chatId === chat && !message.text.includes('nội bộ'),
    ),
  );
  assert.ok(
    api.messages.some((message) => message.text.endsWith(`/tasks/${task.id}`)),
  );
  assert.equal(
    await db.zaloJob.count({
      where: { kind: 'COMMENT_ADDED' },
    }),
    0,
  );
  await schedule.schedule(localTime(day, '08:15'));
  await schedule.schedule(localTime(day, '08:16'));
  assert.equal(
    await db.zaloJob.count({ where: { userId: worker.id, kind: 'DUE_TODAY' } }),
    1,
  );
  await delivery.run();
  assert.equal(api.messages.length, 5);
  assert.ok(
    api.messages.some((message) => message.text.includes('Nhiệm vụ đến hạn hôm nay')),
  );
  const hidden = await db.task.create({
    data: {
      code: 'TEST-PERSONAL-01',
      title: 'Riêng tư',
      type: 'PERSONAL',
      status: 'TODO',
      createdById: other.id,
    },
  });
  const forbidden = await emit('TASK_UPDATED', hidden.id);
  await delivery.run();
  assert.equal(
    (
      await db.zaloJob.findUniqueOrThrow({
        where: { key: `event:${forbidden.businessEventId}:${worker.id}` },
      })
    ).errorCode,
    'NO_LONGER_RELEVANT',
  );
  await accounts.queueTest(worker.id);
  api.nextError = new ZaloApiError('RATE_LIMIT', true, 60_000);
  await delivery.run();
  const delayed = await db.zaloJob.findFirstOrThrow({
    where: { kind: 'TEST' },
  });
  assert.equal(delayed.status, 'PENDING');
  assert.ok(delayed.nextAttemptAt.getTime() >= Date.now() + 55_000);
  await db.zaloJob.update({
    where: { id: delayed.id },
    data: { nextAttemptAt: new Date(0) },
  });
  api.nextError = new ZaloApiError('SEND_UNCONFIRMED');
  await delivery.run();
  assert.equal(
    (await db.zaloJob.findUniqueOrThrow({ where: { id: delayed.id } })).status,
    'FAILED',
  );
  await assert.rejects(admin.changeJob(delayed.id, 'retry'));
  assert.equal((await admin.users('', 'linked', 1)).total, 1);
  assert.ok((await admin.jobs({ userId: worker.id }, 1)).total > 0);
  const announcement = {
    title: 'Chuẩn bị kiểm thử',
    text: 'Tin mẫu',
    userIds: [worker.id],
  };
  const preview = await admin.announcement(manager.id, announcement);
  assert.ok('proof' in preview);
  assert.equal(preview.recipients, 1);
  assert.equal(await db.zaloJob.count({ where: { kind: 'ANNOUNCEMENT' } }), 0);
  await assert.rejects(
    admin.announcement(manager.id, {
      ...announcement,
      confirmed: true,
      requestId: preview.requestId,
      proof: 'invalid-proof',
    }),
  );
  const confirm = {
    ...announcement,
    confirmed: true,
    requestId: preview.requestId,
    proof: preview.proof,
  };
  assert.equal((await admin.announcement(manager.id, confirm)).queued, 1);
  assert.equal((await admin.announcement(manager.id, confirm)).queued, 1);
  assert.equal(await db.zaloJob.count({ where: { kind: 'ANNOUNCEMENT' } }), 1);
  await accounts.unlink(worker.id);
  assert.equal(
    await db.zaloJob.count({
      where: { kind: 'ANNOUNCEMENT', status: 'CANCELLED' },
    }),
    1,
  );
  assert.equal((await accounts.status(worker.id)).linked, false);
  await assert.rejects(accounts.queueTest(worker.id));
  console.log(
    'PASS: mã một lần, xác thực webhook, giới hạn thử, liên kết riêng, phân quyền, hàng đợi, nhắc hạn, lỗi API, quản trị và hủy liên kết.',
  );
}

async function main() {
  unit();
  if (!process.argv.includes('--db')) return;
  const local = new URL(process.env.DATABASE_URL ?? '');
  if (
    process.env.APP_ENV !== 'local' ||
    !['localhost', '127.0.0.1', '[::1]'].includes(local.hostname)
  ) {
    throw new Error('Kiểm thử tích hợp yêu cầu PostgreSQL local.');
  }
  const schema = `zalo_verify_${randomUUID().replace(/-/g, '')}`;
  const url = new URL(local);
  url.searchParams.set('schema', schema);
  const db = new PrismaClient({ datasourceUrl: url.toString() });
  const admin = new PrismaClient({ datasourceUrl: local.toString() });
  try {
    execFileSync(
      process.execPath,
      [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'],
      {
        env: { ...process.env, DATABASE_URL: url.toString() },
        stdio: 'pipe',
      },
    );
    await integration(db as PrismaService);
  } finally {
    await db.$disconnect();
    assert.match(schema, /^zalo_verify_[a-f0-9]{32}$/);
    await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.$disconnect();
  }
}

void main().catch((error: unknown) => {
  if (
    error instanceof Error &&
    'stderr' in error &&
    Buffer.isBuffer(error.stderr)
  ) {
    console.error(
      error.stderr
        .toString()
        .replace(/postgres(?:ql)?:\/\/[^\s]+/gi, '[database-url]'),
    );
  } else {
    console.error(error);
  }
  process.exitCode = 1;
});
