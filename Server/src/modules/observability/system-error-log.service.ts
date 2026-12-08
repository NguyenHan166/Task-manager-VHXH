import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';

export type SystemErrorLogInput = {
  requestId: string;
  actorId?: string;
  status: number;
  method: string;
  path: string;
  errorType: string;
  errorCode?: string;
};

export type SystemErrorLogQuery = {
  page: number;
  pageSize: number;
  status?: number;
  search?: string;
};

@Injectable()
export class SystemErrorLogService {
  constructor(private readonly prisma: PrismaService) {}

  async record(input: SystemErrorLogInput): Promise<void> {
    const errorCode =
      input.errorCode && /^[A-Za-z0-9_.:-]{1,100}$/.test(input.errorCode)
        ? input.errorCode
        : undefined;
    try {
      await this.prisma.systemErrorLog.create({
        data: {
          requestId: input.requestId.slice(0, 128),
          actorId: input.actorId,
          status: input.status,
          method: input.method.slice(0, 12),
          path: input.path.slice(0, 512),
          errorType: input.errorType.slice(0, 120),
          errorCode,
        },
      });
    } catch {
      // Error logging must not alter the original response or create a log loop.
    }
  }

  async list(query: SystemErrorLogQuery) {
    const search = query.search?.trim();
    const where: Prisma.SystemErrorLogWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(search
        ? {
            OR: [
              { requestId: { contains: search, mode: 'insensitive' } },
              { path: { contains: search, mode: 'insensitive' } },
              { method: { contains: search, mode: 'insensitive' } },
              { errorType: { contains: search, mode: 'insensitive' } },
              { errorCode: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [items, total] = await this.prisma.$transaction(
      [
        this.prisma.systemErrorLog.findMany({
          where,
          orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        this.prisma.systemErrorLog.count({ where }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  @Cron('0 30 3 * * *')
  async pruneExpired() {
    const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    try {
      await this.prisma.systemErrorLog.deleteMany({
        where: { occurredAt: { lt: cutoff } },
      });
    } catch {
      // Retention cleanup is best-effort and runs again the next day.
    }
  }
}
