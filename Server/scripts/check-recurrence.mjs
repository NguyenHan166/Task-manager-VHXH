/* global fetch */
import 'dotenv/config';
import { URL } from 'node:url';
import { setTimeout } from 'node:timers';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { PrismaClient } from '@prisma/client';

const url = new URL(process.env.DATABASE_URL ?? '');
if (
  !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
  !decodeURIComponent(url.pathname.slice(1)).startsWith(
    'office_workspace_phase07_verify_recurrence',
  )
) {
  throw new Error(
    'Use a disposable localhost database named office_workspace_phase07_verify_recurrence*.',
  );
}
const fixture = JSON.parse(
  await readFile('../docs/backend-plan/phase-00/kpi-fixture.v1.json', 'utf8'),
);
const prisma = new PrismaClient();
const probe = createServer();
probe.listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = probe.address().port;
await new Promise((resolve, reject) =>
  probe.close((error) => (error ? reject(error) : resolve())),
);
const server = spawn(process.execPath, ['dist/main.js'], {
  env: {
    ...process.env,
    APP_ENV: 'local',
    PORT: String(port),
    EMAIL_ENABLED: 'false',
    ZALO_BOT_ENABLED: 'false',
    BACKUP_BUCKET: '',
    BACKUP_LOCAL_DIR: '',
    BACKUP_ENCRYPTION_KEY: '',
    BACKUP_S3_ENDPOINT: '',
    BACKUP_S3_ACCESS_KEY_ID: '',
    BACKUP_S3_SECRET_ACCESS_KEY: '',
  },
  stdio: 'ignore',
  windowsHide: true,
});
const base = `http://127.0.0.1:${port}/api/`;
async function request(method, path, token, body) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const payload = await response.json();
  return { status: response.status, data: payload.data, error: payload.error };
}
async function main() {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(base + 'health/ready')).ok) {
        ready = true;
        break;
      }
    } catch {
      /* starting */
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.ok(ready, 'backend ready');
  const sessions = {};
  for (const alias of ['u01', 'u06', 'u02', 'u03']) {
    const email = fixture.users.find((user) => user.alias === alias).email;
    const reply = await request('POST', 'auth/login', null, {
      email,
      password: process.env.DEMO_SEED_PASSWORD,
    });
    assert.equal(reply.status, 200, `login ${alias}`);
    sessions[alias] = reply.data;
  }
  const admin = await request('POST', 'auth/login', null, {
    email: process.env.RECURRENCE_TEST_ADMIN_EMAIL,
    password: process.env.RECURRENCE_TEST_ADMIN_PASSWORD,
  });
  assert.equal(admin.status, 200, 'system administrator login');
  const token = (alias) => sessions[alias].accessToken;
  assert.equal(
    (await request('GET', 'recurrence-rules', admin.data.accessToken)).status,
    403,
  );
  assert.equal(
    (await request('GET', 'recurrence-instances', admin.data.accessToken))
      .status,
    403,
  );
  const input = {
    title: 'Recurrence isolated test',
    scope: 'CUSTOM',
    assigneeIds: [sessions.u02.user.id],
    frequency: 'MONTHLY',
    priority: 'NORMAL',
    dueAfterHours: 48,
    nextRunAt: '2027-01-31T01:00:00.000Z',
  };
  assert.equal(
    (await request('POST', 'recurrence-rules', token('u02'), input)).status,
    403,
  );
  assert.equal(
    (await request('POST', 'recurrence-rules', admin.data.accessToken, input))
      .status,
    403,
  );
  const created = await request(
    'POST',
    'recurrence-rules',
    token('u06'),
    input,
  );
  assert.equal(created.status, 201);
  const ruleId = created.data.id;
  const generated = await request(
    'POST',
    `recurrence-rules/${ruleId}/generate`,
    token('u01'),
  );
  assert.equal(generated.status, 200);
  const task = generated.data.task;
  assert.equal(task.createdById, sessions.u06.user.id);
  assert.equal(
    (
      await prisma.recurrenceRule.findUniqueOrThrow({ where: { id: ruleId } })
    ).nextRunAt.toISOString(),
    '2027-02-28T01:00:00.000Z',
  );
  assert.equal(
    await prisma.notification.count({
      where: {
        taskId: task.id,
        type: 'TASK_ASSIGNED',
        recipientId: sessions.u02.user.id,
      },
    }),
    1,
  );
  assert.equal(
    await prisma.realtimeOutbox.count({
      where: { taskId: task.id, type: 'NOTIFICATION_NEW' },
    }),
    1,
  );
  assert.equal(
    (await request('GET', `tasks/${task.id}`, token('u01'))).status,
    200,
  );
  assert.equal(
    (await request('GET', `tasks/${task.id}`, token('u06'))).status,
    200,
  );
  assert.equal(
    (await request('GET', `tasks/${task.id}`, token('u02'))).status,
    200,
  );
  assert.equal(
    (await request('GET', `tasks/${task.id}`, token('u03'))).status,
    404,
  );
  const instances = await request('GET', 'recurrence-instances', token('u02'));
  assert.ok(
    instances.data.some(
      (item) =>
        item.ruleId === ruleId &&
        item.tasks.some((itemTask) => itemTask.id === task.id),
    ),
  );
  const otherInstances = await request(
    'GET',
    'recurrence-instances',
    token('u03'),
  );
  assert.ok(!otherInstances.data.some((item) => item.ruleId === ruleId));
  assert.equal(
    (await request('POST', `tasks/${task.id}/start`, token('u02'), {})).status,
    200,
  );
  const submission = await request(
    'POST',
    `tasks/${task.id}/submissions`,
    token('u02'),
    { summary: 'Isolated test report', fileIds: [] },
  );
  assert.equal(submission.status, 201);
  assert.equal(
    (
      await request('POST', `tasks/${task.id}/approve`, token('u06'), {
        submissionId: submission.data.submission.id,
      })
    ).status,
    200,
  );
  const generatedSecond = await request(
    'POST',
    `recurrence-rules/${ruleId}/generate`,
    token('u01'),
  );
  assert.equal(generatedSecond.status, 200);
  assert.equal(
    (
      await prisma.recurrenceRule.findUniqueOrThrow({ where: { id: ruleId } })
    ).nextRunAt.toISOString(),
    '2027-03-31T01:00:00.000Z',
  );
  assert.equal(
    (
      await request('PATCH', `recurrence-rules/${ruleId}`, token('u01'), {
        scope: 'CUSTOM',
        assigneeIds: [sessions.u03.user.id],
      })
    ).status,
    200,
  );
  const history = await request('GET', 'recurrence-rules', token('u02'));
  assert.ok(
    history.data.some((rule) => rule.id === ruleId),
    'previous assignee sees history',
  );
  const all = await request(
    'PATCH',
    `recurrence-rules/${ruleId}`,
    token('u01'),
    { scope: 'ALL' },
  );
  assert.equal(all.status, 200);
  assert.equal(all.data.assigneeIds.length, 0);
  assert.equal(
    (await request('DELETE', `recurrence-rules/${ruleId}`, token('u01')))
      .status,
    200,
  );
  assert.equal(
    (
      await request('POST', `recurrence-rules/${ruleId}/toggle`, token('u01'), {
        active: true,
      })
    ).status,
    404,
  );
  const deletedHistory = await request('GET', 'recurrence-rules', token('u02'));
  assert.ok(
    deletedHistory.data.find((rule) => rule.id === ruleId)?.deletedAt,
    'deleted rule remains available for history',
  );
  const backlogInput = {
    ...input,
    title: 'Recurrence overdue test',
    frequency: 'WEEKLY',
    nextRunAt: new Date(Date.now() - 8 * 86_400_000).toISOString(),
  };
  const backlog = await request(
    'POST',
    'recurrence-rules',
    token('u01'),
    backlogInput,
  );
  assert.equal(backlog.status, 201);
  const { RecurrenceService } = await import(
    '../dist/modules/collaboration/recurrence.service.js'
  );
  const { BusinessCodeService } = await import(
    '../dist/database/business-code.service.js'
  );
  const { TaskAccessPolicy } = await import(
    '../dist/common/auth/task-access.policy.js'
  );
  const workerA = new RecurrenceService(
    prisma,
    new BusinessCodeService(),
    new TaskAccessPolicy(),
  );
  const workerB = new RecurrenceService(
    prisma,
    new BusinessCodeService(),
    new TaskAccessPolicy(),
  );
  await Promise.all([workerA.generateDueRules(), workerB.generateDueRules()]);
  // One worker may lose a serializable transaction and defer the remaining period.
  await workerA.generateDueRules();
  const caughtUp = await prisma.recurrenceRule.findUniqueOrThrow({
    where: { id: backlog.data.id },
    include: { instances: true },
  });
  assert.equal(
    caughtUp.instances.length,
    2,
    'missed weekly periods are generated once',
  );
  assert.ok(
    caughtUp.nextRunAt > new Date(),
    'schedule advances beyond the catch-up period',
  );
  await workerA.generateDueRules();
  assert.equal(
    await prisma.recurrenceInstance.count({
      where: { ruleId: backlog.data.id },
    }),
    2,
    'repeated scan does not create duplicates',
  );
  console.log(
    'PASS recurrence role, notifications, history, deletion, monthly schedule and workflow checks',
  );
}
try {
  await main();
} finally {
  await prisma.$disconnect();
  server.kill();
}
