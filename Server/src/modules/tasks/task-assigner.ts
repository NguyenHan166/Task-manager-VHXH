import type { Prisma, Task } from '@prisma/client';

export const taskPublication = {
  where: { kind: 'PUBLISHED' },
  orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
} satisfies Prisma.TaskEventFindFirstArgs;

export async function findTaskAssigner(
  tx: Prisma.TransactionClient,
  task: Pick<Task, 'id' | 'createdById'>,
): Promise<string> {
  const publication = await tx.taskEvent.findFirst({
    where: { ...taskPublication.where, taskId: task.id },
    orderBy: taskPublication.orderBy,
    select: { actorId: true },
  });
  return publication?.actorId ?? task.createdById;
}
