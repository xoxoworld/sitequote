-- CreateEnum
CREATE TYPE "payment_status" AS ENUM ('ready', 'confirming', 'done', 'aborted', 'expired', 'partial_refunded', 'refunded');

-- CreateEnum
CREATE TYPE "refund_status" AS ENUM ('requested', 'done', 'failed');

-- CreateEnum
CREATE TYPE "refund_source" AS ENUM ('staff', 'external');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "notification_kind" ADD VALUE 'payment_completed';
ALTER TYPE "notification_kind" ADD VALUE 'payment_refunded';

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "order_id" TEXT NOT NULL,
    "order_name" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "status" "payment_status" NOT NULL DEFAULT 'ready',
    "payment_key" TEXT,
    "method" TEXT,
    "approved_at" TIMESTAMPTZ,
    "refunded_amount" BIGINT NOT NULL DEFAULT 0,
    "receipt_url" TEXT,
    "last_error" TEXT,
    "confirming_since" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_refunds" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "source" "refund_source" NOT NULL,
    "idempotency_key" TEXT,
    "amount" BIGINT NOT NULL,
    "reason" TEXT NOT NULL,
    "actor_id" UUID,
    "status" "refund_status" NOT NULL,
    "toss_transaction_key" TEXT,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "payment_refunds_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payments_order_id_key" ON "payments"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_payment_key_key" ON "payments"("payment_key");

-- CreateIndex
CREATE INDEX "payments_status_updated_at_idx" ON "payments"("status", "updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "payments_tenant_id_id_key" ON "payments"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_refunds_idempotency_key_key" ON "payment_refunds"("idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "payment_refunds_toss_transaction_key_key" ON "payment_refunds"("toss_transaction_key");

-- CreateIndex
CREATE UNIQUE INDEX "payment_refunds_tenant_id_id_key" ON "payment_refunds"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_version_id_fkey" FOREIGN KEY ("tenant_id", "version_id") REFERENCES "quote_versions"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_tenant_id_payment_id_fkey" FOREIGN KEY ("tenant_id", "payment_id") REFERENCES "payments"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_tenant_id_actor_id_fkey" FOREIGN KEY ("tenant_id", "actor_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-added: one paid and one open payment per version, one open refund per payment.
CREATE UNIQUE INDEX "payments_one_paid" ON "payments"("version_id") WHERE "status" IN ('done', 'partial_refunded', 'refunded');
CREATE UNIQUE INDEX "payments_one_open" ON "payments"("version_id") WHERE "status" IN ('ready', 'confirming');
CREATE UNIQUE INDEX "payment_refunds_one_open" ON "payment_refunds"("payment_id") WHERE "status" = 'requested';

ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_amount_positive" CHECK ("amount" > 0);
-- A staff refund has a key and an actor; an external one has neither.
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_source_shape"
  CHECK (("source" = 'staff' AND "idempotency_key" IS NOT NULL AND "actor_id" IS NOT NULL)
      OR ("source" = 'external' AND "idempotency_key" IS NULL AND "actor_id" IS NULL));
