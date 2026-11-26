import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { sha256Hex } from './money';
import { ErpDomainError, type SqlDatabaseDriver } from './postgres-client';

export interface MigrationRecord {
  version: string;
  checksum: string;
  appliedAt: string;
}

export interface MigrationRunResult {
  applied: string[];
  skipped: string[];
  totalKnown: number;
}

const DEFAULT_MIGRATIONS_DIR = path.resolve(process.cwd(), 'db', 'migrations');

/**
 * Deterministic, checksum-verified PostgreSQL SQL migration runner.
 * Must be executed with admin/migrator database privileges (SQL_ADMIN_USER).
 */
export async function runPostgresMigrations(
  driver: SqlDatabaseDriver,
  migrationsDir: string = DEFAULT_MIGRATIONS_DIR
): Promise<MigrationRunResult> {
  // Ensure migration registry table exists before reading history
  await driver.execSql(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version VARCHAR(64) PRIMARY KEY,
      checksum CHAR(64) NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const entries = await readdir(migrationsDir);
  const sqlFiles = entries
    .filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f))
    .sort((a, b) => a.localeCompare(b));

  const existingRes = await driver.query<{ version: string; checksum: string }>(
    `SELECT version, checksum FROM schema_migrations ORDER BY version ASC`
  );
  const existingMap = new Map(existingRes.rows.map((r) => [r.version, r.checksum]));

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const filename of sqlFiles) {
    const version = filename.replace(/\.sql$/, '');
    const fullPath = path.resolve(migrationsDir, filename);
    if (!fullPath.startsWith(path.resolve(migrationsDir) + path.sep)) {
      throw new ErpDomainError('INVALID_MIGRATION_PATH', `Unsafe migration path '${filename}'.`, 400);
    }

    const sql = await readFile(fullPath, 'utf8');
    const checksum = sha256Hex(sql);
    const priorChecksum = existingMap.get(version);

    if (priorChecksum) {
      if (priorChecksum !== checksum) {
        throw new ErpDomainError(
          'MIGRATION_CHECKSUM_MISMATCH',
          `Migration '${version}' was modified after being applied. Create a new forward migration instead.`,
          409
        );
      }
      skipped.push(version);
      continue;
    }

    // Apply migration file cleanly and record checksum
    await driver.execSql('BEGIN;');
    try {
      await driver.execSql(sql);
      await driver.query(
        `INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2) ON CONFLICT (version) DO NOTHING`,
        [version, checksum]
      );
      await driver.execSql('COMMIT;');
      applied.push(version);
    } catch (err) {
      try {
        await driver.execSql('ROLLBACK;');
      } catch {
        // Ignore rollback failure
      }
      throw err;
    }
  }

  return {
    applied,
    skipped,
    totalKnown: sqlFiles.length,
  };
}

export async function listAppliedMigrations(driver: SqlDatabaseDriver): Promise<MigrationRecord[]> {
  const res = await driver.query<{ version: string; checksum: string; applied_at: string | Date }>(
    `SELECT version, checksum, applied_at FROM schema_migrations ORDER BY version ASC`
  );
  return res.rows.map((r) => ({
    version: r.version,
    checksum: r.checksum,
    appliedAt: r.applied_at instanceof Date ? r.applied_at.toISOString() : String(r.applied_at),
  }));
}
