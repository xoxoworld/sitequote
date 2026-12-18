-- AlterEnum
ALTER TYPE "notification_kind" ADD VALUE 'request_received';

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "request_id" UUID,
ALTER COLUMN "version_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "quote_requests" ADD COLUMN     "external_key" TEXT;

-- CreateTable
CREATE TABLE "integration_keys" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMPTZ,
    "revoked_at" TIMESTAMPTZ,

    CONSTRAINT "integration_keys_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "integration_keys_hash_key" ON "integration_keys"("hash");

-- CreateIndex
CREATE INDEX "integration_keys_tenant_id_created_at_idx" ON "integration_keys"("tenant_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "integration_keys_tenant_id_id_key" ON "integration_keys"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "quote_requests_tenant_id_external_key_key" ON "quote_requests"("tenant_id", "external_key");

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_tenant_id_request_id_fkey" FOREIGN KEY ("tenant_id", "request_id") REFERENCES "quote_requests"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "integration_keys" ADD CONSTRAINT "integration_keys_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "integration_keys" ADD CONSTRAINT "integration_keys_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- A notification is about a quote version or about a request, never both and never neither.
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_one_subject"
  CHECK (("version_id" IS NULL) <> ("request_id" IS NULL));
