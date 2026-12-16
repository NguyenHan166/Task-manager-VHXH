import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/auth/auth.types';
import { PrismaService } from '../../database/prisma.service';
import type { AuditQueryDto } from '../dashboard/dashboard.dto';

const sensitiveKey =
  /(password|token|secret|cookie|signed.?url|object.?key|checksum|authorization|private.?key|database.?url|content|file.?bytes|refresh.?hash|access.?token)/i;

const redactJson = (value: Prisma.JsonValue): Prisma.JsonValue => {
  if (Array.isArray(value)) return value.map(redactJson);
  if (value && typeof value === 'object') {
    const output: Prisma.JsonObject = {};
    for (const [key, item] of Object.entries(value)) {
      if (item !== undefined && !sensitiveKey.test(key)) {
        output[key] = redactJson(item);
      }
    }
    return output;
  }
  return value;
};

const invalid = (message: string): BadRequestException =>
  new BadRequestException({ code: 'VALIDATION', message });

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async list(actor: AuthenticatedUser, query: AuditQueryDto) {
    if (
      actor.role !== UserRole.MANAGER &&
      actor.role !== UserRole.SYSTEM_ADMIN
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Audit logs are available to system administrators only',
      });
    }
    if (
      query.fromDate &&
      query.toDate &&
      new Date(query.fromDate).getTime() > new Date(query.toDate).getTime()
    ) {
      throw invalid('fromDate must be earlier than or equal to toDate');
    }
    const createdAt = {
      ...(query.fromDate ? { gte: new Date(query.fromDate) } : {}),
      ...(query.toDate ? { lte: new Date(query.toDate) } : {}),
    };
    const where: Prisma.AuditLogWhereInput = {
      ...(Object.keys(createdAt).length ? { createdAt } : {}),
      ...(query.actorId ? { actorId: query.actorId } : {}),
      ...(query.kind ? { action: query.kind } : {}),
      ...(query.entityType ? { entity: query.entityType } : {}),
      ...(query.entityId ? { entityId: query.entityId } : {}),
    };
    const [rows, total] = await this.prisma.$transaction(
      [
        this.prisma.auditLog.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        this.prisma.auditLog.count({ where }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );

    const taskMetaById = new Map<string, { code: string; title: string }>();
    if (actor.role === UserRole.MANAGER) {
      const uuidPattern =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const taskIds = Array.from(
        new Set(
          rows
            .filter(
              (row) =>
                (row.entity === 'TASK' || row.entity === 'Task') &&
                row.entityId &&
                uuidPattern.test(row.entityId),
            )
            .map((row) => row.entityId as string),
        ),
      );
      if (taskIds.length > 0) {
        const tasks = await this.prisma.task.findMany({
          where: { id: { in: taskIds } },
          select: { id: true, code: true, title: true },
        });
        for (const task of tasks) {
          taskMetaById.set(task.id, { code: task.code, title: task.title });
        }
      }
    }

    return {
      items: rows.map((row) => {
        const isTaskEntity = row.entity === 'TASK' || row.entity === 'Task';
        const liveTask =
          actor.role === UserRole.MANAGER && isTaskEntity && row.entityId
            ? taskMetaById.get(row.entityId)
            : undefined;
        const beforeObj =
          row.before &&
          typeof row.before === 'object' &&
          !Array.isArray(row.before)
            ? (row.before as Record<string, unknown>)
            : null;
        const fallbackCode =
          actor.role === UserRole.MANAGER &&
          isTaskEntity &&
          typeof beforeObj?.code === 'string'
            ? beforeObj.code
            : null;
        const fallbackTitle =
          actor.role === UserRole.MANAGER &&
          isTaskEntity &&
          typeof beforeObj?.title === 'string'
            ? beforeObj.title
            : null;
        return {
          id: row.id,
          actorId: row.actorId,
          kind: row.action,
          entityType: row.entity,
          entityId:
            row.entityId ??
            (row.entity === 'AppSettings' ? 'workspace-settings' : 'unknown'),
          before: row.before ? redactJson(row.before) : null,
          after: row.after ? redactJson(row.after) : null,
          createdAt: row.createdAt,
          taskCode: liveTask?.code ?? fallbackCode,
          taskTitle: liveTask?.title ?? fallbackTitle,
        };
      }),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }
}
