import {
  ErpDomainError,
  isPostgresEnvConfigured,
  NodePostgresDriver,
  type SqlDatabaseDriver,
} from '../db/postgres-client';
import type {
  ErpDomainAdapter,
  ErpStorageDriver,
  FinanceDomainRepository,
  InventoryDomainRepository,
} from './contracts';
import { PostgresErpRepository } from './postgres-adapter';

/**
 * Resolves the configured storage driver from `ERP_STORAGE_DRIVER`.
 * Defaults strictly to `'firebase'` so the live Firebase prototype remains preserved
 * until production PostgreSQL credentials and cutover are explicitly enabled.
 */
export function getActiveStorageDriver(env: NodeJS.ProcessEnv = process.env): ErpStorageDriver {
  const raw = (env.ERP_STORAGE_DRIVER ?? 'firebase').trim().toLowerCase();
  if (raw === 'postgres' || raw === 'postgresql') {
    return 'postgres';
  }
  return 'firebase';
}

/**
 * Lightweight server-side descriptor adapter representing the preserved Firebase prototype.
 * Client-side Firestore mutations continue using `FirestoreErpRepository` in
 * `lib/repositories/erp-repository.ts` behind Firestore Security Rules, while server-side
 * PostgreSQL transactional writes use `PostgresErpRepository`.
 */
export class FirebasePrototypeDomainAdapter implements ErpDomainAdapter {
  readonly driver = 'firebase' as const;
  readonly supportsNativeRls = false;
  readonly supportsRowLocking = false;

  readonly finance: FinanceDomainRepository = {
    postBalancedJournalEntry: async () => {
      throw new ErpDomainError(
        'DRIVER_NOT_POSTGRES',
        'Server-side ACID ledger posting requires ERP_STORAGE_DRIVER=postgres. In Firebase prototype mode, use FirestoreErpRepository via client writeBatch.',
        501
      );
    },
    reverseJournalEntry: async () => {
      throw new ErpDomainError(
        'DRIVER_NOT_POSTGRES',
        'Server-side journal reversal requires ERP_STORAGE_DRIVER=postgres.',
        501
      );
    },
    getAccountBalances: async () => {
      throw new ErpDomainError(
        'DRIVER_NOT_POSTGRES',
        'Server-side GL account balance queries require ERP_STORAGE_DRIVER=postgres.',
        501
      );
    },
    getTrialBalance: async () => {
      throw new ErpDomainError(
        'DRIVER_NOT_POSTGRES',
        'Server-side trial balance aggregation requires ERP_STORAGE_DRIVER=postgres.',
        501
      );
    },
  };

  readonly inventory: InventoryDomainRepository = {
    receiveStock: async () => {
      throw new ErpDomainError(
        'DRIVER_NOT_POSTGRES',
        'Server-side row-locked stock receipts require ERP_STORAGE_DRIVER=postgres. In Firebase prototype mode, use FirestoreErpRepository.',
        501
      );
    },
    executeAtomicStockTransfer: async () => {
      throw new ErpDomainError(
        'DRIVER_NOT_POSTGRES',
        'Concurrency-safe FOR UPDATE warehouse transfers require ERP_STORAGE_DRIVER=postgres.',
        501
      );
    },
    getStockItemBalance: async () => {
      throw new ErpDomainError(
        'DRIVER_NOT_POSTGRES',
        'Server-side stock balance lookups require ERP_STORAGE_DRIVER=postgres.',
        501
      );
    },
  };
}

let cachedPostgresRepo: PostgresErpRepository | null = null;

/**
 * Replaceable repository factory.
 * - Pass an explicit `sqlDriver` (e.g. `PGliteDriver` or custom `NodePostgresDriver`) for tests
 *   or dependency-injected server routes.
 * - Otherwise reads `ERP_STORAGE_DRIVER` (`firebase` default preserves the existing prototype;
 *   `postgres` initializes `PostgresErpRepository` backed by `NodePostgresDriver`).
 */
export function resolveErpDomainAdapter(options?: {
  driverOverride?: ErpStorageDriver;
  sqlDriver?: SqlDatabaseDriver;
}): ErpDomainAdapter {
  const driver = options?.driverOverride ?? getActiveStorageDriver();

  if (driver === 'postgres') {
    if (options?.sqlDriver) {
      return new PostgresErpRepository(options.sqlDriver);
    }
    if (!isPostgresEnvConfigured()) {
      throw new ErpDomainError(
        'POSTGRES_NOT_CONFIGURED',
        'ERP_STORAGE_DRIVER is set to postgres, but SQL_HOST, SQL_DB_NAME, SQL_USER, and SQL_PASSWORD are not configured.',
        503
      );
    }
    if (!cachedPostgresRepo) {
      cachedPostgresRepo = new PostgresErpRepository(new NodePostgresDriver());
    }
    return cachedPostgresRepo;
  }

  return new FirebasePrototypeDomainAdapter();
}
