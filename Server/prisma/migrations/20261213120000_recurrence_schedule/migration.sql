ALTER TABLE "recurrence_rules" ADD COLUMN "anchor_day" INTEGER;
ALTER TABLE "recurrence_rules" ADD COLUMN "deleted_at" TIMESTAMPTZ(3);
UPDATE "recurrence_rules" SET "anchor_day" = EXTRACT(DAY FROM "next_run_at" AT TIME ZONE 'Asia/Ho_Chi_Minh')::INTEGER;
