-- CreateEnum
CREATE TYPE "step_status" AS ENUM ('pending', 'in_progress', 'done');

-- CreateEnum
CREATE TYPE "photo_state" AS ENUM ('processing', 'ready', 'failed');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "outbox_kind" ADD VALUE 'step_photo';
ALTER TYPE "outbox_kind" ADD VALUE 'step_photo_delete';
ALTER TYPE "outbox_kind" ADD VALUE 'progress_complete_email';

-- AlterTable
ALTER TABLE "quote_versions" ADD COLUMN     "progress_closed_at" TIMESTAMPTZ,
ADD COLUMN     "progress_completed_at" TIMESTAMPTZ,
ADD COLUMN     "progress_first_completed_at" TIMESTAMPTZ;

-- CreateTable
CREATE TABLE "progress_steps" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "start_date" DATE,
    "end_date" DATE,
    "status" "step_status" NOT NULL DEFAULT 'pending',
    "percent" INTEGER NOT NULL DEFAULT 0,
    "memo" TEXT,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "progress_steps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "step_photos" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "step_id" UUID NOT NULL,
    "state" "photo_state" NOT NULL DEFAULT 'processing',
    "content_type" TEXT NOT NULL,
    "original_key" TEXT NOT NULL,
    "view_key" TEXT,
    "thumb_key" TEXT,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "step_photos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "progress_steps_tenant_id_version_id_position_idx" ON "progress_steps"("tenant_id", "version_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "progress_steps_tenant_id_id_key" ON "progress_steps"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "step_photos_tenant_id_step_id_created_at_idx" ON "step_photos"("tenant_id", "step_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "step_photos_tenant_id_id_key" ON "step_photos"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "progress_steps" ADD CONSTRAINT "progress_steps_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "progress_steps" ADD CONSTRAINT "progress_steps_tenant_id_version_id_fkey" FOREIGN KEY ("tenant_id", "version_id") REFERENCES "quote_versions"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "progress_steps" ADD CONSTRAINT "progress_steps_tenant_id_updated_by_id_fkey" FOREIGN KEY ("tenant_id", "updated_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "step_photos" ADD CONSTRAINT "step_photos_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "step_photos" ADD CONSTRAINT "step_photos_tenant_id_step_id_fkey" FOREIGN KEY ("tenant_id", "step_id") REFERENCES "progress_steps"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "step_photos" ADD CONSTRAINT "step_photos_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
