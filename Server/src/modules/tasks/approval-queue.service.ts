import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TaskAccessPolicy } from '../../common/auth/task-access.policy';
import type { AuthenticatedUser } from '../../common/auth/auth.types';
import { PrismaService } from '../../database/prisma.service';
import { taskPublication } from './task-assigner';
import { ApprovalQueueQueryDto, ApprovalQueueTab } from './tasks.dto';

const person = { displayName: true, jobTitle: true } as const;
const taskPreview = { id: true, code: true, title: true, dueAt: true } as const;
const reviewTask = {
  ...taskPreview,
  priority: true,
  createdById: true,
  events: { ...taskPublication, take: 1, select: { actorId: true } },
} satisfies Prisma.TaskSelect;

function withAssigner<
  T extends { createdById: string; events: { actorId: string | null }[] },
>({ events, ...task }: T) {
  return { ...task, assignedById: events[0]?.actorId ?? task.createdById };
}

@Injectable()
export class ApprovalQueueService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TaskAccessPolicy,
  ) {}

  private taskWhere(actor: AuthenticatedUser): Prisma.TaskWhereInput {
    return {
      type: 'OFFICIAL',
      parentTaskId: null,
      AND: [this.access.readableTaskWhere(actor)],
    };
  }

  async list(actor: AuthenticatedUser, query: ApprovalQueueQueryDto) {
    const { page, pageSize, search, tab } = query;
    const task = this.taskWhere(actor);
    const report: Prisma.TaskSubmissionWhereInput = {
      status: 'PENDING',
      task: { ...task, status: 'IN_REVIEW' },
    };
    const deadline: Prisma.TaskDeadlineRequestWhereInput = {
      status: 'PENDING',
      task,
    };
    const assignee: Prisma.TaskAssigneeRequestWhereInput = {
      status: 'PENDING',
      task,
    };
    const approval: Prisma.TaskApprovalWhereInput = { task };
    // Prisma uses LIKE/ILIKE for contains. Treat user input as literal text.
    const contains = {
      contains: search?.replace(/[\\%_]/g, '\\$&'),
      mode: Prisma.QueryMode.insensitive,
    };
    const taskSearch = [{ code: contains }, { title: contains }];
    const personSearch = {
      OR: [{ displayName: contains }, { jobTitle: contains }],
    };
    const window = { skip: (page - 1) * pageSize, take: pageSize };

    return this.prisma.$transaction(
      async (tx) => {
        const [submissions, deadlines, assignees, history] = await Promise.all([
          tx.taskSubmission.count({ where: report }),
          tx.taskDeadlineRequest.count({ where: deadline }),
          tx.taskAssigneeRequest.count({ where: assignee }),
          tx.taskApproval.count({ where: approval }),
        ]);
        const counts = {
          SUBMISSIONS: submissions,
          DEADLINES: deadlines,
          ASSIGNEES: assignees,
          HISTORY: history,
        };
        const result = { counts, page, pageSize };

        switch (tab) {
          case ApprovalQueueTab.SUBMISSIONS: {
            const where: Prisma.TaskSubmissionWhereInput = search
              ? {
                  ...report,
                  OR: [
                    {
                      task: {
                        OR: [
                          ...taskSearch,
                          { description: contains },
                          { deliverable: contains },
                          { primaryAssignee: personSearch },
                        ],
                      },
                    },
                    { submitter: personSearch },
                    { summary: contains },
                    { details: contains },
                    { notes: contains },
                  ],
                }
              : report;
            const [items, total] = await Promise.all([
              tx.taskSubmission.findMany({
                where,
                select: {
                  id: true,
                  submittedAt: true,
                  submitter: { select: person },
                  task: { select: reviewTask },
                },
                orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
                ...window,
              }),
              search ? tx.taskSubmission.count({ where }) : submissions,
            ]);
            return {
              ...result,
              total,
              submissions: items.map((item) => ({
                ...item,
                task: withAssigner(item.task),
              })),
            };
          }
          case ApprovalQueueTab.DEADLINES: {
            const where: Prisma.TaskDeadlineRequestWhereInput = search
              ? {
                  ...deadline,
                  OR: [
                    { task: { OR: taskSearch } },
                    { requester: personSearch },
                    { reason: contains },
                  ],
                }
              : deadline;
            const [items, total] = await Promise.all([
              tx.taskDeadlineRequest.findMany({
                where,
                include: {
                  task: { select: taskPreview },
                  requester: { select: person },
                },
                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                ...window,
              }),
              search ? tx.taskDeadlineRequest.count({ where }) : deadlines,
            ]);
            return { ...result, total, deadlines: items };
          }
          case ApprovalQueueTab.ASSIGNEES: {
            const where: Prisma.TaskAssigneeRequestWhereInput = search
              ? {
                  ...assignee,
                  OR: [
                    { task: { OR: taskSearch } },
                    { requester: personSearch },
                    { proposedAssignee: personSearch },
                    { reason: contains },
                  ],
                }
              : assignee;
            const [items, total] = await Promise.all([
              tx.taskAssigneeRequest.findMany({
                where,
                include: {
                  task: { select: taskPreview },
                  requester: { select: person },
                  proposedAssignee: { select: person },
                },
                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                ...window,
              }),
              search ? tx.taskAssigneeRequest.count({ where }) : assignees,
            ]);
            return { ...result, total, assignees: items };
          }
          case ApprovalQueueTab.HISTORY: {
            const decisions = (['APPROVED', 'RETURNED'] as const).filter(
              (value) =>
                value.toLowerCase().includes(search?.toLowerCase() ?? ''),
            );
            const where: Prisma.TaskApprovalWhereInput = search
              ? {
                  ...approval,
                  OR: [
                    { task: { OR: taskSearch } },
                    { decider: personSearch },
                    { reason: contains },
                    { decision: { in: decisions } },
                  ],
                }
              : approval;
            const [items, total] = await Promise.all([
              tx.taskApproval.findMany({
                where,
                include: {
                  task: { select: taskPreview },
                  decider: { select: person },
                },
                orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }],
                ...window,
              }),
              search ? tx.taskApproval.count({ where }) : history,
            ]);
            return { ...result, total, history: items };
          }
        }
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async dossier(
    actor: AuthenticatedUser,
    taskId: string,
    submissionId: string,
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        const task = await tx.task.findFirst({
          where: { ...this.taskWhere(actor), id: taskId },
          select: { ...reviewTask, status: true },
        });
        if (!task) throw new NotFoundException('Không tìm thấy công việc.');

        const report =
          task.status === 'IN_REVIEW' &&
          (await tx.taskSubmission.findFirst({
            where: { id: submissionId, taskId, status: 'PENDING' },
            include: {
              submitter: { select: person },
              fileLinks: {
                where: { removedAt: null, file: { status: 'READY' } },
                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                select: {
                  file: {
                    select: {
                      id: true,
                      originalName: true,
                      mimeType: true,
                      sizeBytes: true,
                      uploadedById: true,
                      status: true,
                      createdAt: true,
                    },
                  },
                },
              },
            },
          }));
        if (!report)
          throw new ConflictException(
            'Báo cáo đã thay đổi. Vui lòng mở lại hồ sơ.',
          );

        const previousReturns = await tx.taskApproval.findMany({
          where: { taskId, decision: 'RETURNED' },
          orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }],
        });
        const { fileLinks, submitter, ...submission } = report;
        return {
          task: withAssigner(task),
          submission,
          submitter,
          previousReturns,
          files: fileLinks.map(({ file }) => ({
            ...file,
            sizeBytes: Number(file.sizeBytes),
          })),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}
