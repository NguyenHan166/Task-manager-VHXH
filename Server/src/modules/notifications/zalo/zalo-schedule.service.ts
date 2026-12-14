import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { TaskAccessPolicy } from '../../../common/auth/task-access.policy';
import { PrismaService } from '../../../database/prisma.service';
import { ZaloApi } from './zalo-api';
import { DAY, localClock, localTime, receivesZaloKind } from './zalo-domain';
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
    const expiresAt = new Date(localTime(day).getTime() + DAY);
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
      const jobs: Prisma.ZaloJobCreateManyInput[] = [];
      for (const kind of ZALO_REMINDERS) {
        if (!receivesZaloKind(link.preferences, kind)) continue;
        const key = `schedule:${kind}:${user.id}:${day}`;
        // Check for either a grouped reminder or a legacy reminder for an individual task.
        const existing = await this.db.zaloJob.findFirst({
          where: { userId: user.id, kind, key: { startsWith: key } },
          select: { id: true },
        });
        if (existing) continue;
        const task = await this.db.task.findFirst({
          where: {
            AND: [
              reminderFilter(user, kind, day),
              this.access.readableTaskWhere(user),
            ],
          },
          select: { id: true },
        });
        if (task)
          jobs.push({ userId: user.id, kind, key, priority: 2, expiresAt });
      }
      if (jobs.length)
        await this.db.zaloJob.createMany({ data: jobs, skipDuplicates: true });
    }
  }
}
