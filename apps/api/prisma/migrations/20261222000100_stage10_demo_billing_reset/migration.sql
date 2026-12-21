-- AlterTable
ALTER TABLE "demo_states" ADD COLUMN "billing_reset_pending" JSONB NOT NULL DEFAULT '[]';
