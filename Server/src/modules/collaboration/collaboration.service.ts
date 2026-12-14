import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { SystemClockService } from '../../common/time/system-clock.service';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { projectWork, readableProjects } from './project-scope';
import type { AuthenticatedUser } from '../../common/auth/auth.types';
import { TaskAccessPolicy } from '../../common/auth/task-access.policy';
import { PrismaService } from '../../database/prisma.service';
import {
  CalendarQueryDto,
  ProjectInputDto,
  ProjectPatchDto,
} from './collaboration.dto';

const bad = (message: string) =>
  new BadRequestException({ code: 'VALIDATION', message });
const forbidden = (message: string) =>
  new ForbiddenException({ code: 'FORBIDDEN', message });
const missing = () =>
  new NotFoundException({ code: 'NOT_FOUND', message: 'Project not found' });
const leader = (actor: AuthenticatedUser) =>
  actor.role === UserRole.MANAGER || actor.role === UserRole.DEPUTY_MANAGER;

@Injectable()
export class CollaborationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TaskAccessPolicy,
    private readonly clock: SystemClockService,
    private readonly gateway: NotificationsGateway,
  ) {}

  options(actor: AuthenticatedUser) {
    return this.prisma.project.findMany({
      where: readableProjects(actor, this.access),
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    });
  }

  async listProjects(actor: AuthenticatedUser, id?: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const projects = await tx.project.findMany({
          where: {
            AND: [readableProjects(actor, this.access), id ? { id } : {}],
          },
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        });
        if (!projects.length) return [];
        const stats = new Map(
          projects.map((p) => [
            p.id,
            { total: 0, completed: 0, inProgress: 0, overdue: 0, percent: 0 },
          ]),
        );
        const where: Prisma.TaskWhereInput = {
          projectId: { in: projects.map((p) => p.id) },
          AND: [projectWork, this.access.readableTaskWhere(actor)],
        };
        const totals = await tx.task.groupBy({
          by: ['projectId', 'status'],
          where,
          _count: { _all: true },
        });
        const overdue = await tx.task.groupBy({
          by: ['projectId'],
          where: {
            ...where,
            status: { not: 'DONE' },
            dueAt: { lt: this.clock.now() },
          },
          _count: { _all: true },
        });
        for (const row of totals) {
          const item = stats.get(row.projectId!)!;
          item.total += row._count._all;
          if (row.status === 'DONE') item.completed = row._count._all;
          if (row.status === 'IN_PROGRESS') item.inProgress = row._count._all;
        }
        for (const row of overdue)
          stats.get(row.projectId!)!.overdue = row._count._all;
        return projects.map((p) => {
          const item = stats.get(p.id)!;
          if (item.total)
            item.percent = Math.round((100 * item.completed) / item.total);
          return { ...p, taskCount: item.total, stats: item };
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async getProject(actor: AuthenticatedUser, id: string, optionsOnly = false) {
    if (optionsOnly) return this.projectForRead(actor, id);
    const [project] = await this.listProjects(actor, id);
    if (!project) throw missing();
    return project;
  }

  async createProject(actor: AuthenticatedUser, input: ProjectInputDto) {
    this.requireLeader(actor);
    this.validateRange(input.startAt, input.endAt);
    const created = await this.prisma.project.create({
      data: {
        name: input.name,
        description: input.description ?? '',
        ownerId: actor.id,
        startAt: input.startAt ? new Date(input.startAt) : null,
        endAt: input.endAt ? new Date(input.endAt) : null,
      },
    });
    this.gateway.notifyProjectChange(created.id);
    return created;
  }

  async updateProject(
    actor: AuthenticatedUser,
    id: string,
    input: ProjectPatchDto,
  ) {
    this.requireLeader(actor);
    const project = await this.prisma.project.findUnique({ where: { id } });
    if (!project) throw missing();
    if (actor.role !== UserRole.MANAGER && project.ownerId !== actor.id)
      throw forbidden('Bạn chỉ được sửa dự án do mình tạo.');
    const startAt =
      input.startAt === undefined
        ? project.startAt
        : input.startAt
          ? new Date(input.startAt)
          : null;
    const endAt =
      input.endAt === undefined
        ? project.endAt
        : input.endAt
          ? new Date(input.endAt)
          : null;
    this.validateRange(startAt?.toISOString(), endAt?.toISOString());
    const result = await this.prisma.project.updateMany({
      where: { id, updatedAt: project.updatedAt },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.startAt !== undefined ? { startAt } : {}),
        ...(input.endAt !== undefined ? { endAt } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      },
    });
    if (!result.count)
      throw new ConflictException({
        code: 'CONFLICT',
        message: 'Dự án vừa được cập nhật. Vui lòng tải lại.',
      });
    this.gateway.notifyProjectChange(id);
    return this.prisma.project.findUniqueOrThrow({ where: { id } });
  }

  async archiveProject(actor: AuthenticatedUser, id: string) {
    await this.updateProject(actor, id, { status: 'ARCHIVED' });
    return { id, status: 'ARCHIVED' as const };
  }

  async calendar(actor: AuthenticatedUser, query: CalendarQueryDto) {
    const from = new Date(query.from);
    const to = new Date(query.to);
    if (
      from >= to ||
      to.getTime() - from.getTime() > 93 * 24 * 60 * 60 * 1000
    ) {
      throw bad('Calendar range must be positive and no longer than 93 days');
    }
    if (query.projectId) await this.projectForRead(actor, query.projectId);
    return this.prisma.task.findMany({
      where: {
        AND: [
          this.access.readableTaskWhere(actor),
          { dueAt: { gte: from, lt: to } },
          ...(query.projectId ? [{ projectId: query.projectId }] : []),
        ],
      },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
    });
  }

  private async projectForRead(actor: AuthenticatedUser, id: string) {
    const project = await this.prisma.project.findFirst({
      where: { AND: [{ id }, readableProjects(actor, this.access)] },
    });
    if (!project) throw missing();
    return project;
  }

  private requireLeader(actor: AuthenticatedUser) {
    if (!leader(actor)) throw forbidden('Only leaders can manage projects');
  }

  private validateRange(start?: string | null, end?: string | null) {
    if (start && end && new Date(start) > new Date(end))
      throw bad('Ngày kết thúc không được trước ngày bắt đầu.');
  }
}
