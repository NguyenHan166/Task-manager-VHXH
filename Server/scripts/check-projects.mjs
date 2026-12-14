/* global fetch, AbortSignal */
import 'dotenv/config';
import { URL } from 'node:url';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { io } from 'socket.io-client';

const url = new URL(process.env.DATABASE_URL ?? '');
if (
  !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
  !/^\/office_workspace_verify_projects\w*$/.test(url.pathname)
) {
  throw new Error(
    'Use a migrated disposable localhost database named office_workspace_verify_projects*.',
  );
}
const prisma = new PrismaClient();
const probe = createServer();
probe.listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const server = spawn(process.execPath, ['dist/main.js'], {
  env: {
    ...process.env,
    APP_ENV: 'local',
    PORT: String(port),
    EMAIL_ENABLED: 'false',
    ZALO_BOT_ENABLED: 'false',
    ZALO_BOT_POLLING: 'false',
    BACKUP_BUCKET: '',
    BACKUP_LOCAL_DIR: '',
    BACKUP_ENCRYPTION_KEY: '',
    BACKUP_S3_ENDPOINT: '',
    BACKUP_S3_ACCESS_KEY_ID: '',
    BACKUP_S3_SECRET_ACCESS_KEY: '',
    LOGIN_RATE_LIMIT_PER_MINUTE: '12',
    SYSTEM_CLOCK_OVERRIDE: '',
  },
  windowsHide: true,
  stdio: 'ignore',
});
const base = 'http://127.0.0.1:' + port;
const sockets = [];
async function api(
  actor,
  method,
  path,
  body,
  expected = method === 'POST' ? 201 : 200,
) {
  const response = await fetch(base + '/api/' + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(actor ? { authorization: 'Bearer ' + actor.accessToken } : {}),
    },
    body: body && JSON.stringify(body),
  });
  const payload = await response.json();
  assert.equal(
    response.status,
    expected,
    method +
      ' ' +
      path +
      ' ' +
      response.status +
      ' ' +
      (payload.error?.code ?? ''),
  );
  return payload.data;
}
async function watch(actor) {
  const socket = io(base + '/realtime', {
    auth: { token: actor.accessToken },
    transports: ['websocket'],
    reconnection: false,
  });
  sockets.push(socket);
  const messages = [];
  socket.on('project:updated', (event) => messages.push(event));
  await once(socket, 'connect', { signal: AbortSignal.timeout(5000) });
  socket.emit('projects:watch', true);
  return messages;
}
async function until(check) {
  for (let i = 0; i < 120; i++) {
    if (check()) return;
    await wait(100);
  }
  assert.fail('Timed out waiting for project update');
}
try {
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error('Test server stopped');
    if (
      await fetch(base + '/api/health/ready')
        .then((r) => r.ok)
        .catch(() => false)
    )
      break;
    await wait(200);
  }
  const password = randomUUID(),
    passwordHash = await bcrypt.hash(password, 10);
  const actors = [];
  for (const role of [
    'MANAGER',
    'DEPUTY_MANAGER',
    'STAFF',
    'STAFF',
    'SYSTEM_ADMIN',
  ]) {
    const email = randomUUID() + '@example.com';
    await prisma.user.create({
      data: { email, role, displayName: 'Sample ' + role, passwordHash },
    });
    actors.push(
      await api(null, 'POST', 'auth/login', { email, password }, 200),
    );
  }
  const [manager, deputy, staff, other, admin] = actors;
  const fields = {
    name: 'Project',
    description: 'Test',
    startAt: null,
    endAt: null,
  };
  for (const actor of [staff, admin])
    await api(actor, 'POST', 'projects', fields, 403);
  await api(
    manager,
    'POST',
    'projects',
    { ...fields, ownerId: manager.user.id, status: 'ACTIVE' },
    400,
  );
  await api(
    manager,
    'POST',
    'projects',
    { ...fields, startAt: '2030-01-31', endAt: '2030-01-01' },
    400,
  );
  const first = await api(manager, 'POST', 'projects', fields);
  const second = await api(deputy, 'POST', 'projects', {
    ...fields,
    name: 'Deputy project',
  });
  const path = 'projects/' + first.id,
    dest = 'projects/' + second.id;
  assert.equal(first.ownerId, manager.user.id);
  assert.equal(first.status, 'ACTIVE');
  await api(deputy, 'PATCH', path, { name: 'No' }, 403);
  await api(deputy, 'DELETE', path, null, 403);
  await api(deputy, 'PATCH', dest, { name: 'Updated' });
  await api(manager, 'PATCH', dest, { description: 'Manager edit' });
  await api(deputy, 'DELETE', dest);
  await api(deputy, 'PATCH', dest, { status: 'ACTIVE' });
  await api(staff, 'GET', path, null, 404);
  await api(admin, 'GET', path, null, 404);
  const feed = await watch(manager),
    personal = await watch(staff),
    hidden = await watch(other);
  await wait(300);
  await api(manager, 'PATCH', path, { name: 'Renamed' });
  await until(() =>
    feed.some((e) => e.id === first.id && e.kind === 'metadata'),
  );
  const assignment = {
    title: 'Example',
    deliverable: 'Output',
    priority: 'NORMAL',
    assigneeIds: [staff.user.id],
    dueAt: new Date(Date.now() + 864000000).toISOString(),
    projectId: first.id,
  };
  const task = await api(deputy, 'POST', 'tasks/assign', assignment);
  const taskPath = 'tasks/' + task.id;
  assert.equal((await api(manager, 'GET', path)).stats.total, 0);
  await api(staff, 'GET', path, null, 404);
  await api(deputy, 'POST', taskPath + '/publish', {}, 200);
  await until(() =>
    personal.some((e) => e.id === first.id && e.kind === 'tasks'),
  );
  const child = await api(deputy, 'POST', taskPath + '/subtasks', {
    title: 'Child',
    primaryAssigneeId: staff.user.id,
    dueAt: null,
  });
  assert.equal(child.dueAt, task.dueAt);
  await api(
    deputy,
    'PATCH',
    'tasks/' + child.id,
    { projectId: second.id },
    400,
  );
  await api(staff, 'PATCH', taskPath, { projectId: null }, 403);
  await api(deputy, 'PATCH', taskPath, { projectId: second.id });
  assert.equal(
    (await prisma.task.findUniqueOrThrow({ where: { id: child.id } }))
      .projectId,
    second.id,
  );
  await api(staff, 'GET', path, null, 404);
  await until(() =>
    personal.some((e) => e.id === first.id && e.kind === 'removed'),
  );
  assert.equal((await api(staff, 'GET', dest)).stats.total, 1);
  await api(deputy, 'PATCH', taskPath, { projectId: null });
  await api(deputy, 'PATCH', taskPath, { projectId: first.id });
  const draft = await api(manager, 'POST', 'tasks/assign', assignment);
  await api(manager, 'PATCH', path, { status: 'ARCHIVED' });
  await api(manager, 'POST', 'tasks/assign', assignment, 400);
  await api(manager, 'POST', 'tasks/' + draft.id + '/publish', {}, 400);
  await api(staff, 'POST', taskPath + '/start', {}, 200);
  await api(manager, 'PATCH', path, { status: 'ACTIVE' });
  assert.equal(hidden.length, 0);
  await api(other, 'GET', path, null, 404);
  await prisma.task.createMany({
    data: Array.from({ length: 21 }, (_, i) => ({
      code: randomUUID(),
      title: 'Work ' + i,
      createdById: manager.user.id,
      primaryAssigneeId: other.user.id,
      projectId: first.id,
      type: 'OFFICIAL',
      assignedAt: new Date(),
      dueAt: new Date(Date.now() - 3600000),
      status: i === 20 ? 'CANCELLED' : i < 5 ? 'DONE' : 'TODO',
      completedAt: i < 5 ? new Date() : null,
    })),
  });
  const options = await api(manager, 'GET', 'projects?view=options');
  assert.ok(options.some((p) => p.id === first.id && !p.stats));
  assert.equal(
    (await api(staff, 'GET', path + '?view=options')).stats,
    undefined,
  );
  await api(admin, 'GET', path + '?view=options', null, 404);
  const result = await api(manager, 'GET', path);
  assert.equal(result.tasks, undefined);
  assert.deepEqual(result.stats, {
    total: 21,
    completed: 5,
    inProgress: 1,
    overdue: 15,
    percent: 24,
  });
  assert.deepEqual(
    (await api(manager, 'GET', 'projects')).find((p) => p.id === first.id)
      .stats,
    result.stats,
  );
  assert.equal((await api(staff, 'GET', path)).stats.total, 1);
  const query = 'tasks?projectWork=true&projectId=' + first.id + '&pageSize=20';
  const page = await api(manager, 'GET', query);
  assert.equal(page.items.length, 20);
  assert.equal(page.total, 21);
  assert.equal((await api(manager, 'GET', query + '&page=2')).items.length, 1);
  assert.equal(
    (
      await api(
        manager,
        'GET',
        query + '&status=DONE&search=Work&primaryAssigneeId=' + other.user.id,
      )
    ).total,
    5,
  );
  assert.equal((await api(staff, 'GET', query)).total, 1);
  assert.equal((await api(staff, 'GET', query + '&search=Work')).total, 0);
  await api(
    staff,
    'POST',
    taskPath + '/progress',
    { progressPercent: 80, isBlocked: false },
    200,
  );
  const submit = async (summary) =>
    api(staff, 'POST', taskPath + '/submissions', { summary, fileIds: [] });
  const sent = await submit('Initial result');
  assert.equal(sent.task.status, 'IN_REVIEW');
  await api(
    manager,
    'POST',
    taskPath + '/approve',
    { submissionId: sent.submission.id },
    403,
  );
  await api(
    deputy,
    'POST',
    taskPath + '/return',
    { submissionId: sent.submission.id, reason: 'Add detail' },
    200,
  );
  const final = await submit('Final result');
  await api(
    deputy,
    'POST',
    taskPath + '/approve',
    { submissionId: final.submission.id },
    200,
  );
  assert.equal((await api(staff, 'GET', path)).stats.percent, 100);
  assert.equal((await api(manager, 'GET', path)).stats.completed, 6);
  await api(manager, 'PATCH', taskPath, { projectId: null }, 409);
  const standalone = await api(manager, 'POST', 'tasks/assign', {
    ...assignment,
    projectId: null,
  });
  await api(manager, 'POST', 'tasks/' + standalone.id + '/publish', {}, 200);
  const standaloneChild = await api(
    manager,
    'POST',
    'tasks/' + standalone.id + '/subtasks',
    { title: 'Separate child', primaryAssigneeId: staff.user.id },
  );
  assert.equal(standaloneChild.dueAt, standalone.dueAt);
  assert.equal((await api(manager, 'GET', path)).stats.total, 21);
  console.log(
    'PASS project workflow, review ownership and independent assignment',
  );
  console.log(
    'PASS project roles, assignment, archive, subtree, socket access, statistics, filters and pagination',
  );
} finally {
  sockets.forEach((s) => s.disconnect());
  server.kill();
  await prisma.$disconnect();
}
