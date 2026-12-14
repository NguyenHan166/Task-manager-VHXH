import { NotificationsModule } from '../notifications/notifications.module';
import { Module } from '@nestjs/common';
import { CollaborationService } from './collaboration.service';
import { ProjectsController } from './projects.controller';
import { RecurrenceController } from './recurrence.controller';
import { RecurrenceService } from './recurrence.service';

@Module({
  imports: [NotificationsModule],
  controllers: [ProjectsController, RecurrenceController],
  providers: [CollaborationService, RecurrenceService],
})
export class CollaborationModule {}
