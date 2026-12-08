ALTER TYPE "UserRole" ADD VALUE 'SYSTEM_ADMIN';

CREATE TABLE "system_error_logs" (
    "id" UUID NOT NULL,
    "request_id" VARCHAR(128) NOT NULL,
    "actor_id" UUID,
    "status" SMALLINT NOT NULL,
    "method" VARCHAR(12) NOT NULL,
    "path" VARCHAR(512) NOT NULL,
    "error_type" VARCHAR(120) NOT NULL,
    "error_code" VARCHAR(100),
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "system_error_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "system_error_logs_occurred_at_id_idx"
    ON "system_error_logs"("occurred_at", "id");
CREATE INDEX "system_error_logs_status_occurred_at_idx"
    ON "system_error_logs"("status", "occurred_at");
CREATE INDEX "system_error_logs_request_id_idx"
    ON "system_error_logs"("request_id");
