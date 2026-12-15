-- AlterEnum
ALTER TYPE "outbox_kind" ADD VALUE 'quote_pdf';

-- AlterTable
ALTER TABLE "quote_snapshots" ADD COLUMN     "pdf_key" TEXT,
ADD COLUMN     "pdf_ready_at" TIMESTAMPTZ;
