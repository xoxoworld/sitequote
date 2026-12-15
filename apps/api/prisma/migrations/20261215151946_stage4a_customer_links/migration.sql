-- CreateEnum
CREATE TYPE "outbox_kind" AS ENUM ('quote_link_email', 'expiry_reminder');

-- AlterTable
ALTER TABLE "quote_transitions" ADD COLUMN     "client_ip" TEXT,
ADD COLUMN     "user_agent" TEXT;

-- CreateTable
CREATE TABLE "customer_links" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ,

    CONSTRAINT "customer_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_messages" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "kind" "outbox_kind" NOT NULL,
    "version_id" UUID NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dispatched_at" TIMESTAMPTZ,
    "processed_at" TIMESTAMPTZ,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,

    CONSTRAINT "outbox_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quote_snapshots" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "data" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quote_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "customer_links_token_hash_key" ON "customer_links"("token_hash");

-- CreateIndex
CREATE INDEX "customer_links_tenant_id_version_id_idx" ON "customer_links"("tenant_id", "version_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_links_tenant_id_id_key" ON "customer_links"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "outbox_messages_dispatched_at_created_at_idx" ON "outbox_messages"("dispatched_at", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_messages_tenant_id_id_key" ON "outbox_messages"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_messages_version_id_kind_dedupe_key_key" ON "outbox_messages"("version_id", "kind", "dedupe_key");

-- CreateIndex
CREATE UNIQUE INDEX "quote_snapshots_tenant_id_id_key" ON "quote_snapshots"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "quote_snapshots_tenant_id_version_id_key" ON "quote_snapshots"("tenant_id", "version_id");

-- AddForeignKey
ALTER TABLE "customer_links" ADD CONSTRAINT "customer_links_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "customer_links" ADD CONSTRAINT "customer_links_tenant_id_version_id_fkey" FOREIGN KEY ("tenant_id", "version_id") REFERENCES "quote_versions"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "customer_links" ADD CONSTRAINT "customer_links_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "outbox_messages" ADD CONSTRAINT "outbox_messages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "outbox_messages" ADD CONSTRAINT "outbox_messages_tenant_id_version_id_fkey" FOREIGN KEY ("tenant_id", "version_id") REFERENCES "quote_versions"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "quote_snapshots" ADD CONSTRAINT "quote_snapshots_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "quote_snapshots" ADD CONSTRAINT "quote_snapshots_tenant_id_version_id_fkey" FOREIGN KEY ("tenant_id", "version_id") REFERENCES "quote_versions"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- At most one active link per version. Prisma's schema language cannot express a partial index.
CREATE UNIQUE INDEX "customer_links_one_active" ON "customer_links" ("tenant_id", "version_id")
  WHERE "revoked_at" IS NULL;
