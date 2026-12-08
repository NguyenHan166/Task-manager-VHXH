-- Turn off email for every existing user and discard the former type filters.
UPDATE "email_preferences" SET "enabled" = false;
ALTER TABLE "email_preferences" DROP COLUMN "types";

-- Cancel queued mail during the opt-in reset so no old message leaks through.
UPDATE "email_jobs"
SET "status" = 'CANCELLED', "error_code" = 'DISABLED_BY_ADMIN'
WHERE "status" IN ('PENDING', 'PROCESSING');

-- Support the same task-event fan-out as Zalo jobs, including events without a bell notification.
ALTER TABLE "email_jobs" ADD COLUMN "task_id" UUID;
ALTER TABLE "email_jobs" ADD COLUMN "event_id" UUID;
CREATE INDEX "email_jobs_event_id_idx" ON "email_jobs"("event_id");
