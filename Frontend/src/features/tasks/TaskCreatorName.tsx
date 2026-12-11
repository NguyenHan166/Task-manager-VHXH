import { useSession } from "../auth/SessionContext";
import type { Task } from "../../shared/data-contract";

export function TaskCreatorName({ task }: { task: Task }) {
  const { users } = useSession();
  if (task.type === "PERSONAL") return null;

  const isPublished = task.type === "OFFICIAL" && task.status !== "DRAFT";
  const creatorName = task.creatorName?.trim() || users.find((user) => user.id === task.createdById)?.displayName;
  const name = isPublished ? task.assignedByName?.trim() || creatorName : creatorName;
  if (!name) return null;

  const label = isPublished ? "Người giao" : "Người tạo";

  return (
    <span className="min-w-0 max-w-full text-xs text-text-secondary [overflow-wrap:anywhere]">
      {label}: <span className="font-medium text-text-primary">{name}</span>
    </span>
  );
}
