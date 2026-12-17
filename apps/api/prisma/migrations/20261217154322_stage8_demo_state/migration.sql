-- CreateTable
CREATE TABLE "demo_states" (
    "tenant_id" UUID NOT NULL,
    "reset_at" TIMESTAMPTZ NOT NULL,
    "pending_version_id" UUID NOT NULL,
    "progress_version_id" UUID NOT NULL,

    CONSTRAINT "demo_states_pkey" PRIMARY KEY ("tenant_id")
);

-- AddForeignKey
ALTER TABLE "demo_states" ADD CONSTRAINT "demo_states_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE RESTRICT;
