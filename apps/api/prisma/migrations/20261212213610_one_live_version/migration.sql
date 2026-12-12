-- At most one live version per quote. Prisma's schema language cannot express a partial index.
CREATE UNIQUE INDEX "quote_versions_one_live" ON "quote_versions" ("tenant_id", "quote_id")
  WHERE "status" IN ('draft', 'in_review', 'ready_to_send', 'sent');
