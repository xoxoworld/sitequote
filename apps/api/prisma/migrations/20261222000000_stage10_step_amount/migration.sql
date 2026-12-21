-- AlterTable
ALTER TABLE "progress_steps" ADD COLUMN "contract_amount" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "progress_steps" ADD CONSTRAINT "progress_steps_contract_amount_check" CHECK ("contract_amount" >= 0);

-- Steps made before this stage: the same rule as acceptance (one step per trimmed trade name).
-- A step staff renamed since keeps 0 won, and so does a blank-named step (billing refuses it).
UPDATE "progress_steps" s
SET "contract_amount" = t.amount
FROM (
  SELECT "tenant_id", "version_id", btrim("name") AS name, sum("amount") AS amount
  FROM "quote_items"
  WHERE btrim("name") <> ''
  GROUP BY 1, 2, 3
) t
WHERE s."tenant_id" = t."tenant_id"
  AND s."version_id" = t."version_id"
  AND s."name" = t.name;
