import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NotificationsGateway } from './notifications.gateway';
import { NotificationsService } from './notifications.service';
import { RealtimeOutboxPublisher } from './realtime-outbox.publisher';
import { ZaloController, ZaloAdminController } from './zalo/zalo.controller';
import { ZaloApi } from './zalo/zalo-api';
import { ZaloAccountService } from './zalo/zalo-account.service';
import { ZaloAdminService } from './zalo/zalo-admin.service';
import { ZaloDeliveryService } from './zalo/zalo-delivery.service';
import { ZaloScheduleService } from './zalo/zalo-schedule.service';
import { ZaloBotService } from './zalo/zalo-bot.service';
import { ZaloTaskSummaries } from './zalo/zalo-task-summaries';
import {
  EmailController,
  EmailAdminController,
} from './email/email.controller';
import { EmailDeliveryService } from './email/email-delivery.service';
import { GmailApi } from './email/gmail-api';

@Module({
  controllers: [
    NotificationsController,
    ZaloController,
    ZaloAdminController,
    EmailController,
    EmailAdminController,
  ],
  providers: [
    NotificationsService,
    NotificationsGateway,
    RealtimeOutboxPublisher,
    ZaloApi,
    ZaloAccountService,
    ZaloAdminService,
    ZaloDeliveryService,
    ZaloScheduleService,
    ZaloBotService,
    ZaloTaskSummaries,
    GmailApi,
    EmailDeliveryService,
  ],
  exports: [NotificationsService, NotificationsGateway],
})
export class NotificationsModule {}
