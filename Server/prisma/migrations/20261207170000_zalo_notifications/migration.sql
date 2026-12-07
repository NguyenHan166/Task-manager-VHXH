-- CreateEnum
CREATE TYPE "ZaloJobStatus" AS ENUM ('PENDING', 'PROCESSING', 'SENT', 'FAILED', 'SKIPPED', 'CANCELLED');

-- CreateTable
CREATE TABLE "zalo_links" (
    "user_id" UUID NOT NULL,
    "bot_id" VARCHAR(32),
    "chat_id" VARCHAR(128),
    "linked_at" TIMESTAMPTZ(3),
    "last_sent_at" TIMESTAMPTZ(3),
    "last_error" VARCHAR(64),
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "preferences" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "zalo_links_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "zalo_link_codes" (
    "user_id" UUID NOT NULL,
    "code_hash" CHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "zalo_link_codes_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "zalo_inbound" (
    "event_id" VARCHAR(128) NOT NULL,
    "chat_key" CHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "zalo_inbound_pkey" PRIMARY KEY ("event_id")
);

-- CreateTable
CREATE TABLE "zalo_jobs" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "key" VARCHAR(220) NOT NULL,
    "kind" VARCHAR(64) NOT NULL,
    "task_id" UUID,
    "text" VARCHAR(2000),
    "status" "ZaloJobStatus" NOT NULL DEFAULT 'PENDING',
    "priority" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(3),
    "sent_at" TIMESTAMPTZ(3),
    "failed_at" TIMESTAMPTZ(3),
    "provider_id" VARCHAR(128),
    "error_code" VARCHAR(64),

    CONSTRAINT "zalo_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "zalo_attempts" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "zalo_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "zalo_config" (
    "id" INTEGER NOT NULL,
    "settings" JSONB NOT NULL DEFAULT '{}',
    "templates" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "zalo_config_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "zalo_links_bot_id_chat_id_key" ON "zalo_links"("bot_id", "chat_id");

-- CreateIndex
CREATE UNIQUE INDEX "zalo_link_codes_code_hash_key" ON "zalo_link_codes"("code_hash");

-- CreateIndex
CREATE INDEX "zalo_inbound_chat_key_created_at_idx" ON "zalo_inbound"("chat_key", "created_at");

-- CreateIndex
CREATE INDEX "zalo_inbound_created_at_idx" ON "zalo_inbound"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "zalo_jobs_key_key" ON "zalo_jobs"("key");

-- CreateIndex
CREATE INDEX "zalo_jobs_status_next_attempt_at_priority_idx" ON "zalo_jobs"("status", "next_attempt_at", "priority");

-- CreateIndex
CREATE INDEX "zalo_jobs_user_id_created_at_idx" ON "zalo_jobs"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "zalo_jobs_created_at_idx" ON "zalo_jobs"("created_at");

-- CreateIndex
CREATE INDEX "zalo_attempts_created_at_idx" ON "zalo_attempts"("created_at");

-- CreateIndex
CREATE INDEX "zalo_attempts_user_id_created_at_idx" ON "zalo_attempts"("user_id", "created_at");

-- AddForeignKey
ALTER TABLE "zalo_links" ADD CONSTRAINT "zalo_links_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "zalo_link_codes" ADD CONSTRAINT "zalo_link_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "zalo_jobs" ADD CONSTRAINT "zalo_jobs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "task_events_zalo_created_kind_idx" ON "task_events"("created_at", "kind");
