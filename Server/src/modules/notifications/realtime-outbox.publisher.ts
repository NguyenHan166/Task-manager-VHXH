import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { RealtimeOutboxType } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { NotificationsGateway } from './notifications.gateway';
import { ZaloDeliveryService } from './zalo/zalo-delivery.service';
import { EmailDeliveryService } from './email/email-delivery.service';

type ClaimedOutboxRow = {
  id: string;
  type: RealtimeOutboxType;
  businessEventId: string;
  taskId: string | null;
  recipientId: string | null;
  notificationId: string | null;
  createdAt: Date;
  attempts: number;
};

@Injectable()
export class RealtimeOutboxPublisher {
  private readonly logger = new Logger(RealtimeOutboxPublisher.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: NotificationsGateway,
    private readonly zalo: ZaloDeliveryService,
    private readonly email: EmailDeliveryService,
  ) {}

  @Cron('*/5 * * * * *')
  async publishPending(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const claimed = await this.prisma.$transaction(
        (tx) =>
          tx.$queryRaw<ClaimedOutboxRow[]>`
          WITH picked AS (
            SELECT id
            FROM realtime_outbox
            WHERE delivered_at IS NULL
              AND next_attempt_at <= NOW()
              AND type <> 'MESSAGE_NEW'
              AND (
                type <> 'NOTIFICATION_NEW'
                OR EXISTS (
                  SELECT 1
                  FROM notifications
                  LEFT JOIN task_events ON task_events.id = notifications.business_event_id
                  LEFT JOIN tasks ON tasks.id = COALESCE(notifications.task_id, task_events.task_id)
                  WHERE notifications.id = realtime_outbox.notification_id
                    AND notifications.type <> 'CHAT_MESSAGE'
                    AND notifications.chat_room_id IS NULL
                    AND tasks.parent_task_id IS NULL
                )
              )
            ORDER BY created_at, id
            FOR UPDATE SKIP LOCKED
            LIMIT 100
          )
          UPDATE realtime_outbox AS queued
          SET attempts = queued.attempts + 1,
              next_attempt_at = NOW() + INTERVAL '30 seconds'
          FROM picked
          WHERE queued.id = picked.id
          RETURNING queued.id,
                    queued.type,
                    queued.business_event_id AS "businessEventId",
                    queued.task_id AS "taskId",
                    queued.recipient_id AS "recipientId",
                    queued.notification_id AS "notificationId",
                    queued.created_at AS "createdAt",
                    queued.attempts
        `,
      );

      for (const item of claimed) {
        try {
          if (
            item.type === RealtimeOutboxType.NOTIFICATION_NEW &&
            item.notificationId &&
            item.recipientId
          ) {
            await this.email.importNotification(item.notificationId);
            await this.zalo.importNotifications(item.notificationId);
            await this.gateway.publishNotification(
              item.recipientId,
              item.notificationId,
              item.id,
              item.createdAt,
            );
          } else if (
            item.type === RealtimeOutboxType.TASK_UPDATED &&
            item.taskId
          ) {
            await this.email.importTaskEvents(item.businessEventId);
            await this.zalo.importTaskEvents(item.businessEventId);
            await this.gateway.publishTaskUpdated(
              item.taskId,
              item.businessEventId,
              item.createdAt,
            );
          }
          await this.prisma.realtimeOutbox.updateMany({
            where: { id: item.id, deliveredAt: null },
            data: { deliveredAt: new Date(), lastError: null },
          });
        } catch {
          const retryDelayMs = Math.min(15 * 60_000, 1000 * 2 ** item.attempts);
          await this.prisma.realtimeOutbox.updateMany({
            where: { id: item.id, deliveredAt: null },
            data: {
              nextAttemptAt: new Date(Date.now() + retryDelayMs),
              lastError: 'outbox_delivery_failed',
            },
          });
          this.logger.warn(`Deferred outbox delivery ${item.id}`);
        }
      }
      void this.zalo
        .run()
        .catch(() => this.logger.warn('Deferred Zalo queue processing'));
    } finally {
      this.running = false;
    }
  }
}
