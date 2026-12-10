# AGENTS.md

Guidance for AI agents working in this repository (**Task Manager / Office Workspace** — internal Vietnamese task & operations management system).

## 1. Repository Layout

- `Frontend/` — React 18 + TypeScript + Vite 6 + Tailwind CSS SPA (Vietnamese UI, port `5173`). Uses **pnpm** (`pnpm-lock.yaml`).
- `Server/` — NestJS 11 + Prisma 6 + PostgreSQL 16 + Socket.IO backend (API prefix `/api`, default port `3000`). Uses **npm** (`package-lock.json`, Node `>=22.12`, CI uses Node 24).
- `docs/` — Product overview, frontend-backend handoff (`docs/FRONTEND_BACKEND_HANDOFF.md`), phased backend contracts/runbooks (`docs/backend-plan/`), and notification integration guides (`docs/ZALO_BOT_INTEGRATION.md`, `docs/EMAIL_NOTIFICATIONS.md`).
- `.github/workflows/backend.yml` — Backend CI pipeline (Postgres 16 service, lint/format/typecheck/build, migrations, idempotent seed/KPI check, and runtime verification scripts).

> **Scope note:** Internal chat was removed from active Frontend/API. Legacy `CHAT_MESSAGE` / `MESSAGE_NEW` enum values and tables remain in PostgreSQL only for historical data compatibility — do not build new features on them.

## 2. Package Managers & Everyday Commands

Do not mix package managers: use **`pnpm`** inside `Frontend/` and **`npm`** inside `Server/`.

### Frontend (`Frontend/`)
```powershell
pnpm install
pnpm dev                # Vite dev server on http://localhost:5173
pnpm build              # tsc && vite build
pnpm run phase08:check  # Phase 08 integration contract check
```
Environment (`Frontend/.env.example`): `VITE_DATA_MODE=api` (`mock` uses `MockRepository`), `VITE_API_BASE_URL=http://localhost:3000/api`.

### Backend (`Server/`)
```powershell
# Initial local setup (requires Docker Desktop + postgres:16)
npm ci
npm run db:init         # Generates ignored local Server/.env (keeps existing .env)
npm run db:up           # Starts local Postgres 16 on 127.0.0.1:5433
npm run db:migrate      # prisma migrate deploy
npm run db:generate     # prisma generate
npm run db:seed         # Idempotent fixed-clock fixture (u01-u06, t01-t17)
npm run db:check        # Verifies row counts & Phase 00/09 KPI baseline
npm run system-admin:bootstrap
npm run dev             # NestJS watch mode; readiness: /api/health/ready

# Quality gates (must pass before finishing backend changes)
npm run format:check
npm run lint
npm run typecheck
npm run build
```

### Backend Runtime Verification Scripts (`Server/`)
Run against disposable local databases (see `Server/README.md` and `.github/workflows/backend.yml`):
- `npm run auth:check` — Auth/session/RBAC security matrix
- `npm run tasks:check` — Task core & ACL matrix
- `npm run workflow:check` — OFFICIAL workflow state machine & concurrency
- `npm run files:check` (or `-- --r2`) — File upload/verify/download/cleanup matrix
- `npm run notifications:check` — Notifications, outbox, Socket.IO & restart recovery
- `npm run phase07:check` — Dashboard KPI, reports/exports, settings, audit & permissions
- `npm run zalo:check` — Zalo notification integration checks

## 3. Backend Architecture & Invariants (`Server/`)

- **Bootstrap & HTTP contract (`src/main.ts`, `src/common/http/`)**:
  - Global route prefix is `/api`; `helmet()`, CORS (`FRONTEND_ORIGINS`, credentials enabled), and `requestIdMiddleware` are enabled globally.
  - Global `ValidationPipe` uses `whitelist: true`, `forbidNonWhitelisted: true`, `transform: true`.
  - Success payloads are wrapped by `ApiEnvelopeInterceptor` as `{ data: <value> }`.
  - Errors are normalized by `ApiExceptionFilter` as `{ error: { code, message, fieldErrors? } }`; 5xx errors are logged to stderr (redacting credentials) and persisted via `SystemErrorLogService`.
- **Auth, RBAC & ACL (`src/common/auth/`, `src/app.module.ts`)**:
  - Global guards: `JwtAuthGuard`, `RolesGuard`, `ThrottlerGuard` (`default`, `read`, `login` throttlers).
  - Roles: `MANAGER`, `SYSTEM_ADMIN`, `DEPUTY_MANAGER`, `STAFF`.
  - `SYSTEM_ADMIN` is dedicated to system settings, Zalo/email ops, members, operations, and 5xx error logs; keep it out of task assignment and leadership workflows.
  - All task, comment, event, submission, and file queries **must** apply `TaskAccessPolicy` (`readableTaskWhere` / `canRead`) in database queries before filtering, counting, or returning records.
- **Task Workflow & Data Integrity (`src/modules/tasks/`, `src/database/`)**:
  - `OFFICIAL` tasks follow a strict state machine (`DRAFT` -> `TODO` -> `IN_PROGRESS` -> `IN_REVIEW` -> `DONE` / `CANCELLED`) with optimistic locking (`version` mismatch returns `409`).
  - State transitions, task events, notifications, and realtime outbox rows are committed in the same database transaction.
  - Published deadline/assignee changes must go through `/adjust`, never generic `PATCH`.
  - Dashboard KPIs and department reports aggregate **published `OFFICIAL` tasks only** on the database side (`TEAM` and `PERSONAL` tasks never enter official KPI totals).
- **Files (`src/modules/files/`)**:
  - Private Cloudflare R2 storage via presigned PUT/GET URLs. A file transitions to `READY` only after R2 confirms the object and the server verifies its bytes/MIME. Do not seed fake `READY` files.
- **Notifications (`src/modules/notifications/`, `src/modules/reminders/`)**:
  - Realtime Socket.IO, Zalo Bot (`zalo/`), and Gmail API (`email/`) fan out from PostgreSQL outbox/queues (`FOR UPDATE SKIP LOCKED`) with deduplication keys.
  - Workers re-verify user status, opt-in preferences, and task ACL before delivery. External delivery failures must never block core task mutations.
- **Time & Clock (`src/common/time/`)**:
  - Store and transmit UTC ISO-8601 timestamps; business timezone is `Asia/Ho_Chi_Minh`.
  - `SYSTEM_CLOCK_OVERRIDE` is rejected outside `APP_ENV=local`.
- **Code Style (`Server/`)**:
  - ESLint enforces `@typescript-eslint/no-explicit-any: error` and `@typescript-eslint/no-unused-vars` (prefix unused args with `_`).
  - Prettier: `singleQuote: true`, `trailingComma: "all"`.

## 4. Frontend Architecture & Conventions (`Frontend/`)

- **Layered structure**:
  - `src/components/ui/` & `src/components/layout/` — Reusable UI kit & `AppShell`.
  - `src/features/*` — Feature pages (`auth`, `dashboard`, `tasks`, `projects`, `calendar`, `recurrence`, `files`, `notifications`, `reports`, `members`, `profile`, `settings`, `utilities`).
  - `src/features/tasks/task-service.ts` & `task-selectors.ts` — Domain rules & pure selectors.
  - `src/shared/` — `data-contract.ts` (canonical types), `api-client.ts` (envelope unwrapping, bearer token + refresh cookie flow), `http-repository.ts`, `repository.ts` (`workspaceRepository` switches between `HttpRepository` and `MockRepository` via `VITE_DATA_MODE`), `realtime.ts`, `datetime.ts`.
- **Rules**:
  - Feature pages and hooks must use `workspaceRepository` / `taskService` — never import `src/mocks/mock-seed.ts` directly.
  - Keep `src/shared/data-contract.ts` synchronized with backend DTOs/enums when changing API contracts.
  - Render all timestamps in `Asia/Ho_Chi_Minh` using helpers in `src/shared/datetime.ts`.
  - Preserve Vietnamese UI copy and design tokens from `src/styles/tokens.css` (brand teal `#0F766E`, `Be Vietnam` font, status badge variables).
  - TypeScript strict mode with `noUnusedLocals` and `noUnusedParameters`; path alias `@/*` resolves to `src/*`.
  - Client-side utility mini-apps (`/utilities/*`: PDF, Data tools, QR, Bank QR) are lazy-loaded in `src/app/main.tsx`.

## 5. Database, Migrations & Safety

- Schema and ordered SQL migrations live in `Server/prisma/schema.prisma` and `Server/prisma/migrations/`.
- Always use `prisma migrate deploy` for applying migrations (never `prisma db push` in production). Verify new migrations on both an empty DB and an existing schema copy.
- Never commit `.env` files, database URLs, JWT signing keys, R2 keys, Zalo Bot tokens/webhook secrets, Gmail OAuth credentials, or `BACKUP_ENCRYPTION_KEY`.
- `npm run db:seed` refuses `APP_ENV=production`; `npm run db:clean` requires `--confirm` and refuses non-local databases.

## 6. Key Reference Docs

- Backend setup & scripts: `Server/README.md`
- Database schema overview: `Server/SCHEMA.md`
- Frontend-backend handoff & architecture: `docs/FRONTEND_BACKEND_HANDOFF.md`
- Implementation phase tracker & contracts: `docs/backend-plan/TASK_TRACKER.md`, `docs/backend-plan/phase-00/`
- External notification channels: `docs/ZALO_BOT_INTEGRATION.md`, `docs/EMAIL_NOTIFICATIONS.md`
