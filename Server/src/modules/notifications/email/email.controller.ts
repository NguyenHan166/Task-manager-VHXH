import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { EmailJobStatus } from '@prisma/client';
import { CurrentUser, Roles } from '../../../common/auth/auth.decorators';
import type { AuthenticatedUser } from '../../../common/auth/auth.types';
import { EmailDeliveryService } from './email-delivery.service';

const objectOf = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

@Controller('notifications/email')
@SkipThrottle({ login: true })
export class EmailController {
  constructor(private readonly email: EmailDeliveryService) {}

  @Get('me')
  status(@CurrentUser() actor: AuthenticatedUser) {
    return this.email.status(actor.id);
  }

  @Patch('preferences')
  preferences(@CurrentUser() actor: AuthenticatedUser, @Body() input: unknown) {
    const body = objectOf(input);
    if (
      typeof body.enabled !== 'boolean' ||
      Object.keys(body).some((key) => key !== 'enabled')
    ) {
      throw new BadRequestException('Thiết lập thông báo email không hợp lệ.');
    }
    return this.email.savePreferences(actor.id, body.enabled);
  }

  @Post('test')
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  test(@CurrentUser() actor: AuthenticatedUser) {
    return this.email.queueTest(actor.id);
  }
}

@Controller('admin/email')
@Roles('MANAGER', 'SYSTEM_ADMIN')
@SkipThrottle({ login: true })
export class EmailAdminController {
  constructor(private readonly email: EmailDeliveryService) {}

  @Get('jobs')
  jobs(@Query('page') rawPage: string, @Query('status') rawStatus?: string) {
    const page = Math.max(1, Math.min(1000, Math.floor(Number(rawPage)) || 1));
    let status: EmailJobStatus | undefined;
    if (rawStatus) {
      if (
        !Object.values(EmailJobStatus).includes(rawStatus as EmailJobStatus)
      ) {
        throw new BadRequestException('Trạng thái gửi email không hợp lệ.');
      }
      status = rawStatus as EmailJobStatus;
    }
    return this.email.listJobs(page, status);
  }

  @Post('jobs/:id/retry')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  retry(@Param('id', ParseUUIDPipe) id: string) {
    return this.email.retryJob(id);
  }

  @Post('jobs/:id/cancel')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  cancel(@Param('id', ParseUUIDPipe) id: string) {
    return this.email.cancelJob(id);
  }
}
