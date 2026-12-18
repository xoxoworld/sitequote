// Makes an integration key for a company that cannot make one on screen (the shared demo).
// Run from apps/api after `npm run build`, with DATABASE_URL pointing at the target database:
//   npm run integration-key -- --tenant <company uuid> --name "jayeon 홈페이지"
// Prints the key once. Only its SHA-256 is stored, so keep the printed key somewhere safe.
import { parseArgs } from 'node:util';
import pg from 'pg';
import { generateIntegrationKey } from '../dist/integrations/integration-key.js';

const { values } = parseArgs({
  options: { tenant: { type: 'string' }, name: { type: 'string' } },
});
const name = values.name?.trim();
if (!values.tenant || !name || name.length > 50) {
  console.error(
    'Usage: npm run integration-key -- --tenant <company uuid> --name <1-50 characters>',
  );
  process.exit(1);
}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const company = await client.query('SELECT name FROM tenants WHERE id = $1', [
    values.tenant,
  ]);
  if (company.rowCount === 0) {
    console.error(`No company with id ${values.tenant}.`);
    process.exit(1);
  }
  const { key, prefix, hash } = generateIntegrationKey();
  await client.query(
    `INSERT INTO integration_keys (id, tenant_id, name, prefix, hash)
     VALUES (gen_random_uuid(), $1, $2, $3, $4)`,
    [values.tenant, name, prefix, hash],
  );
  console.log(`Key for ${company.rows[0].name} (${name}):`);
  console.log(key);
  console.log('It is not shown again.');
} finally {
  await client.end();
}
