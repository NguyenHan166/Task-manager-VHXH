import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { TaskAccessPolicy } from '../../../common/auth/task-access.policy';
import type { AuthenticatedUser } from '../../../common/auth/auth.types';
import { PrismaService } from '../../../database/prisma.service';
import {
  ACTIVE_TASK_STATES,
  DAY,
  localClock,
  localTime,
  ZALO_ZONE,
} from './zalo-domain';

const DUE_DATE = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: ZALO_ZONE,
});

export const ZALO_REMINDERS = ['DUE_TOMORROW', 'DUE_TODAY', 'OVERDUE'] as const;
type Reminder = (typeof ZALO_REMINDERS)[number];

export function personalTasks(actor: AuthenticatedUser): Prisma.TaskWhereInput {
  return {
    archivedAt: null,
    parentTaskId: null,
    OR: [
      { primaryAssigneeId: actor.id },
      { type: 'PERSONAL', createdById: actor.id },
      {
        participants: {
          some: { userId: actor.id, invitationStatus: 'ACCEPTED' },
        },
      },
    ],
  };
}

export function reminderFilter(
  actor: AuthenticatedUser,
  kind: Reminder,
  day: string,
): Prisma.TaskWhereInput {
  const today = localTime(day);
  const plannedDays = { DUE_TOMORROW: 1, DUE_TODAY: 0 };
  const base: Prisma.TaskWhereInput = {
    archivedAt: null,
    parentTaskId: null,
    primaryAssigneeId: actor.id,
    status: { in: [...ACTIVE_TASK_STATES] },
  };
  if (kind === 'OVERDUE') return { ...base, dueAt: { lt: today } };
  const start = new Date(today.getTime() + plannedDays[kind] * DAY);
  return {
    ...base,
    dueAt: { gte: start, lt: new Date(start.getTime() + DAY) },
  };
}

@Injectable()
export class ZaloTaskSummaries {
  constructor(
    private readonly db: PrismaService,
    private readonly access: TaskAccessPolicy,
  ) {}

  async summary(
    actor: AuthenticatedUser,
    kind: string,
    now: Date,
    taskId?: string | null,
  ) {
    const readable = {
      AND: [{ parentTaskId: null }, this.access.readableTaskWhere(actor)],
    };
    const day = localClock(now).day;
    const today = localTime(day);
    const tomorrow = new Date(today.getTime() + DAY);
    const soon = new Date(today.getTime() + 4 * DAY);
    const active: Prisma.TaskWhereInput = {
      status: { in: [...ACTIVE_TASK_STATES] },
    };
    const reminder = ZALO_REMINDERS.find((value) => value === kind);
    if (reminder) {
      const where = {
        AND: [
          readable,
          reminderFilter(actor, reminder, day),
          taskId ? { id: taskId } : {},
        ],
      };
      const [count, tasks] = await Promise.all([
        this.db.task.count({ where }),
        this.db.task.findMany({
          where,
          select: { code: true, dueAt: true },
          orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
          take: 8,
        }),
      ]);
      if (!count) return null;
      const lines = tasks.map((task) => {
        if (!task.dueAt) return task.code;
        const due = DUE_DATE.format(task.dueAt);
        if (kind !== 'OVERDUE') return `${task.code} · ${due}`;
        const days =
          (today.getTime() - localTime(localClock(task.dueAt).day).getTime()) /
          DAY;
        return `${task.code} · ${due} · Quá ${days} ngày`;
      });
      if (count > tasks.length)
        lines.push(`Còn ${count - tasks.length} nhiệm vụ khác.`);
      return [`${count} nhiệm vụ cần theo dõi.`, ...lines].join('\n');
    }
    const report = kind.startsWith('REPORT_') || kind === 'APPROVALS';
    if (report && actor.role === 'STAFF') return null;
    const scope: Prisma.TaskWhereInput = report
      ? { type: 'OFFICIAL', status: { not: 'DRAFT' } }
      : personalTasks(actor);
    const count = (filter: Prisma.TaskWhereInput = {}) =>
      this.db.task.count({ where: { AND: [readable, scope, filter] } });
    if (kind === 'APPROVALS')
      return `Đang chờ phê duyệt: ${await count({ status: 'IN_REVIEW' })} nhiệm vụ.`;
    const [total, doing, todayCount, soonCount, overdue, urgent] =
      await Promise.all([
        count(),
        count({ ...active }),
        count({ ...active, dueAt: { gte: today, lt: tomorrow } }),
        count({ ...active, dueAt: { gte: tomorrow, lt: soon } }),
        count({ ...active, dueAt: { lt: today } }),
        count({ ...active, priority: { in: ['HIGH', 'URGENT'] } }),
      ]);
    if (report) {
      if (!total) return null;
      const [done, approval] = await Promise.all([
        count({ status: 'DONE' }),
        count({ status: 'IN_REVIEW' }),
      ]);
      return `Tổng số: ${total}\nHoàn thành: ${done} (${Math.round((done * 100) / total)}%)\nĐang xử lý: ${doing}\nSắp đến hạn: ${soonCount}\nQuá hạn: ${overdue}\nChờ phê duyệt: ${approval}`;
    }
    if (kind === 'TODAY')
      return `Đến hạn hôm nay: ${todayCount}\nĐang xử lý: ${doing}`;
    if (kind === 'DEADLINE')
      return `Đến hạn hôm nay: ${todayCount}\nSắp đến hạn trong 3 ngày tới: ${soonCount}`;
    return `Đang xử lý: ${doing}\nĐến hạn hôm nay: ${todayCount}\nSắp đến hạn: ${soonCount}\nQuá hạn: ${overdue}\nƯu tiên cao hoặc khẩn: ${urgent}`;
  }
}
