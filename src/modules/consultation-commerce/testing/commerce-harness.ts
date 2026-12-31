import { randomUUID } from 'crypto';

import type { EntityManager, Repository } from 'typeorm';

/**
 * TEST INFRASTRUCTURE ONLY — a deterministic, transactional in-memory
 * EntityManager double for the consultation-commerce module. It is NOT a
 * substitute for PostgreSQL: real migrations, row locks, RLS, connection-pool
 * isolation and runtime roles are verified separately by
 * `npm run test:pharmacist-runtime`. Domain services run unmodified.
 */
type Row = Record<string, unknown>;
type Where = Record<string, unknown>;
interface FindOptions {
  where?: Where;
  order?: Record<string, 'ASC' | 'DESC'>;
}

const PRIMARY_KEYS: Record<string, string> = {
  CommercePolicy: 'policy_id',
  CommercePolicyChange: 'change_id',
  UserWallet: 'wallet_id',
  WalletLedgerEntry: 'entry_id',
  FreeTrialQuota: 'quota_id',
  TrialConsumption: 'consumption_id',
  TrialAllocation: 'allocation_id',
  ProPlan: 'plan_id',
  UserSubscription: 'subscription_id',
  QuotaConsumption: 'consumption_id',
  ConsultationOrder: 'order_id',
  ProviderWallet: 'wallet_id',
  ProviderEarning: 'earning_id',
  SettlementRun: 'run_id',
  ConsultationRefund: 'refund_id',
  MedicalFileGrant: 'grant_id',
  OperationsIncident: 'incident_id',
  IncidentAction: 'action_id',
  AdminActionLog: 'action_log_id',
  ServiceTypeConfig: 'service_type_id',
  PricingConfig: 'pricing_config_id',
};

const UNIQUE_KEYS: Record<string, string[][]> = {
  CommercePolicy: [['key', 'version']],
  UserWallet: [['user_id']],
  WalletLedgerEntry: [['idempotency_key']],
  FreeTrialQuota: [['user_id']],
  TrialConsumption: [['idempotency_key']],
  TrialAllocation: [['idempotency_key']],
  ProPlan: [['key', 'version']],
  QuotaConsumption: [['case_id'], ['idempotency_key']],
  ConsultationOrder: [['case_id'], ['idempotency_key']],
  ProviderWallet: [['provider_user_id']],
  ProviderEarning: [['case_id']],
  SettlementRun: [['idempotency_key']],
  ConsultationRefund: [['idempotency_key']],
  PricingConfig: [['service_type_id', 'version']],
};

function clone<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return new Date(value.getTime()) as unknown as T;
  if (Array.isArray(value)) {
    const items = value as unknown[];
    return items.map((item) => clone(item)) as unknown as T;
  }
  const out: Row = {};
  for (const [key, item] of Object.entries(value as unknown as Row)) {
    out[key] = clone(item);
  }
  return out as unknown as T;
}

function matches(row: Row, where: Where | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, expected]) => {
    if (expected === undefined) return true;
    if (Array.isArray(expected)) return expected.includes(row[key]);
    return row[key] === expected;
  });
}

function duplicateError(): Error {
  return Object.assign(
    new Error('duplicate key value violates unique constraint'),
    { code: '23505' },
  );
}

export class CommerceHarness {
  private tables = new Map<string, Row[]>();

  readonly manager: EntityManager;

  constructor() {
    this.manager = this.buildManager() as EntityManager;
  }

  private rows(name: string): Row[] {
    let rows = this.tables.get(name);
    if (!rows) {
      rows = [];
      this.tables.set(name, rows);
    }
    return rows;
  }

  all(name: string): Row[] {
    return this.rows(name).map((row) => clone(row));
  }

  add(name: string, row: Row): void {
    this.rows(name).push(clone(row));
  }

  repository<T extends object>(name: string): Repository<T> {
    const pk = PRIMARY_KEYS[name] ?? 'id';
    const rows = (): Row[] => this.rows(name);
    const api = {
      create: (data: Row | Row[]): T => clone(data) as unknown as T,
      createQueryBuilder: (alias: string) => {
        let where: Where = {};
        const builder = {
          setLock: () => builder,
          where: (clause: string, values: Record<string, unknown> = {}) => {
            const match = clause.match(
              new RegExp(
                `^${alias}\\.([A-Za-z_][A-Za-z0-9_]*)\\s*=\\s*:([A-Za-z_][A-Za-z0-9_]*)$`,
              ),
            );
            if (!match) {
              throw new Error(`Unsupported commerce harness where clause: ${clause}`);
            }
            where = { [match[1]]: values[match[2]] };
            return builder;
          },
          getOne: (): Promise<T | null> => {
            const found = rows().find((row) => matches(row, where));
            return Promise.resolve(found ? (clone(found) as unknown as T) : null);
          },
        };
        return builder;
      },
      save: (data: Row | Row[]): Promise<T> => {
        const list = Array.isArray(data) ? data : [data];
        const currentRows = rows();
        const saved = list.map((incoming) => {
          const candidate = clone(incoming);
          if (candidate[pk] === undefined || candidate[pk] === null) {
            candidate[pk] = randomUUID();
          }
          for (const keys of UNIQUE_KEYS[name] ?? []) {
            const collision = currentRows.some(
              (row) =>
                row[pk] !== candidate[pk] &&
                keys.every(
                  (key) =>
                    candidate[key] !== null &&
                    candidate[key] !== undefined &&
                    row[key] === candidate[key],
                ),
            );
            if (collision) throw duplicateError();
          }
          const existingIndex = currentRows.findIndex(
            (row) => row[pk] === candidate[pk],
          );
          if (existingIndex >= 0) currentRows[existingIndex] = candidate;
          else currentRows.push(candidate);
          return clone(candidate);
        });
        return Promise.resolve(
          (Array.isArray(data) ? saved : saved[0]) as unknown as T,
        );
      },
      findOne: (options: FindOptions): Promise<T | null> => {
        const found = rows().find((row) => matches(row, options.where));
        return Promise.resolve(found ? (clone(found) as unknown as T) : null);
      },
      find: (options: FindOptions = {}): Promise<T[]> => {
        let found = rows().filter((row) => matches(row, options.where));
        const order = options.order;
        if (order) {
          for (const [key, direction] of Object.entries(order)) {
            found = [...found].sort((a, b) => {
              const left = a[key] as number | string;
              const right = b[key] as number | string;
              const result = left < right ? -1 : left > right ? 1 : 0;
              return direction === 'DESC' ? -result : result;
            });
          }
        }
        return Promise.resolve(found.map((row) => clone(row) as unknown as T));
      },
      count: (options: FindOptions = {}): Promise<number> =>
        Promise.resolve(
          rows().filter((row) => matches(row, options.where)).length,
        ),
    };
    return api as unknown as Repository<T>;
  }

  private buildManager(): unknown {
    return {
      getRepository: (target: unknown): unknown => {
        const name =
          typeof target === 'string'
            ? target
            : ((target as { name?: string }).name ?? String(target));
        return this.repository(name);
      },
      transaction: async <T>(
        work: (manager: EntityManager) => Promise<T>,
      ): Promise<T> => {
        const before = new Map<string, Row[]>();
        for (const [name, rows] of this.tables.entries()) {
          before.set(name, clone(rows));
        }
        try {
          return await work(this.manager);
        } catch (error) {
          this.tables = before;
          throw error;
        }
      },
    };
  }
}
