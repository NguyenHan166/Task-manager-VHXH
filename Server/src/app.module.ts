import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ScheduleModule } from '@nestjs/schedule';
import { validateEnv } from './config/validate-env';
import { JwtAuthGuard } from './common/auth/jwt-auth.guard';
import { normalizeLogin } from './common/auth/login-identifier';
import { RolesGuard } from './common/auth/roles.guard';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { TasksModule } from './modules/tasks/tasks.module';
import { FilesModule } from './modules/files/files.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { RemindersModule } from './modules/reminders/reminders.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { ReportsModule } from './modules/reports/reports.module';
import { SettingsModule } from './modules/settings/settings.module';
import { AuditModule } from './modules/audit/audit.module';
import { OperationsModule } from './modules/operations/operations.module';
import { ObservabilityModule } from './modules/observability/observability.module';
import { RequestMetricsInterceptor } from './modules/observability/request-metrics.interceptor';
import { ClockModule } from './common/time/clock.module';
import { CollaborationModule } from './modules/collaboration/collaboration.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    ObservabilityModule,
    ClockModule,
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([
      {
        name: 'default',
        ttl: 60_000,
        limit: 60,
        getTracker: (request) => {
          const req = request as unknown as Request;
          return req.authUser?.id ?? req.ip ?? 'unknown';
        },
      },
      {
        name: 'read',
        ttl: 60_000,
        limit: 300,
        getTracker: (request) => {
          const req = request as unknown as Request;
          return req.authUser?.id ?? req.ip ?? 'unknown';
        },
      },
      {
        name: 'login',
        ttl: 60_000,
        limit: 5,
        getTracker: (request) => {
          const req = request as unknown as Request;
          const body = req.body;
          const identifier =
            typeof body === 'object' &&
            body !== null &&
            'email' in body &&
            typeof (body as { email?: unknown }).email === 'string'
              ? normalizeLogin((body as { email: string }).email)
              : '';
          const identifierHash = createHash('sha256')
            .update(identifier)
            .digest('hex')
            .slice(0, 24);
          return `${req.ip ?? 'unknown'}:${identifierHash}`;
        },
      },
    ]),
    DatabaseModule,
    HealthModule,
    AuthModule,
    UsersModule,
    TasksModule,
    FilesModule,
    NotificationsModule,
    RemindersModule,
    DashboardModule,
    ReportsModule,
    SettingsModule,
    AuditModule,
    OperationsModule,
    CollaborationModule,
  ],
  providers: [
    { provide: APP_INTERCEPTOR, useClass: RequestMetricsInterceptor },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule {}
