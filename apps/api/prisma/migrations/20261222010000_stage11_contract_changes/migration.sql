-- CreateEnum
CREATE TYPE "change_status" AS ENUM ('draft', 'in_review', 'ready_to_send', 'sent', 'accepted', 'declined', 'withdrawn');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "notification_kind" ADD VALUE 'change_submitted';
ALTER TYPE "notification_kind" ADD VALUE 'change_approved';
ALTER TYPE "notification_kind" ADD VALUE 'change_rejected';
ALTER TYPE "notification_kind" ADD VALUE 'change_accepted';
ALTER TYPE "notification_kind" ADD VALUE 'change_declined';

-- AlterEnum
ALTER TYPE "outbox_kind" ADD VALUE 'contract_change_email';

-- AlterTable
ALTER TABLE "quote_versions" ADD COLUMN     "claim_started_at" TIMESTAMPTZ,
ADD COLUMN     "contract_revision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "contract_supply" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "contract_total" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "contract_vat" BIGINT NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "progress_steps" ADD COLUMN     "amount_changed_at" TIMESTAMPTZ;

-- CreateTable
CREATE TABLE "contract_changes" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "change_no" INTEGER NOT NULL,
    "status" "change_status" NOT NULL DEFAULT 'draft',
    "title" TEXT NOT NULL,
    "author_id" UUID NOT NULL,
    "base_revision" INTEGER NOT NULL,
    "supply_delta" BIGINT NOT NULL DEFAULT 0,
    "vat_delta" BIGINT NOT NULL DEFAULT 0,
    "total_delta" BIGINT NOT NULL DEFAULT 0,
    "decline_reason" TEXT,
    "decided_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "contract_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contract_change_lines" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "change_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "amount" BIGINT NOT NULL,

    CONSTRAINT "contract_change_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contract_change_events" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "change_id" UUID NOT NULL,
    "actor_id" UUID,
    "action" TEXT NOT NULL,
    "from_status" "change_status" NOT NULL,
    "to_status" "change_status" NOT NULL,
    "reason" TEXT,
    "client_ip" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contract_change_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "contract_changes_tenant_id_id_key" ON "contract_changes"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "contract_changes_version_id_change_no_key" ON "contract_changes"("version_id", "change_no");

-- CreateIndex
CREATE UNIQUE INDEX "contract_change_lines_change_id_name_key" ON "contract_change_lines"("change_id", "name");

-- CreateIndex
CREATE INDEX "contract_change_events_change_id_created_at_idx" ON "contract_change_events"("change_id", "created_at");

-- AddForeignKey
ALTER TABLE "contract_changes" ADD CONSTRAINT "contract_changes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contract_changes" ADD CONSTRAINT "contract_changes_tenant_id_version_id_fkey" FOREIGN KEY ("tenant_id", "version_id") REFERENCES "quote_versions"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contract_changes" ADD CONSTRAINT "contract_changes_tenant_id_author_id_fkey" FOREIGN KEY ("tenant_id", "author_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contract_change_lines" ADD CONSTRAINT "contract_change_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contract_change_lines" ADD CONSTRAINT "contract_change_lines_tenant_id_change_id_fkey" FOREIGN KEY ("tenant_id", "change_id") REFERENCES "contract_changes"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contract_change_events" ADD CONSTRAINT "contract_change_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contract_change_events" ADD CONSTRAINT "contract_change_events_tenant_id_change_id_fkey" FOREIGN KEY ("tenant_id", "change_id") REFERENCES "contract_changes"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contract_change_events" ADD CONSTRAINT "contract_change_events_tenant_id_actor_id_fkey" FOREIGN KEY ("tenant_id", "actor_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Hand-added: versions made before this stage start with their quote amounts as the contract.
UPDATE "quote_versions" SET "contract_supply" = "subtotal", "contract_vat" = "vat", "contract_total" = "total";
ALTER TABLE "quote_versions" ADD CONSTRAINT "quote_versions_contract_check"
  CHECK ("contract_supply" >= 0 AND "contract_vat" >= 0 AND "contract_supply" + "contract_vat" = "contract_total" AND "contract_revision" >= 0);
-- One change in progress per version; finished ones (accepted, declined, withdrawn) pile up.
CREATE UNIQUE INDEX "contract_changes_one_open" ON "contract_changes"("version_id")
  WHERE "status" IN ('draft', 'in_review', 'ready_to_send', 'sent');
ALTER TABLE "contract_changes" ADD CONSTRAINT "contract_changes_totals_check"
  CHECK ("supply_delta" + "vat_delta" = "total_delta" AND "change_no" >= 1 AND "base_revision" >= 0);
ALTER TABLE "contract_change_lines" ADD CONSTRAINT "contract_change_lines_amount_check" CHECK ("amount" <> 0);
