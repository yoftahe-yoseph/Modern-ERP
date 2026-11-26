import { NodePostgresDriver } from '../lib/db/postgres-client';
import { listAppliedMigrations, runPostgresMigrations } from '../lib/db/migrator';

/**
 * Production PostgreSQL Schema Migration CLI.
 *
 * Usage:
 *   SQL_HOST=... SQL_DB_NAME=... SQL_ADMIN_USER=... SQL_ADMIN_PASSWORD=... \
 *     npx tsx scripts/migrate-postgres.ts
 *
 * Uses admin/migrator credentials strictly for DDL; runtime application traffic
 * must use the least-privilege `SQL_USER` / `erp_app_role` account with RLS enforced.
 */
async function main() {
  const host = process.env.SQL_HOST;
  const database = process.env.SQL_DB_NAME;
  const user = process.env.SQL_ADMIN_USER || process.env.SQL_USER;
  const password = process.env.SQL_ADMIN_PASSWORD || process.env.SQL_PASSWORD;
  const port = process.env.SQL_PORT ? Number.parseInt(process.env.SQL_PORT, 10) : 5432;

  if (!host || !database || !user || !password) {
    console.error(
      'Missing PostgreSQL migration environment variables. Required: SQL_HOST, SQL_DB_NAME, SQL_ADMIN_USER, SQL_ADMIN_PASSWORD.'
    );
    process.exit(1);
  }

  const driver = new NodePostgresDriver({
    host,
    port,
    database,
    user,
    password,
    max: 2,
  });

  try {
    const result = await runPostgresMigrations(driver);
    const history = await listAppliedMigrations(driver);
    console.log(
      JSON.stringify(
        {
          status: 'ok',
          applied: result.applied,
          skipped: result.skipped,
          totalApplied: history.length,
        },
        null,
        2
      )
    );
  } finally {
    await driver.close();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
