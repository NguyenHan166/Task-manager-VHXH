import { Controller, Get, Query } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { UserRole } from '@prisma/client';
import { Roles } from '../../common/auth/auth.decorators';
import { PrismaService } from '../../database/prisma.service';
import { OperationsMetricsService } from '../observability/operations-metrics.service';
import { BackupService } from './backup.service';
import { SystemErrorLogService } from '../observability/system-error-log.service';
import { SystemErrorLogQueryDto } from './operations.dto';

@Controller()
@SkipThrottle({ login: true })
export class OperationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: OperationsMetricsService,
    private readonly backup: BackupService,
    private readonly errors: SystemErrorLogService,
  ) {}

  @Roles(UserRole.MANAGER, UserRole.SYSTEM_ADMIN)
  @Get('operations/metrics')
  async metricsSnapshot() {
    const [database] = await this.prisma.$queryRaw<
      Array<{ connections: bigint; maxConnections: number }>
    >`
      SELECT
        (SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()) AS "connections",
        current_setting('max_connections')::int AS "maxConnections"
    `;
    return {
      ...this.metrics.snapshot(),
      databaseConnections: Number(database?.connections ?? 0),
      databaseConnectionLimit: database?.maxConnections ?? 0,
      backup: await this.backup.getStatus(),
    };
  }

  @Roles(UserRole.MANAGER, UserRole.SYSTEM_ADMIN)
  @Get('operations/overview')
  async overview() {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [
      emailPending,
      emailProcessing,
      emailFailed,
      emailOldest,
      zaloPending,
      zaloProcessing,
      zaloFailed,
      zaloOldest,
      recentErrors,
      lastError,
      databaseSize,
      backup,
    ] = await Promise.all([
      this.prisma.emailJob.count({ where: { status: 'PENDING' } }),
      this.prisma.emailJob.count({ where: { status: 'PROCESSING' } }),
      this.prisma.emailJob.count({ where: { status: 'FAILED' } }),
      this.prisma.emailJob.findFirst({
        where: { status: { in: ['PENDING', 'PROCESSING'] } },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true },
      }),
      this.prisma.zaloJob.count({ where: { status: 'PENDING' } }),
      this.prisma.zaloJob.count({ where: { status: 'PROCESSING' } }),
      this.prisma.zaloJob.count({ where: { status: 'FAILED' } }),
      this.prisma.zaloJob.findFirst({
        where: { status: { in: ['PENDING', 'PROCESSING'] } },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true },
      }),
      this.prisma.systemErrorLog.count({
        where: { occurredAt: { gte: since } },
      }),
      this.prisma.systemErrorLog.findFirst({
        orderBy: { occurredAt: 'desc' },
        select: { occurredAt: true },
      }),
      this.prisma.$queryRaw<
        Array<{ bytes: bigint }>
      >`SELECT pg_database_size(current_database()) AS bytes`
        .then((rows) => Number(rows[0]?.bytes ?? 0))
        .catch(() => null),
      this.backup.getStatus(),
    ]);
    return {
      generatedAt: new Date(),
      databaseSizeBytes: databaseSize,
      email: {
        pending: emailPending,
        processing: emailProcessing,
        failed: emailFailed,
        oldestAt: emailOldest?.createdAt ?? null,
      },
      zalo: {
        pending: zaloPending,
        processing: zaloProcessing,
        failed: zaloFailed,
        oldestAt: zaloOldest?.createdAt ?? null,
      },
      errors: {
        last24Hours: recentErrors,
        lastAt: lastError?.occurredAt ?? null,
      },
      backup,
    };
  }

  @Roles(UserRole.MANAGER, UserRole.SYSTEM_ADMIN)
  @Get('backup')
  backupStatus() {
    return this.backup.getStatus();
  }

  @Roles(UserRole.MANAGER, UserRole.SYSTEM_ADMIN)
  @Get('operations/errors')
  errorsList(@Query() query: SystemErrorLogQueryDto) {
    return this.errors.list(query);
  }
}
