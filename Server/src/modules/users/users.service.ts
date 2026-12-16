import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  InvitationStatus,
  ParticipantRole,
  Prisma,
  TaskStatus,
  TaskType,
  UserRole,
  UserStatus,
  type User,
} from '@prisma/client';
import { hash } from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import type { AuthenticatedUser } from '../../common/auth/auth.types';
import { UserAccessPolicy } from '../../common/auth/user-access.policy';
import { rethrowUserConflict } from '../../common/auth/login-identifier';
import { PrismaService } from '../../database/prisma.service';
import { toSafeUser, type SafeUser } from '../auth/auth.service';
import type {
  CreateUserDto,
  ResetPasswordDto,
  UpdateUserDto,
  UserListQueryDto,
  WorkloadQueryDto,
} from './users.dto';

type DirectoryUser = Pick<
  User,
  | 'id'
  | 'email'
  | 'displayName'
  | 'role'
  | 'jobTitle'
  | 'department'
  | 'phoneNumber'
  | 'avatarUrl'
  | 'createdAt'
> & { username: string };

type Page<T> = {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
};

type CreateUserResult = {
  user: SafeUser;
  temporaryPassword?: string;
};

type UserWorkloadStats = {
  user: SafeUser | DirectoryUser;
  primaryCount: number;
  collabCount: number;
  doneCount: number;
  doneOnTimeCount: number;
  onTimeRate: number;
  overdueCount: number;
};

const directoryProjection = (user: User): DirectoryUser => ({
  id: user.id,
  username: user.email,
  email: user.email,
  displayName: user.displayName,
  role: user.role,
  jobTitle: user.jobTitle,
  department: user.department,
  phoneNumber: user.phoneNumber,
  avatarUrl: user.avatarUrl,
  createdAt: user.createdAt,
});

const notFound = (): NotFoundException =>
  new NotFoundException({ code: 'NOT_FOUND', message: 'User not found' });

const conflict = (message: string): ConflictException =>
  new ConflictException({ code: 'CONFLICT', message });

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: UserAccessPolicy,
    private readonly config: ConfigService,
  ) {}

  async list(
    actor: AuthenticatedUser,
    query: UserListQueryDto,
  ): Promise<Page<SafeUser | DirectoryUser>> {
    const isAdmin = this.access.canReadAdminUser(actor);
    if (!isAdmin && query.status && query.status !== UserStatus.ACTIVE) {
      throw notFound();
    }

    const where: Prisma.UserWhereInput = {
      ...(isAdmin
        ? query.status
          ? { status: query.status }
          : {}
        : { status: UserStatus.ACTIVE }),
      ...(query.role ? { role: query.role } : {}),
      ...(!isAdmin ? { NOT: { role: UserRole.SYSTEM_ADMIN } } : {}),
      ...(query.search
        ? {
            OR: [
              { displayName: { contains: query.search, mode: 'insensitive' } },
              { email: { contains: query.search, mode: 'insensitive' } },
              { jobTitle: { contains: query.search, mode: 'insensitive' } },
              { department: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [users, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      items: users.map((user) =>
        isAdmin ? toSafeUser(user) : directoryProjection(user),
      ),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async getById(
    actor: AuthenticatedUser,
    userId: string,
  ): Promise<SafeUser | DirectoryUser> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    this.access.assertVisibleUser(actor, user);
    return this.access.canReadAdminUser(actor)
      ? toSafeUser(user)
      : directoryProjection(user);
  }

  async create(
    input: CreateUserDto,
    actorId: string,
  ): Promise<CreateUserResult> {
    if (input.role === UserRole.SYSTEM_ADMIN) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message:
          'The system administrator account can only be provisioned by the bootstrap command',
      });
    }
    const defaultHash = this.config
      .get<string>('DEFAULT_USER_PASSWORD_HASH_B64')
      ?.trim();
    let generatedPassword: string | undefined;
    let passwordHash: string;
    if (input.initialPassword) {
      passwordHash = await hash(input.initialPassword, 12);
    } else if (defaultHash) {
      passwordHash = Buffer.from(defaultHash, 'base64').toString('utf8');
    } else {
      generatedPassword = this.newTemporaryPassword();
      passwordHash = await hash(generatedPassword, 12);
    }
    try {
      const user = await this.prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            email: input.email,
            displayName: input.displayName,
            role: input.role,
            status: UserStatus.ACTIVE,
            passwordHash,
            jobTitle: input.jobTitle,
            department: input.department ?? null,
            phoneNumber: input.phoneNumber ?? null,
          },
        });
        await tx.auditLog.create({
          data: {
            actorId,
            action: 'USER_CREATED',
            entity: 'User',
            entityId: created.id,
            after: {
              email: created.email,
              role: created.role,
              status: created.status,
            } satisfies Prisma.InputJsonObject,
          },
        });
        return created;
      });
      return {
        user: toSafeUser(user),
        ...(generatedPassword ? { temporaryPassword: generatedPassword } : {}),
      };
    } catch (error) {
      rethrowUserConflict(error);
    }
  }

  async update(
    actor: AuthenticatedUser,
    userId: string,
    input: UpdateUserDto,
  ): Promise<SafeUser> {
    if (Object.keys(input).length === 0) {
      throw new BadRequestException({
        code: 'VALIDATION',
        message: 'At least one user field is required',
      });
    }
    if (userId === actor.id && input.status === UserStatus.LOCKED) {
      throw conflict('You cannot lock your own account');
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        // Serialize every role/status mutation so concurrent requests cannot remove
        // the last ACTIVE Manager between the count and update.
        if (input.role !== undefined || input.status !== undefined) {
          await tx.$queryRaw(
            Prisma.sql`SELECT pg_advisory_xact_lock(0, 20261027) IS NULL AS "locked"`,
          );
        }

        const before = await tx.user.findUnique({ where: { id: userId } });
        if (!before) throw notFound();
        if (before.role === UserRole.SYSTEM_ADMIN) {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message:
              'The system administrator account cannot be changed through member management',
          });
        }
        if (input.role === UserRole.SYSTEM_ADMIN) {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message:
              'The system administrator account can only be provisioned by the bootstrap command',
          });
        }
        const updateData: Prisma.UserUpdateInput = {
          ...(input.displayName !== undefined
            ? { displayName: input.displayName }
            : {}),
          ...(input.email !== undefined ? { email: input.email } : {}),
          ...(input.role !== undefined ? { role: input.role } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.jobTitle !== undefined ? { jobTitle: input.jobTitle } : {}),
          ...(input.department !== undefined
            ? { department: input.department }
            : {}),
          ...(input.phoneNumber !== undefined
            ? { phoneNumber: input.phoneNumber }
            : {}),
        };
        const after = await tx.user.update({
          where: { id: userId },
          data: updateData,
        });

        if (
          before.role === UserRole.MANAGER &&
          before.status === UserStatus.ACTIVE &&
          (after.role !== UserRole.MANAGER ||
            after.status !== UserStatus.ACTIVE)
        ) {
          const activeManagerCount = await tx.user.count({
            where: { role: UserRole.MANAGER, status: UserStatus.ACTIVE },
          });
          if (activeManagerCount < 1) {
            throw conflict('At least one ACTIVE Manager must remain');
          }
        }
        const securityChanged =
          before.role !== after.role ||
          before.status !== after.status ||
          before.email !== after.email;
        if (securityChanged) {
          await tx.authSession.updateMany({
            where: { userId, revokedAt: null },
            data: { revokedAt: new Date() },
          });
        }

        const beforeAudit = this.auditSnapshot(before);
        const afterAudit = this.auditSnapshot(after);
        await tx.auditLog.create({
          data: {
            actorId: actor.id,
            action:
              before.status !== after.status
                ? after.status === UserStatus.LOCKED
                  ? 'USER_LOCKED'
                  : 'USER_UNLOCKED'
                : before.role !== after.role
                  ? 'USER_ROLE_CHANGED'
                  : 'USER_PROFILE_UPDATED',
            entity: 'User',
            entityId: userId,
            before: beforeAudit,
            after: afterAudit,
          },
        });
        return toSafeUser(after);
      });
    } catch (error) {
      rethrowUserConflict(error);
    }
  }

  async resetPassword(
    userId: string,
    input: ResetPasswordDto,
    actorId: string,
  ): Promise<{ temporaryPassword: string; message: string }> {
    const temporaryPassword = input.newPassword ?? this.newTemporaryPassword();
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true },
    });
    if (!user) throw notFound();
    if (user.role === UserRole.SYSTEM_ADMIN) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message:
          'The system administrator must change their own password from their profile',
      });
    }
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { passwordHash: await hash(temporaryPassword, 12) },
      });
      await tx.authSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.auditLog.create({
        data: {
          actorId,
          action: 'USER_PASSWORD_RESET',
          entity: 'User',
          entityId: userId,
          after: { passwordReset: true } satisfies Prisma.InputJsonObject,
        },
      });
    });
    return {
      temporaryPassword,
      message: 'Provide this password to the user through a secure channel.',
    };
  }

  async workload(
    actor: AuthenticatedUser,
    userId: string,
    query: WorkloadQueryDto,
  ): Promise<UserWorkloadStats> {
    this.access.assertCanReadWorkload(actor, userId);
    if (
      query.fromDate &&
      query.toDate &&
      new Date(query.fromDate).getTime() > new Date(query.toDate).getTime()
    ) {
      throw new BadRequestException({
        code: 'VALIDATION',
        message: 'fromDate must be earlier than or equal to toDate',
      });
    }
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw notFound();

    const createdAt = {
      ...(query.fromDate ? { gte: new Date(query.fromDate) } : {}),
      ...(query.toDate ? { lte: new Date(query.toDate) } : {}),
    };
    const hasDateFilter = Object.keys(createdAt).length > 0;
    const primaryTasks = await this.prisma.task.findMany({
      where: {
        type: TaskType.OFFICIAL,
        primaryAssigneeId: userId,
        status: { notIn: [TaskStatus.DRAFT, TaskStatus.CANCELLED] },
        ...(hasDateFilter ? { createdAt } : {}),
      },
      select: {
        status: true,
        dueAt: true,
        completedAt: true,
        completionDueAtSnapshot: true,
      },
    });
    const collaborationRows = await this.prisma.taskParticipant.findMany({
      where: {
        userId,
        role: ParticipantRole.COLLABORATOR,
        invitationStatus: InvitationStatus.ACCEPTED,
        task: {
          type: { in: [TaskType.OFFICIAL, TaskType.TEAM] },
          status: { notIn: [TaskStatus.DRAFT, TaskStatus.CANCELLED] },
          ...(hasDateFilter ? { createdAt } : {}),
        },
      },
      select: { taskId: true, task: { select: { primaryAssigneeId: true } } },
    });

    const now = new Date();
    const doneTasks = primaryTasks.filter(
      (task) => task.status === TaskStatus.DONE,
    );
    const doneOnTimeCount = doneTasks.filter(
      (task) =>
        task.completedAt !== null &&
        task.completionDueAtSnapshot !== null &&
        task.completedAt <= task.completionDueAtSnapshot,
    ).length;
    const overdueCount = primaryTasks.filter(
      (task) =>
        (task.status === TaskStatus.TODO ||
          task.status === TaskStatus.IN_PROGRESS ||
          task.status === TaskStatus.IN_REVIEW) &&
        task.dueAt !== null &&
        task.dueAt < now,
    ).length;
    const collabCount = collaborationRows.filter(
      (row) => row.task.primaryAssigneeId !== userId,
    ).length;

    return {
      user: this.access.canReadAdminUser(actor)
        ? toSafeUser(user)
        : directoryProjection(user),
      primaryCount: primaryTasks.length,
      collabCount,
      doneCount: doneTasks.length,
      doneOnTimeCount,
      onTimeRate:
        doneTasks.length > 0
          ? Math.round((doneOnTimeCount / doneTasks.length) * 100)
          : 0,
      overdueCount,
    };
  }

  async workloads(
    actor: AuthenticatedUser,
    query: WorkloadQueryDto,
  ): Promise<UserWorkloadStats[]> {
    if (
      query.fromDate &&
      query.toDate &&
      new Date(query.fromDate).getTime() > new Date(query.toDate).getTime()
    ) {
      throw new BadRequestException({
        code: 'VALIDATION',
        message: 'fromDate must be earlier than or equal to toDate',
      });
    }
    const isAdmin = this.access.canReadAdminUser(actor);
    const users = await this.prisma.user.findMany({
      where: isAdmin
        ? {}
        : { status: UserStatus.ACTIVE, NOT: { role: UserRole.SYSTEM_ADMIN } },
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
    });
    const operationalIds = users
      .filter((user) => user.role !== UserRole.SYSTEM_ADMIN)
      .map((user) => user.id);

    if (operationalIds.length === 0) {
      return users.map((user) => ({
        user: isAdmin ? toSafeUser(user) : directoryProjection(user),
        primaryCount: 0,
        collabCount: 0,
        doneCount: 0,
        doneOnTimeCount: 0,
        onTimeRate: 0,
        overdueCount: 0,
      }));
    }

    const fromDate = query.fromDate ? new Date(query.fromDate) : undefined;
    const toDate = query.toDate ? new Date(query.toDate) : undefined;
    const createdAt = {
      ...(fromDate ? { gte: fromDate } : {}),
      ...(toDate ? { lte: toDate } : {}),
    };
    const hasDateFilter = Object.keys(createdAt).length > 0;
    const now = new Date();
    const idSqlList = Prisma.join(
      operationalIds.map((id) => Prisma.sql`${id}::uuid`),
    );
    const dateSqlClauses: Prisma.Sql[] = [
      ...(fromDate ? [Prisma.sql`t."created_at" >= ${fromDate}`] : []),
      ...(toDate ? [Prisma.sql`t."created_at" <= ${toDate}`] : []),
    ];
    const primaryDateSqlClauses: Prisma.Sql[] = [
      ...(fromDate ? [Prisma.sql`"created_at" >= ${fromDate}`] : []),
      ...(toDate ? [Prisma.sql`"created_at" <= ${toDate}`] : []),
    ];

    const [groups, overdueRows, onTimeRows, collabRows] = await Promise.all([
      this.prisma.task.groupBy({
        by: ['primaryAssigneeId', 'status'],
        where: {
          type: TaskType.OFFICIAL,
          primaryAssigneeId: { in: operationalIds },
          status: { notIn: [TaskStatus.DRAFT, TaskStatus.CANCELLED] },
          ...(hasDateFilter ? { createdAt } : {}),
        },
        _count: { _all: true },
      }),
      this.prisma.task.groupBy({
        by: ['primaryAssigneeId'],
        where: {
          type: TaskType.OFFICIAL,
          primaryAssigneeId: { in: operationalIds },
          status: {
            in: [TaskStatus.TODO, TaskStatus.IN_PROGRESS, TaskStatus.IN_REVIEW],
          },
          dueAt: { lt: now },
          ...(hasDateFilter ? { createdAt } : {}),
        },
        _count: { _all: true },
      }),
      this.prisma.$queryRaw<Array<{ userId: string; count: bigint }>>(
        Prisma.sql`
          SELECT "primary_assignee_id" AS "userId", count(*) AS "count"
          FROM "tasks"
          WHERE "type" = 'OFFICIAL'::"TaskType"
            AND "status" = 'DONE'::"TaskStatus"
            AND "primary_assignee_id" IN (${idSqlList})
            AND "completed_at" IS NOT NULL
            AND "completion_due_at_snapshot" IS NOT NULL
            AND "completed_at" <= "completion_due_at_snapshot"
            ${primaryDateSqlClauses.length ? Prisma.sql`AND ${Prisma.join(primaryDateSqlClauses, ' AND ')}` : Prisma.empty}
          GROUP BY "primary_assignee_id"
        `,
      ),
      this.prisma.$queryRaw<Array<{ userId: string; count: bigint }>>(
        Prisma.sql`
          SELECT tp."user_id" AS "userId", count(*) AS "count"
          FROM "task_participants" tp
          INNER JOIN "tasks" t ON t."id" = tp."task_id"
          WHERE tp."user_id" IN (${idSqlList})
            AND tp."role" = 'COLLABORATOR'::"ParticipantRole"
            AND tp."invitation_status" = 'ACCEPTED'::"InvitationStatus"
            AND t."type" IN ('OFFICIAL'::"TaskType", 'TEAM'::"TaskType")
            AND t."status" NOT IN ('DRAFT'::"TaskStatus", 'CANCELLED'::"TaskStatus")
            AND (t."primary_assignee_id" IS NULL OR t."primary_assignee_id" <> tp."user_id")
            ${dateSqlClauses.length ? Prisma.sql`AND ${Prisma.join(dateSqlClauses, ' AND ')}` : Prisma.empty}
          GROUP BY tp."user_id"
        `,
      ),
    ]);

    const rowsByUser = new Map<string, Map<TaskStatus, number>>();
    for (const group of groups) {
      if (!group.primaryAssigneeId) continue;
      const values = rowsByUser.get(group.primaryAssigneeId) ?? new Map();
      values.set(group.status, group._count._all);
      rowsByUser.set(group.primaryAssigneeId, values);
    }
    const overdueByUser = new Map(
      overdueRows.flatMap((row) =>
        row.primaryAssigneeId
          ? [[row.primaryAssigneeId, row._count._all] as const]
          : [],
      ),
    );
    const onTimeByUser = new Map(
      onTimeRows.map((row) => [row.userId, Number(row.count)]),
    );
    const collabByUser = new Map(
      collabRows.map((row) => [row.userId, Number(row.count)]),
    );

    return users.map((user) => {
      const serialized = isAdmin ? toSafeUser(user) : directoryProjection(user);
      if (user.role === UserRole.SYSTEM_ADMIN) {
        return {
          user: serialized,
          primaryCount: 0,
          collabCount: 0,
          doneCount: 0,
          doneOnTimeCount: 0,
          onTimeRate: 0,
          overdueCount: 0,
        };
      }
      const values = rowsByUser.get(user.id);
      const doneCount = values?.get(TaskStatus.DONE) ?? 0;
      const doneOnTimeCount = onTimeByUser.get(user.id) ?? 0;
      const primaryCount = [...(values?.values() ?? [])].reduce(
        (total, count) => total + count,
        0,
      );
      return {
        user: serialized,
        primaryCount,
        collabCount: collabByUser.get(user.id) ?? 0,
        doneCount,
        doneOnTimeCount,
        onTimeRate:
          doneCount > 0 ? Math.round((doneOnTimeCount / doneCount) * 100) : 0,
        overdueCount: overdueByUser.get(user.id) ?? 0,
      };
    });
  }

  private newTemporaryPassword(): string {
    return randomBytes(24).toString('base64url');
  }

  private auditSnapshot(user: User): Prisma.InputJsonObject {
    return {
      email: user.email,
      role: user.role,
      status: user.status,
      displayName: user.displayName,
      jobTitle: user.jobTitle,
      department: user.department,
    } satisfies Prisma.InputJsonObject;
  }
}
