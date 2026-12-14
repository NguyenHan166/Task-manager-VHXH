import { BadRequestException } from '@nestjs/common';
import { Prisma, TaskStatus } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/auth/auth.types';
import type { TaskAccessPolicy } from '../../common/auth/task-access.policy';

export const projectWork = {
  parentTaskId: null,
  type: { in: ['OFFICIAL', 'TEAM'] },
  status: { notIn: [TaskStatus.DRAFT, TaskStatus.CANCELLED] },
} satisfies Prisma.TaskWhereInput;

export function readableProjects(
  actor: AuthenticatedUser,
  access: TaskAccessPolicy,
): Prisma.ProjectWhereInput {
  if (actor.role === 'SYSTEM_ADMIN') return { id: { in: [] } };
  if (actor.role === 'MANAGER' || actor.role === 'DEPUTY_MANAGER') return {};
  return {
    OR: [
      { ownerId: actor.id },
      {
        tasks: {
          some: { AND: [projectWork, access.readableTaskWhere(actor)] },
        },
      },
    ],
  };
}

// Keep the project active through commit, including concurrent archive requests.
export async function lockActiveProject(
  tx: Prisma.TransactionClient,
  id: string,
) {
  const [project] = await tx.$queryRaw<{ ownerId: string }[]>`
    SELECT owner_id AS "ownerId" FROM projects
    WHERE id = ${id}::uuid AND status = 'ACTIVE' FOR SHARE
  `;
  if (!project)
    throw new BadRequestException({
      code: 'VALIDATION',
      message: 'Dự án không tồn tại hoặc đã lưu trữ. Vui lòng chọn lại.',
    });
  return project;
}
