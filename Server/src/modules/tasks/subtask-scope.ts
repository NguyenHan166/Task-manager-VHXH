import { type Prisma, type Task, TaskStatus, TaskType } from '@prisma/client';

type TaskInTree = Pick<
  Task,
  'id' | 'type' | 'status' | 'parentTaskId' | 'archivedAt'
>;

export async function getSubtaskScope(
  tx: Prisma.TransactionClient,
  task: TaskInTree,
) {
  if (
    task.type === TaskType.PERSONAL ||
    task.archivedAt ||
    task.status === TaskStatus.DONE ||
    task.status === TaskStatus.CANCELLED
  )
    return null;
  const parent = task.parentTaskId
    ? await tx.task.findUnique({
        where: { id: task.parentTaskId },
        select: { id: true, parentTaskId: true },
      })
    : null;
  if (parent?.parentTaskId) return null;

  const root = await tx.task.findUniqueOrThrow({
    where: { id: parent?.id ?? task.id },
    select: {
      type: true,
      status: true,
      archivedAt: true,
      createdById: true,
      primaryAssigneeId: true,
      participants: {
        where: { role: 'COLLABORATOR', invitationStatus: 'ACCEPTED' },
        select: { userId: true },
      },
      events: {
        where: { kind: 'PUBLISHED' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 1,
        select: { actorId: true },
      },
    },
  });
  if (
    root.archivedAt ||
    root.status === TaskStatus.CANCELLED ||
    root.status === TaskStatus.DONE
  )
    return null;

  const assignerId =
    root.type === TaskType.OFFICIAL && root.status !== TaskStatus.DRAFT
      ? (root.events[0]?.actorId ?? root.createdById)
      : root.createdById;
  const assigneeIds = new Set(root.participants.map(({ userId }) => userId));
  if (root.primaryAssigneeId) assigneeIds.add(root.primaryAssigneeId);
  return { assignerId, assigneeIds: [...assigneeIds] };
}

export async function archiveSubtasks(
  tx: Prisma.TransactionClient,
  taskId: string,
  now: Date,
): Promise<string[]> {
  const archived = await tx.$queryRaw<Array<{ id: string }>>`
    WITH RECURSIVE descendants AS (
      SELECT id FROM tasks WHERE parent_task_id = ${taskId}::uuid
      UNION
      SELECT child.id FROM tasks child JOIN descendants ON child.parent_task_id = descendants.id
    )
    UPDATE tasks SET archived_at = ${now}, updated_at = ${now}, version = version + 1
    WHERE id IN (SELECT id FROM descendants) AND archived_at IS NULL
    RETURNING id
  `;
  return archived.map(({ id }) => id);
}

export async function isWorkTreeAssignee(
  tx: Prisma.TransactionClient,
  task: Pick<Task, 'id' | 'parentTaskId'>,
  userId: string,
): Promise<boolean> {
  if (!task.parentTaskId) return true;
  const root: Prisma.TaskWhereInput = {
    parentTaskId: null,
    archivedAt: null,
    OR: [
      { primaryAssigneeId: userId },
      {
        participants: {
          some: { userId, role: 'COLLABORATOR', invitationStatus: 'ACCEPTED' },
        },
      },
    ],
  };
  return Boolean(
    await tx.task.findFirst({
      where: { id: task.parentTaskId, OR: [root, { parent: { is: root } }] },
      select: { id: true },
    }),
  );
}

export async function publishTreeUpdate(
  tx: Prisma.TransactionClient,
  task: Pick<Task, 'id' | 'parentTaskId'>,
  eventId: string,
  createdAt: Date,
  descendantIds: string[] = [],
): Promise<void> {
  const taskIds = [
    task.id,
    ...(task.parentTaskId ? [task.parentTaskId] : []),
    ...descendantIds,
  ];
  await tx.realtimeOutbox.createMany({
    data: taskIds.map((taskId) => ({
      type: 'TASK_UPDATED',
      idempotencyKey:
        taskId === task.id ? `task:${eventId}` : `task:${eventId}:${taskId}`,
      businessEventId: eventId,
      taskId,
      createdAt,
    })),
  });
}
