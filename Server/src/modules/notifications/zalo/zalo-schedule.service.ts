import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { TaskAccessPolicy } from '../../../common/auth/task-access.policy';
import { PrismaService } from '../../../database/prisma.service';
import { ZaloApi } from './zalo-api';
import {
  DAY,
  localClock,
  localTime,
  nextAllowed,
  preferences,
} from './zalo-domain';
import { reminderFilter, ZALO_REMINDERS } from './zalo-task-summaries';

@Injectable()
export class ZaloScheduleService {
  private readonly logger = new Logger(ZaloScheduleService.name);
  private running = false;

  constructor(
    private readonly db: PrismaService,
    private readonly api: ZaloApi,
    private readonly access: TaskAccessPolicy,
  ) {}

  @Cron('15 */30 * * * *')
  async tick() {
    if (!this.api.enabled || this.running) return;
    this.running = true;
    try {
      await this.schedule(new Date());
      const now = new Date();
      await this.db.zaloInbound.deleteMany({
        where: { createdAt: { lt: new Date(now.getTime() - DAY) } },
      });
      await this.db.zaloLinkCode.deleteMany({
        where: { expiresAt: { lt: new Date(now.getTime() - DAY) } },
      });
    } catch {
      this.logger.warn('zalo_scheduler_cycle_failed');
    } finally {
      this.running = false;
    }
  }

  async schedule(now: Date) {
    const { day } = localClock(now);
    const linked = await this.db.zaloLink.findMany({
      where: {
        botId: this.api.botId,
        chatId: { not: null },
        enabled: true,
        user: { status: 'ACTIVE' },
      },
      include: { user: true },
    });
    for (const link of linked) {
      const user = { ...link.user, username: link.user.email, sessionId: '' };
      const pref = preferences(link.preferences);
      const isDue = (time: string) => {
        const start = nextAllowed(localTime(day, time), pref).getTime();
        return now.getTime() >= start && now.getTime() < start + DAY;
      };
      const jobs: Prisma.ZaloJobCreateManyInput[] = [];
      const add = (
        kind: string,
        bucket = day,
        priority = -1,
        taskId?: string,
      ) =>
        jobs.push({
          userId: user.id,
          kind,
          taskId,
          key: `schedule:${kind}:${user.id}:${bucket}`,
          priority,
          expiresAt: new Date(localTime(day).getTime() + DAY),
        });
      if (isDue(pref.reminderTime)) {
        for (const kind of ZALO_REMINDERS) {
          if (!pref.types[kind]) continue;
          const tasks = await this.db.task.findMany({
            where: {
              AND: [
                reminderFilter(user, kind, day),
                this.access.readableTaskWhere(user),
              ],
            },
            orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
            select: { id: true, dueAt: true },
            take: 100,
          });
          if (!tasks.length) continue;
          if (pref.groupUpdates)
            add(kind, day, ['OVERDUE', 'DUE_TODAY'].includes(kind) ? 2 : -1);
          else
            for (const task of tasks) {
              add(kind, `${day}:${task.id}`, 0, task.id);
            }
        }
      }
      if (jobs.length)
        await this.db.zaloJob.createMany({ data: jobs, skipDuplicates: true });
    }
  }
}
