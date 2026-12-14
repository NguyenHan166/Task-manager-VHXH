import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, FolderOpen, PlusCircle } from "lucide-react";
import { AppShell } from "../../components/layout/AppShell";
import {
  Breadcrumb,
  PageHeader,
  Button,
  Card,
  CardContent,
  Input,
  EmptyState,
  Select,
} from "../../components/ui";
import { setSidebarCount } from "../../shared/sidebar-counts";
import { useSession } from "../auth/SessionContext";
import { loadProjects, useProjectData } from "./project-data";
import { LoadError, ProjectEditor, ProjectSummary } from "./ProjectControls";

export function ProjectsPage() {
  const { currentUser, isLeader, users } = useSession();
  const [showCreate, setShowCreate] = useState(false);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("ACTIVE");
  const load = useCallback(
    () => (currentUser ? loadProjects(currentUser) : Promise.resolve([])),
    [currentUser],
  );
  const { data, failed, retry } = useProjectData(
    currentUser?.id ?? "",
    load,
    "list",
  );
  useEffect(() => {
    if (data && currentUser)
      setSidebarCount(currentUser.id, "projects", data.length);
  }, [currentUser, data]);
  const filtered = data?.filter(
    (p) =>
      (status === "ALL" || status === p.status) &&
      p.name
        .toLocaleLowerCase("vi")
        .includes(search.trim().toLocaleLowerCase("vi")),
  );
  return (
    <AppShell>
      <div className="space-y-5">
        <Breadcrumb items={[{ label: "Dự án" }]} />
        <PageHeader
          title="Dự án"
          subtitle={
            isLeader
              ? "Theo dõi tiến độ và thời hạn các dự án của phòng."
              : "Theo dõi những công việc bạn tham gia theo từng dự án."
          }
          actions={
            isLeader && (
              <Button onClick={() => setShowCreate(true)} className="gap-2">
                <PlusCircle className="h-4 w-4" /> Thêm dự án mới
              </Button>
            )
          }
        />
        <div className="grid gap-3 sm:grid-cols-[1fr_14rem]">
          <Input
            aria-label="Tìm theo tên dự án"
            placeholder="Tìm theo tên dự án"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Select
            aria-label="Trạng thái dự án"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="ACTIVE">Đang triển khai</option>
            <option value="ARCHIVED">Đã lưu trữ</option>
            <option value="ALL">Tất cả dự án</option>
          </Select>
        </div>
        {failed && <LoadError retry={retry} />}
        {!filtered ? (
          !failed && <p role="status">Đang tải dự án…</p>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<FolderOpen className="h-10 w-10 text-slate-400" />}
            title={data?.length ? "Không có dự án phù hợp" : "Chưa có dự án"}
            description={
              data?.length
                ? "Thử đổi từ khóa hoặc trạng thái dự án."
                : isLeader
                  ? "Chọn Thêm dự án mới để bắt đầu."
                  : "Bạn chưa được phân công việc trong dự án nào."
            }
          />
        ) : (
          <div className="grid gap-5 xl:grid-cols-2">
            {filtered.map((project) => (
              <Card key={project.id} className="min-w-0">
                <CardContent className="space-y-4 p-5">
                  <Link
                    className="flex items-start justify-between gap-3 break-words text-lg font-bold text-text-primary hover:text-brand-700 hover:underline"
                    to={"/projects/" + project.id}
                  >
                    <span className="min-w-0">{project.name}</span>
                    <ArrowRight
                      aria-hidden
                      className="mt-1 h-5 w-5 shrink-0 text-brand-700"
                    />
                  </Link>
                  {project.description && (
                    <p className="line-clamp-2 break-words text-sm text-text-secondary">
                      {project.description}
                    </p>
                  )}
                  <ProjectSummary
                    project={project}
                    leader={isLeader}
                    owner={
                      users.find((u) => u.id === project.ownerId)?.displayName
                    }
                  />
                </CardContent>
              </Card>
            ))}
          </div>
        )}
        {showCreate && currentUser && isLeader && (
          <ProjectEditor
            userId={currentUser.id}
            close={() => setShowCreate(false)}
            onSaved={() => {
              setSearch("");
              setStatus("ACTIVE");
              retry();
            }}
          />
        )}
      </div>
    </AppShell>
  );
}
