import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  InvitationStatus,
  ParticipantRole,
  Prisma,
  TaskStatus,
  TaskType,
  UserRole,
  type Task,
} from '@prisma/client';
import type { AuthenticatedUser } from '../../common/auth/auth.types';
import { TaskAccessPolicy } from '../../common/auth/task-access.policy';
import { PrismaService } from '../../database/prisma.service';
import { SystemClockService } from '../../common/time/system-clock.service';
import { DashboardService } from '../dashboard/dashboard.service';
import type { ReportTasksQueryDto } from '../dashboard/dashboard.dto';
import {
  renderCsv,
  renderXlsxWorkbook,
  type ExportCell,
  type ExportRow,
  type ExportSheet,
  type StyledExportRow,
} from './report-export';

const MAX_EXPORT_ROWS = 5_000;
const ACTIVE_STATUSES: TaskStatus[] = [
  TaskStatus.TODO,
  TaskStatus.IN_PROGRESS,
  TaskStatus.IN_REVIEW,
];
const ARCHIVED_COMPLETED_OFFICIAL: Prisma.TaskWhereInput = {
  archivedAt: { not: null },
  type: TaskType.OFFICIAL,
  status: TaskStatus.DONE,
  approvedAt: { not: null },
  approvedById: { not: null },
};

const invalid = (message: string): BadRequestException =>
  new BadRequestException({ code: 'VALIDATION', message });
const forbidden = (): ForbiddenException =>
  new ForbiddenException({
    code: 'FORBIDDEN',
    message: 'Task reports are not available for your role',
  });

const publicTask = (task: Task) => ({
  id: task.id,
  code: task.code,
  type: task.type,
  title: task.title,
  description: task.description,
  deliverable: task.deliverable,
  status: task.status,
  priority: task.priority,
  progressPercent: task.progressPercent,
  createdById: task.createdById,
  primaryAssigneeId: task.primaryAssigneeId,
  projectId: task.projectId,
  parentTaskId: task.parentTaskId,
  assignedAt: task.assignedAt,
  dueAt: task.dueAt,
  completedAt: task.completedAt,
  approvedById: task.approvedById,
  approvedAt: task.approvedAt,
  completionDueAtSnapshot: task.completionDueAtSnapshot,
  isBlocked: task.isBlocked,
  blockedReason: task.blockedReason,
  createdAt: task.createdAt,
  updatedAt: task.updatedAt,
  archivedAt: task.archivedAt,
  version: task.version,
});

const vietnameseDate = (date: Date): string =>
  new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).format(date);

const STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Bản nháp',
  TODO: 'Chưa thực hiện',
  IN_PROGRESS: 'Đang thực hiện',
  IN_REVIEW: 'Chờ phê duyệt',
  DONE: 'Đã hoàn thành',
  CANCELLED: 'Đã hủy',
};

const PRIORITY_LABELS: Record<string, string> = {
  URGENT: 'Khẩn cấp',
  HIGH: 'Cao',
  NORMAL: 'Bình thường',
  LOW: 'Thấp',
};

type ExportWorkloadRow = {
  displayName: string;
  jobTitle: string;
  email: string;
  accountStatus: string;
  primaryCount: number;
  todoCount: number;
  inProgressCount: number;
  inReviewCount: number;
  doneCount: number;
  doneOnTimeCount: number;
  lateCount: number;
  onTimeRateLabel: string;
  overdueCount: number;
  collabCount: number;
};

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TaskAccessPolicy,
    private readonly dashboard: DashboardService,
    private readonly clock: SystemClockService,
  ) {}

  kpi(actor: AuthenticatedUser, filters: ReportTasksQueryDto) {
    return this.dashboard.kpiReport(actor, filters);
  }

  async tasks(actor: AuthenticatedUser, query: ReportTasksQueryDto) {
    this.validateQuery(query);
    const where = this.taskWhere(actor, query);
    const [rows, total] = await this.prisma.$transaction(
      [
        this.prisma.task.findMany({
          where,
          orderBy: this.orderBy(query),
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        this.prisma.task.count({ where }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    return {
      items: rows.map(publicTask),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async exportTasks(
    actor: AuthenticatedUser,
    query: ReportTasksQueryDto & { format: 'CSV' | 'XLSX' },
  ): Promise<{ body: Buffer; contentType: string; filename: string }> {
    if (
      actor.role !== UserRole.MANAGER &&
      actor.role !== UserRole.DEPUTY_MANAGER
    ) {
      throw forbidden();
    }
    this.validateQuery(query);
    const [rows, kpiReport, projectRecord, assigneeRecord] = await Promise.all([
      this.prisma.task.findMany({
        where: this.taskWhere(actor, query),
        orderBy: this.orderBy(query),
        take: MAX_EXPORT_ROWS + 1,
        include: {
          primaryAssignee: { select: { displayName: true } },
          project: { select: { name: true } },
        },
      }),
      this.dashboard.kpiReport(actor, query),
      query.projectId
        ? this.prisma.project.findUnique({
            where: { id: query.projectId },
            select: { name: true },
          })
        : Promise.resolve(null),
      query.primaryAssigneeId
        ? this.prisma.user.findUnique({
            where: { id: query.primaryAssigneeId },
            select: { displayName: true },
          })
        : Promise.resolve(null),
    ]);
    if (rows.length > MAX_EXPORT_ROWS) {
      throw invalid(`Export is limited to ${MAX_EXPORT_ROWS} tasks`);
    }
    const generatedAt = this.clock.now();
    const doneCount = rows.filter(
      (task) => task.status === TaskStatus.DONE,
    ).length;
    const archivedCompletedCount = rows.filter(
      (task) => task.archivedAt !== null && task.status === TaskStatus.DONE,
    ).length;
    const completedOnTimeCount = rows.filter(
      (task) =>
        task.status === TaskStatus.DONE &&
        task.completedAt !== null &&
        task.completionDueAtSnapshot !== null &&
        task.completedAt <= task.completionDueAtSnapshot,
    ).length;
    const lateCount = Math.max(doneCount - completedOnTimeCount, 0);
    const overdueCount = rows.filter(
      (task) =>
        task.archivedAt === null &&
        ACTIVE_STATUSES.includes(task.status) &&
        task.dueAt !== null &&
        task.dueAt < generatedAt,
    ).length;
    const statusCounts = new Map<TaskStatus, number>();
    for (const task of rows) {
      statusCounts.set(task.status, (statusCounts.get(task.status) ?? 0) + 1);
    }
    const onTimeRateValue =
      doneCount > 0 ? Math.round((completedOnTimeCount / doneCount) * 100) : 0;
    const onTimeRateLabel = doneCount > 0 ? `${onTimeRateValue}%` : '—';

    const workloadRows: ExportWorkloadRow[] = kpiReport.workloads.map(
      (entry) => {
        const rawUser = entry.user as {
          displayName?: string;
          jobTitle?: string;
          email?: string;
          status?: string;
        };
        const userDone = entry.doneCount;
        const userOnTime = entry.doneOnTimeCount;
        return {
          displayName: String(rawUser.displayName ?? '—'),
          jobTitle: String(rawUser.jobTitle ?? ''),
          email: String(rawUser.email ?? ''),
          accountStatus:
            rawUser.status === 'LOCKED' ? 'Đã khóa' : 'Đang hoạt động',
          primaryCount: entry.primaryCount,
          todoCount: entry.todoCount,
          inProgressCount: entry.inProgressCount,
          inReviewCount: entry.inReviewCount,
          doneCount: userDone,
          doneOnTimeCount: userOnTime,
          lateCount: Math.max(userDone - userOnTime, 0),
          onTimeRateLabel: userDone > 0 ? `${entry.onTimeRate}%` : 'Chưa có',
          overdueCount: entry.overdueCount,
          collabCount: entry.collabCount,
        };
      },
    );

    const filters = this.filterSummary(query, {
      projectName: projectRecord?.name ?? null,
      assigneeName: assigneeRecord?.displayName ?? null,
    });
    const stamp = generatedAt
      .toISOString()
      .replaceAll(/[-:]/g, '')
      .replace('T', '-')
      .slice(0, 15);
    const extension = query.format === 'CSV' ? 'csv' : 'xlsx';
    const filename = `bao-cao-cong-viec-${stamp}.${extension}`;

    if (query.format === 'CSV') {
      const csvRows = this.buildCsvRows({
        actor,
        generatedAt,
        filters,
        includeArchivedCompleted: Boolean(query.includeArchivedCompleted),
        rows,
        statusCounts,
        doneCount,
        archivedCompletedCount,
        completedOnTimeCount,
        lateCount,
        overdueCount,
        onTimeRateValue,
        workloadRows,
      });
      return {
        body: renderCsv(csvRows),
        contentType: 'text/csv; charset=utf-8',
        filename,
      };
    }

    const sheets = this.buildXlsxSheets({
      actor,
      generatedAt,
      filters,
      includeArchivedCompleted: Boolean(query.includeArchivedCompleted),
      rows,
      statusCounts,
      doneCount,
      archivedCompletedCount,
      completedOnTimeCount,
      lateCount,
      overdueCount,
      onTimeRateLabel,
      workloadRows,
    });
    return {
      body: renderXlsxWorkbook(sheets),
      contentType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      filename,
    };
  }

  private buildCsvRows(input: {
    actor: AuthenticatedUser;
    generatedAt: Date;
    filters: string;
    includeArchivedCompleted: boolean;
    rows: Array<
      Task & {
        primaryAssignee: { displayName: string } | null;
        project: { name: string } | null;
      }
    >;
    statusCounts: Map<TaskStatus, number>;
    doneCount: number;
    archivedCompletedCount: number;
    completedOnTimeCount: number;
    lateCount: number;
    overdueCount: number;
    onTimeRateValue: number;
    workloadRows: ExportWorkloadRow[];
  }): ExportRow[] {
    const {
      actor,
      generatedAt,
      filters,
      includeArchivedCompleted,
      rows,
      statusCounts,
      doneCount,
      archivedCompletedCount,
      completedOnTimeCount,
      lateCount,
      overdueCount,
      onTimeRateValue,
      workloadRows,
    } = input;

    const workloadTableRows: ExportRow[] = [
      ['Bảng phân bổ khối lượng công việc theo Người chủ trì'],
      [
        'STT',
        'Họ và tên',
        'Chức vụ',
        'Email',
        'Trạng thái TK',
        'Tổng chủ trì',
        'Chưa làm',
        'Đang làm',
        'Chờ duyệt',
        'Đã xong',
        'Đúng hạn',
        'Trễ hạn',
        'Tỷ lệ đúng hạn (%)',
        'Quá hạn',
        'Việc phối hợp',
      ],
      ...workloadRows.map((item, index) => [
        index + 1,
        item.displayName,
        item.jobTitle,
        item.email,
        item.accountStatus,
        item.primaryCount,
        item.todoCount,
        item.inProgressCount,
        item.inReviewCount,
        item.doneCount,
        item.doneOnTimeCount,
        item.lateCount,
        item.onTimeRateLabel,
        item.overdueCount,
        item.collabCount,
      ]),
    ];

    const taskTableRows: ExportRow[] = [
      ['Danh sách chi tiết công việc theo bộ lọc'],
      [
        'Mã công việc',
        'Tên công việc',
        'Trạng thái',
        'Lưu trữ',
        'Ưu tiên',
        'Người chủ trì',
        'Hạn (UTC)',
        'Hạn (Việt Nam)',
        'Hoàn thành (UTC)',
        'Hoàn thành (Việt Nam)',
        'Đánh giá tiến độ',
        'Dự án',
        'Ngày tạo (UTC)',
      ],
      ...rows.map((task) => [
        task.code,
        task.title,
        STATUS_LABELS[task.status] ?? task.status,
        task.archivedAt ? 'Đã lưu trữ' : 'Đang hiển thị',
        PRIORITY_LABELS[task.priority] ?? task.priority,
        task.primaryAssignee?.displayName ?? '',
        task.dueAt?.toISOString() ?? '',
        task.dueAt ? vietnameseDate(task.dueAt) : '',
        task.completedAt?.toISOString() ?? '',
        task.completedAt ? vietnameseDate(task.completedAt) : '',
        this.evaluateProgress(task, generatedAt),
        task.project?.name ?? '',
        task.createdAt.toISOString(),
      ]),
    ];

    return [
      ['Báo cáo danh sách công việc'],
      ['Người xuất', actor.displayName],
      ['Mốc tạo UTC', generatedAt.toISOString()],
      ['Mốc tạo Việt Nam', vietnameseDate(generatedAt)],
      [
        'Phạm vi',
        includeArchivedCompleted
          ? 'OFFICIAL đã phát hành trong toàn phòng (bao gồm việc đã lưu trữ hoàn thành)'
          : 'OFFICIAL đã phát hành đang hiển thị trong toàn phòng',
      ],
      ['Bộ lọc', filters],
      ['Số dòng công việc theo bộ lọc', rows.length],
      [],
      ['Tóm tắt KPI của chính tập dòng xuất'],
      ['Chỉ số', 'Giá trị', 'Mẫu số / định nghĩa'],
      [
        'OFFICIAL đã phát hành trong tập xuất',
        rows.length,
        'Dòng sau toàn bộ filter; loại DRAFT/CANCELLED',
      ],
      [
        'Đang chờ xử lý',
        statusCounts.get(TaskStatus.TODO) ?? 0,
        'OFFICIAL có trạng thái TODO',
      ],
      [
        'Đang thực hiện',
        statusCounts.get(TaskStatus.IN_PROGRESS) ?? 0,
        'OFFICIAL có trạng thái IN_PROGRESS',
      ],
      [
        'Đang chờ duyệt',
        statusCounts.get(TaskStatus.IN_REVIEW) ?? 0,
        'OFFICIAL có trạng thái IN_REVIEW',
      ],
      [
        'Đã hoàn thành',
        doneCount,
        archivedCompletedCount > 0
          ? `OFFICIAL có trạng thái DONE (gồm ${archivedCompletedCount} việc đã lưu trữ)`
          : 'OFFICIAL có trạng thái DONE',
      ],
      [
        'Quá hạn',
        overdueCount,
        'TODO/IN_PROGRESS/IN_REVIEW với dueAt < thời điểm xuất',
      ],
      [
        'Hoàn thành đúng hạn',
        completedOnTimeCount,
        'DONE với completedAt <= completionDueAtSnapshot',
      ],
      [
        'Hoàn thành trễ hạn',
        lateCount,
        'DONE với completedAt > completionDueAtSnapshot',
      ],
      [
        'Tỷ lệ hoàn thành đúng hạn (%)',
        doneCount > 0 ? onTimeRateValue : '—',
        `Mẫu số: ${doneCount} task DONE trong cùng tập xuất`,
      ],
      [],
      ...workloadTableRows,
      [],
      ...taskTableRows,
    ];
  }

  private buildXlsxSheets(input: {
    actor: AuthenticatedUser;
    generatedAt: Date;
    filters: string;
    includeArchivedCompleted: boolean;
    rows: Array<
      Task & {
        primaryAssignee: { displayName: string } | null;
        project: { name: string } | null;
      }
    >;
    statusCounts: Map<TaskStatus, number>;
    doneCount: number;
    archivedCompletedCount: number;
    completedOnTimeCount: number;
    lateCount: number;
    overdueCount: number;
    onTimeRateLabel: string;
    workloadRows: ExportWorkloadRow[];
  }): ExportSheet[] {
    const {
      actor,
      generatedAt,
      filters,
      includeArchivedCompleted,
      rows,
      statusCounts,
      doneCount,
      archivedCompletedCount,
      completedOnTimeCount,
      lateCount,
      overdueCount,
      onTimeRateLabel,
      workloadRows,
    } = input;

    // Sheet 1: Tổng quan KPI
    const overviewRows: Array<ExportCell[] | StyledExportRow> = [
      {
        height: 30,
        cells: [
          {
            value: 'BÁO CÁO QUẢN TRỊ & THỐNG KÊ KPI ĐƠN VỊ — HANTASK',
            style: 'title',
          },
          { value: '', style: 'title' },
          { value: '', style: 'title' },
        ],
      },
      {
        height: 22,
        cells: [
          {
            value:
              'Số liệu tổng hợp trực tiếp từ cơ sở dữ liệu theo đúng bộ lọc đang chọn (chỉ tính nhiệm vụ chính thức OFFICIAL đã phát hành).',
            style: 'subtitle',
          },
          { value: '', style: 'subtitle' },
          { value: '', style: 'subtitle' },
        ],
      },
      { height: 8, cells: [] },
      {
        height: 24,
        cells: [
          { value: 'I. THÔNG TIN PHIÊN XUẤT BÁO CÁO', style: 'sectionHeader' },
          { value: '', style: 'sectionHeader' },
          { value: '', style: 'sectionHeader' },
        ],
      },
      {
        height: 21,
        cells: [
          { value: 'Người xuất báo cáo', style: 'metaLabel' },
          { value: actor.displayName, style: 'metaValue' },
          { value: '', style: 'metaValue' },
        ],
      },
      {
        height: 21,
        cells: [
          { value: 'Thời điểm xuất (Việt Nam)', style: 'metaLabel' },
          { value: vietnameseDate(generatedAt), style: 'metaValue' },
          { value: `UTC: ${generatedAt.toISOString()}`, style: 'metaValue' },
        ],
      },
      {
        height: 21,
        cells: [
          { value: 'Phạm vi dữ liệu', style: 'metaLabel' },
          {
            value: includeArchivedCompleted
              ? 'OFFICIAL toàn phòng (bao gồm việc đã lưu trữ hoàn thành)'
              : 'OFFICIAL toàn phòng đang hiển thị (không gồm Kho lưu trữ)',
            style: 'metaValue',
          },
          { value: '', style: 'metaValue' },
        ],
      },
      {
        height: 24,
        cells: [
          { value: 'Bộ lọc áp dụng', style: 'metaLabel' },
          { value: filters, style: 'metaValue' },
          { value: '', style: 'metaValue' },
        ],
      },
      { height: 10, cells: [] },
      {
        height: 24,
        cells: [
          { value: 'II. TỔNG HỢP CHỈ SỐ KPI', style: 'sectionHeader' },
          { value: '', style: 'sectionHeader' },
          { value: '', style: 'sectionHeader' },
        ],
      },
      {
        height: 24,
        cells: [
          { value: 'Chỉ số KPI', style: 'tableHeader' },
          { value: 'Giá trị', style: 'tableHeader' },
          { value: 'Mẫu số / định nghĩa', style: 'tableHeader' },
        ],
      },
      ...[
        {
          label: 'Tổng nhiệm vụ OFFICIAL đã phát hành',
          value: rows.length as string | number,
          note: 'Tổng số dòng công việc sau bộ lọc (loại DRAFT/CANCELLED)',
          valueStyle: 'cellNumber' as const,
        },
        {
          label: 'Chưa thực hiện (TODO)',
          value: statusCounts.get(TaskStatus.TODO) ?? 0,
          note: 'Nhiệm vụ chính thức đang ở trạng thái TODO',
          valueStyle: 'cellZebraNumber' as const,
        },
        {
          label: 'Đang thực hiện (IN_PROGRESS)',
          value: statusCounts.get(TaskStatus.IN_PROGRESS) ?? 0,
          note: 'Nhiệm vụ chính thức đang triển khai',
          valueStyle: 'cellNumber' as const,
        },
        {
          label: 'Chờ phê duyệt (IN_REVIEW)',
          value: statusCounts.get(TaskStatus.IN_REVIEW) ?? 0,
          note: 'Nhiệm vụ đã nộp kết quả, chờ lãnh đạo xem xét',
          valueStyle: 'cellZebraNumber' as const,
        },
        {
          label: 'Đã hoàn thành (DONE)',
          value: doneCount,
          note:
            archivedCompletedCount > 0
              ? `Nhiệm vụ đã duyệt hoàn thành (gồm ${archivedCompletedCount} việc đã lưu trữ)`
              : 'Nhiệm vụ đã được duyệt hoàn thành',
          valueStyle: 'cellNumber' as const,
        },
        {
          label: 'Hoàn thành đúng hạn',
          value: completedOnTimeCount,
          note: 'DONE có thời điểm hoàn thành <= hạn chốt nghiệm thu',
          valueStyle: 'kpiHighlight' as const,
        },
        {
          label: 'Hoàn thành trễ hạn',
          value: lateCount,
          note: 'DONE có thời điểm hoàn thành > hạn chốt nghiệm thu',
          valueStyle:
            lateCount > 0 ? ('cellLate' as const) : ('cellNumber' as const),
        },
        {
          label: 'Tỷ lệ hoàn thành đúng hạn (%)',
          value: onTimeRateLabel,
          note: `Mẫu số: ${doneCount} nhiệm vụ DONE trong cùng tập dữ liệu`,
          valueStyle: 'kpiHighlight' as const,
        },
        {
          label: 'Đang quá hạn chưa hoàn thành',
          value: overdueCount,
          note: 'TODO/IN_PROGRESS/IN_REVIEW có hạn hoàn thành < thời điểm xuất',
          valueStyle:
            overdueCount > 0 ? ('kpiDanger' as const) : ('cellNumber' as const),
        },
      ].map((item, idx): StyledExportRow => {
        const zebra = idx % 2 === 1;
        return {
          height: 22,
          cells: [
            {
              value: item.label,
              style: zebra ? 'cellZebraText' : 'cellText',
            },
            { value: item.value, style: item.valueStyle },
            {
              value: item.note,
              style: zebra ? 'cellZebraTextWrap' : 'cellTextWrap',
            },
          ],
        };
      }),
    ];

    const overviewSheet: ExportSheet = {
      name: 'Tổng quan KPI',
      colWidths: [38, 20, 58],
      merges: ['A1:C1', 'A2:C2', 'A4:C4', 'B5:C5', 'B7:C7', 'B8:C8', 'A10:C10'],
      rows: overviewRows,
    };

    // Sheet 2: Khối lượng nhân sự
    const totalPrimary = workloadRows.reduce((s, r) => s + r.primaryCount, 0);
    const totalTodo = workloadRows.reduce((s, r) => s + r.todoCount, 0);
    const totalInProgress = workloadRows.reduce(
      (s, r) => s + r.inProgressCount,
      0,
    );
    const totalInReview = workloadRows.reduce((s, r) => s + r.inReviewCount, 0);
    const totalDone = workloadRows.reduce((s, r) => s + r.doneCount, 0);
    const totalOnTime = workloadRows.reduce((s, r) => s + r.doneOnTimeCount, 0);
    const totalLate = workloadRows.reduce((s, r) => s + r.lateCount, 0);
    const totalOverdue = workloadRows.reduce((s, r) => s + r.overdueCount, 0);
    const totalCollab = workloadRows.reduce((s, r) => s + r.collabCount, 0);
    const totalOnTimeRate =
      totalDone > 0
        ? `${Math.round((totalOnTime / totalDone) * 100)}%`
        : 'Chưa có';

    const workloadSheetRows: Array<ExportCell[] | StyledExportRow> = [
      {
        height: 28,
        cells: Array.from({ length: 15 }, (_, idx) => ({
          value:
            idx === 0
              ? 'BẢNG PHÂN BỔ KHỐI LƯỢNG CÔNG VIỆC THEO NGƯỜI CHỦ TRÌ'
              : '',
          style: 'title' as const,
        })),
      },
      {
        height: 22,
        cells: Array.from({ length: 15 }, (_, idx) => ({
          value:
            idx === 0
              ? `Mỗi nhiệm vụ chỉ ghi nhận 01 người chủ trì. Cột "Việc phối hợp" thống kê riêng để tránh cộng dồn. Bộ lọc: ${filters}`
              : '',
          style: 'subtitle' as const,
        })),
      },
      {
        height: 28,
        cells: [
          { value: 'STT', style: 'tableHeader' },
          { value: 'Họ và tên', style: 'tableHeader' },
          { value: 'Chức vụ', style: 'tableHeader' },
          { value: 'Email', style: 'tableHeader' },
          { value: 'Trạng thái TK', style: 'tableHeader' },
          { value: 'Tổng chủ trì', style: 'tableHeader' },
          { value: 'Chưa làm', style: 'tableHeader' },
          { value: 'Đang làm', style: 'tableHeader' },
          { value: 'Chờ duyệt', style: 'tableHeader' },
          { value: 'Đã xong', style: 'tableHeader' },
          { value: 'Đúng hạn', style: 'tableHeader' },
          { value: 'Trễ hạn', style: 'tableHeader' },
          { value: 'Tỷ lệ đúng hạn', style: 'tableHeader' },
          { value: 'Quá hạn', style: 'tableHeader' },
          { value: 'Việc phối hợp', style: 'tableHeaderCollab' },
        ],
      },
      ...workloadRows.map((item, idx): StyledExportRow => {
        const zebra = idx % 2 === 1;
        const textStyle = zebra ? 'cellZebraText' : 'cellText';
        const centerStyle = zebra ? 'cellZebraCenter' : 'cellCenter';
        return {
          height: 21,
          cells: [
            { value: idx + 1, style: centerStyle },
            { value: item.displayName, style: textStyle },
            { value: item.jobTitle, style: textStyle },
            { value: item.email, style: textStyle },
            { value: item.accountStatus, style: centerStyle },
            { value: item.primaryCount, style: centerStyle },
            { value: item.todoCount, style: centerStyle },
            { value: item.inProgressCount, style: centerStyle },
            { value: item.inReviewCount, style: centerStyle },
            { value: item.doneCount, style: centerStyle },
            {
              value: item.doneOnTimeCount,
              style: item.doneOnTimeCount > 0 ? 'cellOnTime' : centerStyle,
            },
            {
              value: item.lateCount,
              style: item.lateCount > 0 ? 'cellLate' : centerStyle,
            },
            {
              value: item.onTimeRateLabel,
              style: item.doneCount > 0 ? 'cellOnTime' : centerStyle,
            },
            {
              value: item.overdueCount,
              style: item.overdueCount > 0 ? 'cellOverdue' : centerStyle,
            },
            { value: item.collabCount, style: 'cellCollab' },
          ],
        };
      }),
      {
        height: 24,
        cells: [
          { value: '', style: 'totalLabel' },
          {
            value: `TỔNG CỘNG (${workloadRows.length} nhân sự)`,
            style: 'totalLabel',
          },
          { value: '', style: 'totalLabel' },
          { value: '', style: 'totalLabel' },
          { value: '', style: 'totalLabel' },
          { value: totalPrimary, style: 'totalNumber' },
          { value: totalTodo, style: 'totalNumber' },
          { value: totalInProgress, style: 'totalNumber' },
          { value: totalInReview, style: 'totalNumber' },
          { value: totalDone, style: 'totalNumber' },
          { value: totalOnTime, style: 'totalNumber' },
          { value: totalLate, style: 'totalNumber' },
          { value: totalOnTimeRate, style: 'totalNumber' },
          { value: totalOverdue, style: 'totalNumber' },
          { value: totalCollab, style: 'totalNumber' },
        ],
      },
    ];

    const workloadSheet: ExportSheet = {
      name: 'Khối lượng nhân sự',
      colWidths: [6, 26, 22, 28, 16, 13, 11, 11, 12, 11, 11, 11, 15, 11, 15],
      freezeRow: 3,
      merges: ['A1:O1', 'A2:O2'],
      rows: workloadSheetRows,
    };

    // Sheet 3: Chi tiết công việc
    const detailSheetRows: Array<ExportCell[] | StyledExportRow> = [
      {
        height: 28,
        cells: Array.from({ length: 14 }, (_, idx) => ({
          value:
            idx === 0
              ? `DANH SÁCH CHI TIẾT CÔNG VIỆC (${rows.length} NHIỆM VỤ)`
              : '',
          style: 'title' as const,
        })),
      },
      {
        height: 22,
        cells: Array.from({ length: 14 }, (_, idx) => ({
          value:
            idx === 0
              ? `Thời điểm xuất: ${vietnameseDate(generatedAt)} | Bộ lọc: ${filters}`
              : '',
          style: 'subtitle' as const,
        })),
      },
      {
        height: 28,
        cells: [
          { value: 'STT', style: 'tableHeader' },
          { value: 'Mã công việc', style: 'tableHeader' },
          { value: 'Tên công việc', style: 'tableHeader' },
          { value: 'Trạng thái', style: 'tableHeader' },
          { value: 'Lưu trữ', style: 'tableHeader' },
          { value: 'Ưu tiên', style: 'tableHeader' },
          { value: 'Người chủ trì', style: 'tableHeader' },
          { value: 'Hạn (Việt Nam)', style: 'tableHeader' },
          { value: 'Hạn (UTC)', style: 'tableHeader' },
          { value: 'Hoàn thành (Việt Nam)', style: 'tableHeader' },
          { value: 'Hoàn thành (UTC)', style: 'tableHeader' },
          { value: 'Đánh giá tiến độ', style: 'tableHeader' },
          { value: 'Dự án', style: 'tableHeader' },
          { value: 'Ngày tạo (Việt Nam)', style: 'tableHeader' },
        ],
      },
      ...rows.map((task, idx): StyledExportRow => {
        const zebra = idx % 2 === 1;
        const textStyle = zebra ? 'cellZebraText' : 'cellText';
        const wrapStyle = zebra ? 'cellZebraTextWrap' : 'cellTextWrap';
        const centerStyle = zebra ? 'cellZebraCenter' : 'cellCenter';
        const progressEval = this.evaluateProgress(task, generatedAt);
        const progressStyle =
          progressEval === 'Đúng hạn'
            ? 'cellOnTime'
            : progressEval === 'Trễ hạn'
              ? 'cellLate'
              : progressEval === 'Đang quá hạn'
                ? 'cellOverdue'
                : centerStyle;
        return {
          height: 24,
          cells: [
            { value: idx + 1, style: centerStyle },
            { value: task.code, style: centerStyle },
            { value: task.title, style: wrapStyle },
            {
              value: STATUS_LABELS[task.status] ?? task.status,
              style: centerStyle,
            },
            {
              value: task.archivedAt ? 'Đã lưu trữ' : 'Đang hiển thị',
              style: centerStyle,
            },
            {
              value: PRIORITY_LABELS[task.priority] ?? task.priority,
              style: centerStyle,
            },
            {
              value: task.primaryAssignee?.displayName ?? '—',
              style: textStyle,
            },
            {
              value: task.dueAt ? vietnameseDate(task.dueAt) : '',
              style: centerStyle,
            },
            {
              value: task.dueAt?.toISOString() ?? '',
              style: centerStyle,
            },
            {
              value: task.completedAt ? vietnameseDate(task.completedAt) : '',
              style: centerStyle,
            },
            {
              value: task.completedAt?.toISOString() ?? '',
              style: centerStyle,
            },
            { value: progressEval, style: progressStyle },
            { value: task.project?.name ?? '—', style: textStyle },
            { value: vietnameseDate(task.createdAt), style: centerStyle },
          ],
        };
      }),
    ];

    const detailSheet: ExportSheet = {
      name: 'Chi tiết công việc',
      colWidths: [6, 15, 42, 16, 15, 13, 24, 20, 24, 20, 24, 16, 26, 20],
      freezeRow: 3,
      merges: ['A1:N1', 'A2:N2'],
      rows: detailSheetRows,
    };

    return [overviewSheet, workloadSheet, detailSheet];
  }

  private evaluateProgress(task: Task, referenceTime: Date): string {
    const targetDue = task.completionDueAtSnapshot ?? task.dueAt;
    if (task.status === TaskStatus.DONE) {
      return task.completedAt && targetDue && task.completedAt <= targetDue
        ? 'Đúng hạn'
        : 'Trễ hạn';
    }
    if (
      task.archivedAt === null &&
      ACTIVE_STATUSES.includes(task.status) &&
      task.dueAt !== null
    ) {
      return task.dueAt < referenceTime ? 'Đang quá hạn' : 'Trong hạn';
    }
    return '—';
  }

  private taskWhere(
    actor: AuthenticatedUser,
    query: ReportTasksQueryDto,
  ): Prisma.TaskWhereInput {
    const includeArchived = Boolean(query.includeArchivedCompleted);
    const isLeader =
      actor.role === UserRole.MANAGER || actor.role === UserRole.DEPUTY_MANAGER;
    const filters: Prisma.TaskWhereInput[] = [{ parentTaskId: null }];

    if (isLeader) {
      // Department reporting is deliberately OFFICIAL-only: no personal or draft task can leak.
      filters.push({
        type: TaskType.OFFICIAL,
        status: { notIn: [TaskStatus.DRAFT, TaskStatus.CANCELLED] },
      });
      filters.push(
        includeArchived
          ? { OR: [{ archivedAt: null }, ARCHIVED_COMPLETED_OFFICIAL] }
          : { archivedAt: null },
      );
    } else {
      if (includeArchived) {
        filters.push({
          OR: [
            {
              AND: [this.access.readableTaskWhere(actor), { archivedAt: null }],
            },
            {
              AND: [
                ARCHIVED_COMPLETED_OFFICIAL,
                {
                  OR: [
                    { primaryAssigneeId: actor.id },
                    {
                      participants: {
                        some: {
                          userId: actor.id,
                          role: ParticipantRole.COLLABORATOR,
                          invitationStatus: InvitationStatus.ACCEPTED,
                        },
                      },
                    },
                  ],
                },
              ],
            },
          ],
        });
      } else {
        filters.push(this.access.readableTaskWhere(actor), {
          archivedAt: null,
        });
      }
      if (
        !query.status ||
        query.status === 'ALL' ||
        query.status === TaskStatus.DRAFT ||
        query.status === TaskStatus.CANCELLED
      ) {
        filters.push({
          status: { notIn: [TaskStatus.DRAFT, TaskStatus.CANCELLED] },
        });
      }
    }

    if (query.fromDate || query.toDate) {
      filters.push({
        createdAt: {
          ...(query.fromDate ? { gte: new Date(query.fromDate) } : {}),
          ...(query.toDate ? { lte: new Date(query.toDate) } : {}),
        },
      });
    }
    if (query.type && query.type !== 'ALL') filters.push({ type: query.type });
    if (query.status && query.status !== 'ALL') {
      filters.push({ status: query.status });
    }
    if (query.priority && query.priority !== 'ALL') {
      filters.push({ priority: query.priority });
    }
    if (query.projectId) filters.push({ projectId: query.projectId });
    if (query.primaryAssigneeId) {
      filters.push({ primaryAssigneeId: query.primaryAssigneeId });
    }
    if (query.search) {
      filters.push({
        OR: [
          { code: { contains: query.search, mode: 'insensitive' } },
          { title: { contains: query.search, mode: 'insensitive' } },
          { description: { contains: query.search, mode: 'insensitive' } },
        ],
      });
    }
    if (query.dueFrom || query.dueTo) {
      filters.push({
        dueAt: {
          ...(query.dueFrom ? { gte: new Date(query.dueFrom) } : {}),
          ...(query.dueTo ? { lte: new Date(query.dueTo) } : {}),
        },
      });
    }
    if (query.isOverdue) {
      filters.push({
        archivedAt: null,
        dueAt: { lt: this.clock.now() },
        status: {
          in: [TaskStatus.TODO, TaskStatus.IN_PROGRESS, TaskStatus.IN_REVIEW],
        },
      });
    }
    if (query.scope === 'OWNED') {
      filters.push({
        OR: [{ createdById: actor.id }, { primaryAssigneeId: actor.id }],
      });
    } else if (query.scope === 'COLLABORATING') {
      filters.push({
        participants: {
          some: {
            userId: actor.id,
            role: ParticipantRole.COLLABORATOR,
            invitationStatus: InvitationStatus.ACCEPTED,
          },
        },
        OR: [
          { primaryAssigneeId: null },
          { primaryAssigneeId: { not: actor.id } },
        ],
      });
    } else if (query.scope === 'WATCHING') {
      filters.push({
        participants: {
          some: {
            userId: actor.id,
            role: ParticipantRole.WATCHER,
            invitationStatus: InvitationStatus.ACCEPTED,
          },
        },
      });
    }
    return { AND: filters };
  }

  private orderBy(
    query: ReportTasksQueryDto,
  ): Prisma.TaskOrderByWithRelationInput[] {
    const direction: Prisma.SortOrder =
      query.sortDirection === 'ASC' ? 'asc' : 'desc';
    switch (query.sortBy) {
      case 'DUE_AT':
        return [{ dueAt: { sort: direction, nulls: 'last' } }, { id: 'asc' }];
      case 'PRIORITY':
        return [{ priority: direction }, { id: 'asc' }];
      case 'CREATED_AT':
        return [{ createdAt: direction }, { id: 'asc' }];
      default:
        return [{ updatedAt: direction }, { id: 'asc' }];
    }
  }

  private validateQuery(query: ReportTasksQueryDto): void {
    if (
      query.fromDate &&
      query.toDate &&
      new Date(query.fromDate).getTime() > new Date(query.toDate).getTime()
    ) {
      throw invalid('fromDate must be earlier than or equal to toDate');
    }
    if (
      query.dueFrom &&
      query.dueTo &&
      new Date(query.dueFrom).getTime() > new Date(query.dueTo).getTime()
    ) {
      throw invalid('dueFrom must be earlier than or equal to dueTo');
    }
  }

  private filterSummary(
    query: ReportTasksQueryDto,
    resolved: {
      projectName?: string | null;
      assigneeName?: string | null;
    } = {},
  ): string {
    const labels: string[] = [];
    if (query.fromDate) labels.push(`tạo từ ${query.fromDate}`);
    if (query.toDate) labels.push(`tạo đến ${query.toDate}`);
    if (query.projectId) {
      labels.push(`dự án ${resolved.projectName ?? query.projectId}`);
    }
    if (query.primaryAssigneeId) {
      labels.push(
        `chủ trì ${resolved.assigneeName ?? query.primaryAssigneeId}`,
      );
    }
    if (query.status && query.status !== 'ALL') {
      labels.push(`trạng thái ${STATUS_LABELS[query.status] ?? query.status}`);
    }
    if (query.priority && query.priority !== 'ALL') {
      labels.push(
        `ưu tiên ${PRIORITY_LABELS[query.priority] ?? query.priority}`,
      );
    }
    if (query.dueFrom) labels.push(`hạn từ ${query.dueFrom}`);
    if (query.dueTo) labels.push(`hạn đến ${query.dueTo}`);
    if (query.includeArchivedCompleted) {
      labels.push('gồm việc đã lưu trữ hoàn thành');
    }
    if (query.search) labels.push(`tìm kiếm ${query.search}`);
    return labels.length ? labels.join('; ') : 'Không lọc';
  }
}
