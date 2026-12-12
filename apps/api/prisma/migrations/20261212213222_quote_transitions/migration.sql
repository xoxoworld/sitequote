-- CreateTable
CREATE TABLE "quote_transitions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "actor_id" UUID,
    "action" TEXT NOT NULL,
    "from_status" "quote_status" NOT NULL,
    "to_status" "quote_status" NOT NULL,
    "reason" TEXT,
    "self_approved" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quote_transitions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "quote_transitions_tenant_id_version_id_created_at_idx" ON "quote_transitions"("tenant_id", "version_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "quote_transitions_tenant_id_id_key" ON "quote_transitions"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "quote_transitions" ADD CONSTRAINT "quote_transitions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "quote_transitions" ADD CONSTRAINT "quote_transitions_tenant_id_version_id_fkey" FOREIGN KEY ("tenant_id", "version_id") REFERENCES "quote_versions"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "quote_transitions" ADD CONSTRAINT "quote_transitions_tenant_id_actor_id_fkey" FOREIGN KEY ("tenant_id", "actor_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
