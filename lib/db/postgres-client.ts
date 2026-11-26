import { Pool, type PoolClient, type PoolConfig } from 'pg';

/**
 * Structured ERP domain error preserving HTTP status and stable error code
 * across PostgreSQL transaction rollbacks without leaking internal SQL details.
 */
export class ErpDomainError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 422, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ErpDomainError';
    this.code = code;
    this.status = status;
  }
}

export interface SqlQueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface SqlQueryable {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<SqlQueryResult<T>>;
}

export interface SqlTransactionOptions {
  isolationLevel?: 'READ COMMITTED' | 'REPEATABLE READ' | 'SERIALIZABLE';
  /**
   * Optional PostgreSQL role switched via `SET LOCAL ROLE` inside the transaction.
   * Used in production and integration tests to enforce non-superuser RLS (e.g. `erp_app_role`).
   */
  appRole?: string;
}

export interface SqlDatabaseDriver {
  readonly kind: 'node-postgres' | 'pglite';
  readonly defaultAppRole?: string;
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<SqlQueryResult<T>>;
  execSql(sql: string): Promise<void>;
  withTransaction<T>(
    fn: (tx: SqlQueryable) => Promise<T>,
    opts?: SqlTransactionOptions
  ): Promise<T>;
  withTenantTransaction<T>(
    organizationId: string,
    fn: (tx: SqlQueryable) => Promise<T>,
    opts?: SqlTransactionOptions
  ): Promise<T>;
  close(): Promise<void>;
}

const VALID_PG_ROLE_REGEX = /^[a-z_][a-z0-9_]{0,62}$/;
const VALID_ORG_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

function assertValidTenantId(organizationId: string): void {
  if (!VALID_ORG_ID_REGEX.test(organizationId)) {
    throw new ErpDomainError(
      'INVALID_TENANT_ID',
      'Invalid organization identifier for database transaction scope.',
      400
    );
  }
}

function assertValidAppRole(role: string): void {
  if (!VALID_PG_ROLE_REGEX.test(role)) {
    throw new ErpDomainError(
      'INVALID_DB_ROLE',
      'Configured PostgreSQL application role name is invalid.',
      500
    );
  }
}

/**
 * Translates PostgreSQL SQLSTATE errors into sanitized, actionable ErpDomainErrors
 * without exposing raw internal schema names, credentials, or stack details.
 */
export function translatePostgresError(err: unknown): ErpDomainError {
  if (err instanceof ErpDomainError) return err;

  const pgErr = err as { code?: string; message?: string; constraint?: string };
  const sqlState = pgErr?.code;
  const rawMessage = typeof pgErr?.message === 'string' ? pgErr.message : '';

  if (sqlState === '23505') {
    return new ErpDomainError(
      'UNIQUE_VIOLATION',
      'A record with the same unique identifier or business key already exists.',
      409,
      { cause: err }
    );
  }
  if (sqlState === '23503') {
    return new ErpDomainError(
      'FOREIGN_KEY_VIOLATION',
      'Referenced parent entity does not exist within this organization tenant.',
      422,
      { cause: err }
    );
  }
  if (sqlState === '23514') {
    if (rawMessage.includes('UNBALANCED_JOURNAL') || rawMessage.includes('JOURNAL_HEADER_MISMATCH')) {
      return new ErpDomainError(
        'UNBALANCED_JOURNAL',
        'Journal entry failed database double-entry balance verification.',
        422,
        { cause: err }
      );
    }
    if (rawMessage.includes('CLOSED_FISCAL_PERIOD')) {
      return new ErpDomainError(
        'CLOSED_FISCAL_PERIOD',
        'Cannot post accounting entries into a closed or locked fiscal period.',
        422,
        { cause: err }
      );
    }
    return new ErpDomainError(
      'CHECK_CONSTRAINT_VIOLATION',
      'Transaction violates database integrity constraints (e.g., negative stock, SoD, or 3-way match guard).',
      422,
      { cause: err }
    );
  }
  if (sqlState === '42501') {
    if (rawMessage.includes('row-level security')) {
      return new ErpDomainError(
        'TENANT_ISOLATION_DENIED',
        'Database row-level security denied access outside the active organization tenant.',
        403,
        { cause: err }
      );
    }
    if (rawMessage.includes('IMMUTABLE_')) {
      return new ErpDomainError(
        'IMMUTABLE_RECORD',
        'Attempted modification of an append-only or posted accounting/audit record was blocked.',
        409,
        { cause: err }
      );
    }
    return new ErpDomainError(
      'INSUFFICIENT_DB_PRIVILEGE',
      'Database role lacks permission for the requested operation.',
      403,
      { cause: err }
    );
  }
  if (sqlState === '40001' || sqlState === '40P01') {
    return new ErpDomainError(
      'CONCURRENCY_CONFLICT',
      'Concurrent database modification conflict detected; retry transaction with the same idempotency key.',
      409,
      { cause: err }
    );
  }

  return new ErpDomainError(
    'DATABASE_ERROR',
    'Database transaction failed. No partial changes were committed.',
    500,
    { cause: err }
  );
}

declare global {
  var _erpPostgresPool: Pool | undefined;
}

export interface NodePostgresConfig {
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
  ssl?: boolean | { rejectUnauthorized: boolean };
  max?: number;
  connectionTimeoutMillis?: number;
  appRole?: string;
}

/**
 * Production PostgreSQL driver backed by `pg.Pool` configured strictly via the Object Method.
 * Lazy connection pooling only — never executes top-level startup probes or reconnect loops.
 */
export class NodePostgresDriver implements SqlDatabaseDriver {
  readonly kind = 'node-postgres' as const;
  readonly defaultAppRole?: string;
  private pool: Pool;

  constructor(config?: NodePostgresConfig) {
    const sslMode = process.env.SQL_SSL ?? 'require';
    const resolvedSsl =
      config?.ssl !== undefined
        ? config.ssl
        : sslMode === 'disable' || sslMode === 'false'
          ? false
          : { rejectUnauthorized: sslMode === 'verify-full' };

    const poolConfig: PoolConfig = {
      host: config?.host ?? process.env.SQL_HOST,
      port: config?.port ?? (process.env.SQL_PORT ? Number.parseInt(process.env.SQL_PORT, 10) : 5432),
      database: config?.database ?? process.env.SQL_DB_NAME,
      user: config?.user ?? process.env.SQL_USER,
      password: config?.password ?? process.env.SQL_PASSWORD,
      ssl: resolvedSsl,
      max: config?.max ?? 10,
      connectionTimeoutMillis: config?.connectionTimeoutMillis ?? 15_000,
    };

    this.defaultAppRole = config?.appRole ?? (process.env.SQL_APP_ROLE || undefined);

    if (!config && global._erpPostgresPool) {
      this.pool = global._erpPostgresPool;
    } else {
      const created = new Pool(poolConfig);
      created.on('error', (err) => {
        console.error('Unexpected error on idle PostgreSQL pool client:', err.message);
      });
      if (!config) {
        global._erpPostgresPool = created;
      }
      this.pool = created;
    }
  }

  async query<T = Record<string, unknown>>(
    text: string,
    params?: unknown[]
  ): Promise<SqlQueryResult<T>> {
    try {
      const res = await this.pool.query(text, params);
      return { rows: res.rows as T[], rowCount: res.rowCount ?? res.rows.length };
    } catch (err) {
      throw translatePostgresError(err);
    }
  }

  async execSql(sql: string): Promise<void> {
    try {
      await this.pool.query(sql);
    } catch (err) {
      throw translatePostgresError(err);
    }
  }

  async withTransaction<T>(
    fn: (tx: SqlQueryable) => Promise<T>,
    opts?: SqlTransactionOptions
  ): Promise<T> {
    const client: PoolClient = await this.pool.connect();
    const isolation = opts?.isolationLevel ?? 'READ COMMITTED';
    const role = opts?.appRole ?? this.defaultAppRole;

    try {
      await client.query(`BEGIN ISOLATION LEVEL ${isolation}`);
      if (role) {
        assertValidAppRole(role);
        await client.query(`SET LOCAL ROLE ${role}`);
      }

      const tx: SqlQueryable = {
        async query<R = Record<string, unknown>>(text: string, params?: unknown[]) {
          const res = await client.query(text, params);
          return { rows: res.rows as R[], rowCount: res.rowCount ?? res.rows.length };
        },
      };

      const result = await fn(tx);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback failure on broken socket
      }
      throw translatePostgresError(err);
    } finally {
      client.release();
    }
  }

  async withTenantTransaction<T>(
    organizationId: string,
    fn: (tx: SqlQueryable) => Promise<T>,
    opts?: SqlTransactionOptions
  ): Promise<T> {
    assertValidTenantId(organizationId);
    return this.withTransaction(async (tx) => {
      // Transaction-local PostgreSQL RLS tenant context (automatically reset on COMMIT/ROLLBACK)
      await tx.query(`SELECT set_config('app.current_organization_id', $1, true)`, [organizationId]);
      return fn(tx);
    }, opts);
  }

  async close(): Promise<void> {
    await this.pool.end();
    if (global._erpPostgresPool === this.pool) {
      global._erpPostgresPool = undefined;
    }
  }
}

/**
 * Minimal structural interface matching `@electric-sql/pglite` PGlite instances so
 * our integration tests execute real PostgreSQL SQL, triggers, constraints, and RLS.
 */
export interface PGliteLike {
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[]
  ): Promise<{ rows: T[]; affectedRows?: number }>;
  exec(sql: string): Promise<unknown>;
  transaction<T>(
    cb: (tx: {
      query<R = Record<string, unknown>>(
        sql: string,
        params?: unknown[]
      ): Promise<{ rows: R[]; affectedRows?: number }>;
    }) => Promise<T>
  ): Promise<T>;
  close(): Promise<void>;
}

export class PGliteDriver implements SqlDatabaseDriver {
  readonly kind = 'pglite' as const;
  readonly defaultAppRole?: string;
  private pg: PGliteLike;

  constructor(pg: PGliteLike, opts?: { appRole?: string }) {
    this.pg = pg;
    this.defaultAppRole = opts?.appRole;
  }

  async query<T = Record<string, unknown>>(
    text: string,
    params?: unknown[]
  ): Promise<SqlQueryResult<T>> {
    try {
      const res = await this.pg.query<T>(text, params);
      return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
    } catch (err) {
      throw translatePostgresError(err);
    }
  }

  async execSql(sql: string): Promise<void> {
    try {
      await this.pg.exec(sql);
    } catch (err) {
      throw translatePostgresError(err);
    }
  }

  async withTransaction<T>(
    fn: (tx: SqlQueryable) => Promise<T>,
    opts?: SqlTransactionOptions
  ): Promise<T> {
    const role = opts?.appRole ?? this.defaultAppRole;
    try {
      return await this.pg.transaction(async (rawTx) => {
        if (opts?.isolationLevel && opts.isolationLevel !== 'READ COMMITTED') {
          await rawTx.query(`SET TRANSACTION ISOLATION LEVEL ${opts.isolationLevel}`);
        }
        if (role) {
          assertValidAppRole(role);
          await rawTx.query(`SET LOCAL ROLE ${role}`);
        }
        const tx: SqlQueryable = {
          async query<R = Record<string, unknown>>(text: string, params?: unknown[]) {
            const res = await rawTx.query<R>(text, params);
            return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
          },
        };
        return await fn(tx);
      });
    } catch (err) {
      throw translatePostgresError(err);
    }
  }

  async withTenantTransaction<T>(
    organizationId: string,
    fn: (tx: SqlQueryable) => Promise<T>,
    opts?: SqlTransactionOptions
  ): Promise<T> {
    assertValidTenantId(organizationId);
    return this.withTransaction(async (tx) => {
      await tx.query(`SELECT set_config('app.current_organization_id', $1, true)`, [organizationId]);
      return fn(tx);
    }, opts);
  }

  async close(): Promise<void> {
    await this.pg.close();
  }
}

export function isPostgresEnvConfigured(): boolean {
  return Boolean(
    process.env.SQL_HOST &&
      process.env.SQL_DB_NAME &&
      process.env.SQL_USER &&
      process.env.SQL_PASSWORD
  );
}
