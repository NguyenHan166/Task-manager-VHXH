import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  PayloadTooLargeException,
  Post,
  Query,
} from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import {
  CurrentUser,
  Public,
  Roles,
} from '../../../common/auth/auth.decorators';
import type { AuthenticatedUser } from '../../../common/auth/auth.types';
import { ZaloAccountService } from './zalo-account.service';
import { ZaloAdminService } from './zalo-admin.service';
import { ZaloBotService } from './zalo-bot.service';
import { localTime, objectOf } from './zalo-domain';

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const pageOf = (v: unknown) =>
  Math.max(1, Math.min(1000, Math.floor(Number(v)) || 1));
const dateOf = (v: unknown) => {
  if (v === undefined || v === '') return undefined;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v))
    throw new BadRequestException('Ngày không hợp lệ.');
  const value = localTime(v);
  if (!Number.isFinite(value.getTime()))
    throw new BadRequestException('Ngày không hợp lệ.');
  return value;
};

@Controller('notifications/zalo')
@SkipThrottle({ login: true })
export class ZaloController {
  constructor(
    private readonly accounts: ZaloAccountService,
    private readonly bot: ZaloBotService,
  ) {}

  @Get('me')
  status(@CurrentUser() actor: AuthenticatedUser) {
    return this.accounts.status(actor.id);
  }

  @Post('link-code')
  @Throttle({ default: { limit: 5, ttl: 5 * 60_000 } })
  createCode(@CurrentUser() actor: AuthenticatedUser) {
    return this.accounts.createCode(actor.id);
  }

  @Delete('link')
  unlink(@CurrentUser() actor: AuthenticatedUser) {
    return this.accounts.unlink(actor.id);
  }

  @Patch('preferences')
  save(@CurrentUser() actor: AuthenticatedUser, @Body() input: unknown) {
    const body = objectOf(input);
    if (
      typeof body.enabled !== 'boolean' ||
      !body.preferences ||
      typeof body.preferences !== 'object' ||
      Array.isArray(body.preferences)
    )
      throw new BadRequestException('Thiết lập thông báo không hợp lệ.');
    return this.accounts.savePreferences(
      actor.id,
      body.enabled,
      body.preferences,
    );
  }

  @Post('test')
  @Throttle({ default: { limit: 4, ttl: 5 * 60_000 } })
  test(@CurrentUser() actor: AuthenticatedUser) {
    return this.accounts.queueTest(actor.id);
  }

  @Public()
  @Post('webhook')
  @HttpCode(200)
  @Throttle({ default: { limit: 240, ttl: 60_000 } })
  webhook(
    @Headers('x-bot-api-secret-token') secret: string | undefined,
    @Body() body: unknown,
  ) {
    if (Buffer.byteLength(JSON.stringify(body ?? null), 'utf8') > 8192)
      throw new PayloadTooLargeException();
    return this.bot.webhook(secret, body);
  }
}

@Controller('admin/zalo')
@Roles('MANAGER')
@SkipThrottle({ login: true })
export class ZaloAdminController {
  constructor(
    private readonly admin: ZaloAdminService,
    private readonly accounts: ZaloAccountService,
  ) {}

  @Get()
  overview() {
    return this.admin.overview();
  }

  @Get('connection')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  connection() {
    return this.admin.connection();
  }

  @Get('users')
  users(
    @Query('search') search: string,
    @Query('state') state: string,
    @Query('page') page: string,
  ) {
    return this.admin.users(
      typeof search === 'string' ? search.trim().slice(0, 100) : '',
      state,
      pageOf(page),
    );
  }

  @Delete('users/:id/link')
  unlink(@Param('id', ParseUUIDPipe) id: string) {
    return this.accounts.unlink(id);
  }

  @Post('users/:id/test')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  test(@Param('id', ParseUUIDPipe) id: string) {
    return this.accounts.queueTest(id);
  }

  @Get('jobs')
  jobs(@Query() query: Record<string, unknown>) {
    if (
      query.userId &&
      (typeof query.userId !== 'string' || !UUID.test(query.userId))
    ) {
      throw new BadRequestException('Người nhận không hợp lệ.');
    }
    return this.admin.jobs(
      {
        userId:
          typeof query.userId === 'string' && query.userId
            ? query.userId
            : undefined,
        status: typeof query.status === 'string' ? query.status : undefined,
        kind:
          typeof query.kind === 'string' && query.kind
            ? query.kind.slice(0, 64)
            : undefined,
        from: dateOf(query.from),
        to: dateOf(query.to),
      },
      pageOf(query.page),
    );
  }

  @Post('jobs/:id/retry')
  retry(@Param('id', ParseUUIDPipe) id: string) {
    return this.admin.changeJob(id, 'retry');
  }

  @Post('jobs/:id/cancel')
  cancel(@Param('id', ParseUUIDPipe) id: string) {
    return this.admin.changeJob(id, 'cancel');
  }

  @Patch('config')
  config(@CurrentUser() actor: AuthenticatedUser, @Body() input: unknown) {
    const body = objectOf(input);
    return this.admin.saveConfig(actor.id, body.settings, body.templates);
  }

  @Post('announcements')
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  announcement(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() input: unknown,
  ) {
    const body = objectOf(input);
    const {
      title,
      text,
      userIds,
      role,
      all,
      sendAt,
      urgent,
      confirmed,
      requestId,
      proof,
    } = body;
    const date =
      typeof sendAt === 'string' && sendAt ? new Date(sendAt) : undefined;
    if (
      typeof title !== 'string' ||
      !title.trim() ||
      title.length > 150 ||
      typeof text !== 'string' ||
      !text.trim() ||
      text.length > 1400 ||
      (userIds !== undefined &&
        (!Array.isArray(userIds) ||
          userIds.length > 500 ||
          userIds.some(
            (id: unknown) => typeof id !== 'string' || !UUID.test(id),
          ))) ||
      (role !== undefined &&
        !['MANAGER', 'DEPUTY_MANAGER', 'STAFF'].includes(String(role))) ||
      (date && !Number.isFinite(date.getTime())) ||
      (confirmed === true &&
        (typeof requestId !== 'string' ||
          !UUID.test(requestId) ||
          typeof proof !== 'string' ||
          !/^[a-f0-9]{64}$/.test(proof)))
    ) {
      throw new BadRequestException(
        'Nội dung, người nhận hoặc giờ gửi không hợp lệ.',
      );
    }
    return this.admin.announcement(actor.id, {
      title,
      text,
      userIds: userIds as string[] | undefined,
      role: typeof role === 'string' ? role : undefined,
      all: all === true,
      sendAt: date,
      urgent: urgent === true,
      confirmed: confirmed === true,
      requestId: typeof requestId === 'string' ? requestId : undefined,
      proof: typeof proof === 'string' ? proof : undefined,
    });
  }
}
