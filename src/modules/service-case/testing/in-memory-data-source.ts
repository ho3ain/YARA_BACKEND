import { randomUUID } from 'crypto';
import { ConflictException } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';

/**
 * TEST INFRASTRUCTURE ONLY — a deterministic in-memory EntityManager double.
 * It is NOT a substitute for PostgreSQL: migrations, real row locks, RLS and
 * transaction isolation are validated separately (or reported as Blocked when
 * no live DB is available). It lets the REAL domain services run end-to-end
 * without mocking business logic.
 */

type Row = Record<string, unknown> & { [key: string]: unknown };
type Where = Record<string, unknown> | undefined;

const PRIMARY_KEYS: Record<string, string> = {
  ServiceCase: 'case_id',
  CaseAnswer: 'answer_id',
  WorkflowTransition: 'transition_id',
  CaseTimelineEntry: 'timeline_id',
  CaseAttachment: 'attachment_id',
  CaseConsent: 'consent_id',
  CaseReferral: 'referral_id',
  CaseFeedback: 'feedback_id',
  CaseConversation: 'conversation_id',
  CaseMessage: 'message_id',
  CasePayment: 'payment_id',
  CaseRefund: 'refund_id',
  CaseOutboxEvent: 'outbox_id',
  ServiceTypeConfig: 'service_type_id',
  ServiceTopic: 'topic_id',
  ServiceIntent: 'intent_id',
  CaseFormSchema: 'form_schema_id',
  PricingConfig: 'pricing_config_id',
  SlaPolicy: 'sla_policy_id',
  ServicePolicy: 'policy_id',
  PharmacistServiceProfile: 'provider_profile_id',
  PharmacistCredential: 'credential_id',
  PharmacistCapability: 'capability_id',
  PharmacistAvailability: 'availability_id',
  AssignmentOffer: 'offer_id',
  AssignmentAttempt: 'attempt_id',
  MedicalAuditLog: 'id',
  FinancialEvent: 'event_id',
  GatewayCallback: 'callback_id',
  FinancialReconciliationRun: 'run_id',
  AttachmentScanEvent: 'event_id',
  AttachmentScanJob: 'scan_job_id',
  CaseConsentEvent: 'event_id',
  OutboxDeliveryAttempt: 'attempt_id',
  OperationalMetricCounter: 'metric_key',
  CapabilityDenial: 'denial_id',
  User: 'user_id',
  Pharmacist: 'pharmacist_id',
};

function clone<T>(row: T): T {
  if (row === null || typeof row !== 'object') return row;
  return { ...(row as Record<string, unknown>) } as T;
}

function matches(row: Row, where: Where): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, value]) => {
    if (value === undefined) return true;
    if (Array.isArray(value)) return value.includes(row[key]);
    return row[key] === value;
  });
}

function uniqueViolation(): Error {
  return Object.assign(new Error('duplicate key'), { code: '23505' });
}

function assertUniqueness(
  entityName: string,
  rows: Row[],
  incoming: Row,
): void {
  const duplicate = (predicate: (row: Row) => boolean) =>
    rows.some((row) => predicate(row));
  if (
    (entityName === 'ServiceCase' &&
      duplicate(
        (row) =>
          row.case_id !== incoming.case_id &&
          row.owner_user_id === incoming.owner_user_id &&
          row.create_dedupe_key !== null &&
          row.create_dedupe_key === incoming.create_dedupe_key,
      )) ||
    (entityName === 'CasePayment' &&
      duplicate(
        (row) =>
          row.payment_id !== incoming.payment_id &&
          row.case_id === incoming.case_id,
      )) ||
    (entityName === 'CaseMessage' &&
      duplicate(
        (row) =>
          row.message_id !== incoming.message_id &&
          row.conversation_id === incoming.conversation_id &&
          ((incoming.dedupe_key != null &&
            row.dedupe_key === incoming.dedupe_key) ||
            row.conversation_seq === incoming.conversation_seq),
      )) ||
    (entityName === 'CaseOutboxEvent' &&
      duplicate(
        (row) =>
          row.outbox_id !== incoming.outbox_id &&
          row.dedupe_key === incoming.dedupe_key,
      )) ||
    (entityName === 'CaseRefund' &&
      duplicate(
        (row) =>
          row.refund_id !== incoming.refund_id &&
          row.case_id === incoming.case_id &&
          row.idempotency_key === incoming.idempotency_key,
      )) ||
    (entityName === 'CaseFeedback' &&
      duplicate(
        (row) =>
          row.feedback_id !== incoming.feedback_id &&
          row.case_id === incoming.case_id &&
          row.owner_user_id === incoming.owner_user_id,
      )) ||
    (entityName === 'CaseAttachment' &&
      duplicate(
        (row) =>
          row.attachment_id !== incoming.attachment_id &&
          ((incoming.dedupe_key != null &&
            row.case_id === incoming.case_id &&
            row.dedupe_key === incoming.dedupe_key) ||
            row.storage_key === incoming.storage_key),
      )) ||
    (entityName === 'FinancialEvent' &&
      duplicate(
        (row) =>
          row.event_id !== incoming.event_id &&
          row.dedupe_key === incoming.dedupe_key,
      )) ||
    (entityName === 'GatewayCallback' &&
      duplicate(
        (row) =>
          row.callback_id !== incoming.callback_id &&
          row.idempotency_key === incoming.idempotency_key,
      )) ||
    (entityName === 'FinancialReconciliationRun' &&
      duplicate(
        (row) =>
          row.run_id !== incoming.run_id &&
          row.idempotency_key === incoming.idempotency_key,
      )) ||
    (entityName === 'AttachmentScanJob' &&
      typeof incoming.status === 'string' &&
      ['pending', 'claimed'].includes(incoming.status) &&
      duplicate(
        (row) =>
          row.scan_job_id !== incoming.scan_job_id &&
          row.attachment_id === incoming.attachment_id &&
          typeof row.status === 'string' &&
          ['pending', 'claimed'].includes(row.status),
      )) ||
    (entityName === 'CapabilityDenial' &&
      duplicate(
        (row) =>
          row.denial_id !== incoming.denial_id &&
          row.dedupe_key === incoming.dedupe_key,
      )) ||
    (entityName === 'AssignmentOffer' &&
      incoming.status === 'offered' &&
      duplicate(
        (row) =>
          row.offer_id !== incoming.offer_id &&
          row.case_id === incoming.case_id &&
          row.status === 'offered',
      ))
  ) {
    throw uniqueViolation();
  }
}

interface Condition {
  sql: string;
  params: Record<string, unknown>;
}

class FakeQueryBuilder {
  private conditions: Condition[] = [];
  private changes: Record<string, unknown> | null = null;
  private selected: string[] = [];
  private targetEntityName: string | null = null;

  constructor(
    private readonly store: Map<string, Row[]>,
    private readonly entityName: string | null,
  ) {}

  update(entity: { name: string }): this {
    this.targetEntityName = entity.name;
    return this;
  }
  set(changes: Record<string, unknown>): this {
    this.changes = changes;
    return this;
  }
  select(...columns: string[]): this {
    this.selected = columns;
    return this;
  }
  where(sql: string, params: Record<string, unknown> = {}): this {
    this.conditions.push({ sql, params });
    return this;
  }
  andWhere(sql: string, params: Record<string, unknown> = {}): this {
    return this.where(sql, params);
  }
  orderBy(): this {
    return this;
  }
  skip(): this {
    return this;
  }
  take(): this {
    return this;
  }
  leftJoin(): this {
    return this;
  }
  innerJoin(): this {
    return this;
  }
  setLock(): this {
    return this;
  }

  private rows(): Row[] {
    const name = this.targetEntityName ?? this.entityName;
    if (!name) return [];
    return this.store.get(name) ?? [];
  }

  private matchesConditions(row: Row): boolean {
    return this.conditions.every(({ sql, params }) => {
      if (sql.includes('version = :version')) {
        if (row.version !== params.version) return false;
      }
      if (sql.includes('case_id = :caseId') && row.case_id !== params.caseId) {
        return false;
      }
      if (
        sql.includes('assigned_provider_user_id = :providerId') &&
        row.assigned_provider_user_id !== params.providerId
      ) {
        return false;
      }
      if (sql.includes('status IN (:...statuses)')) {
        const values = params.statuses;
        if (!Array.isArray(values) || !values.includes(row.status))
          return false;
      }
      if (sql.includes('status = :status') && row.status !== params.status) {
        return false;
      }
      if (
        sql.includes('conversation_id = :conversationId') &&
        row.conversation_id !== params.conversationId
      ) {
        return false;
      }
      return true;
    });
  }

  async execute(): Promise<{ affected: number }> {
    await Promise.resolve();
    if (!this.changes) return { affected: 0 };
    const rows = this.rows().filter((row) => this.matchesConditions(row));
    for (const row of rows) Object.assign(row, this.changes);
    return { affected: rows.length };
  }
  async getMany<T = Row>(): Promise<T[]> {
    await Promise.resolve();
    return this.rows()
      .filter((row) => this.matchesConditions(row))
      .map((row) => clone(row) as T);
  }
  async getCount(): Promise<number> {
    await Promise.resolve();
    return this.rows().filter((row) => this.matchesConditions(row)).length;
  }
  async getRawMany<T = Row>(): Promise<T[]> {
    await Promise.resolve();
    return this.rows()
      .filter((row) => this.matchesConditions(row))
      .map((row) => ({ case_id: row.case_id }) as T);
  }
  async getRawOne<T = Row>(): Promise<T | undefined> {
    await Promise.resolve();
    return this.rows()
      .filter((row) => this.matchesConditions(row))
      .map((row) => clone(row) as T)[0];
  }
}

class FakeRepository {
  constructor(
    private readonly store: Map<string, Row[]>,
    private readonly entityName: string,
  ) {}

  private rows(): Row[] {
    if (!this.store.has(this.entityName)) this.store.set(this.entityName, []);
    return this.store.get(this.entityName) as Row[];
  }

  create(input: Record<string, unknown>): Row {
    const pk = PRIMARY_KEYS[this.entityName] ?? 'id';
    const row: Row = {
      ...input,
      [pk]: input[pk] ?? randomUUID(),
      created_at: input.created_at ?? new Date(),
      updated_at: input.updated_at ?? new Date(),
    };
    return row;
  }

  async save(input: Row | Row[]): Promise<Row | Row[]> {
    if (Array.isArray(input)) {
      const saved: Row[] = [];
      for (const row of input) saved.push((await this.save(row)) as Row);
      return saved;
    }
    const rows = this.rows();
    assertUniqueness(this.entityName, rows, input);
    const pk = PRIMARY_KEYS[this.entityName] ?? 'id';
    const id = input[pk] ?? randomUUID();
    const index = rows.findIndex((row) => row[pk] === id);
    const existing = index >= 0 ? rows[index] : null;
    if (
      this.entityName === 'AssignmentOffer' &&
      existing &&
      existing.status !== 'offered' &&
      input.status === 'accepted'
    ) {
      throw new ConflictException('OFFER_ALREADY_RESOLVED');
    }
    const merged: Row = { ...(existing ?? {}), ...input, [pk]: id };
    if (index >= 0) rows[index] = merged;
    else rows.push(merged);
    return clone(merged);
  }

  async findOne(
    options: { where?: Where; lock?: unknown } = {},
  ): Promise<Row | null> {
    await Promise.resolve();
    void options.lock;
    const row = this.rows().find((candidate) =>
      matches(candidate, options.where),
    );
    return row ? clone(row) : null;
  }

  async find(
    options: { where?: Where; order?: Record<string, string> } = {},
  ): Promise<Row[]> {
    await Promise.resolve();
    let rows = this.rows()
      .filter((row) => matches(row, options.where))
      .map(clone);
    const order = options.order;
    if (order) {
      const [key, direction] = Object.entries(order)[0] ?? [];
      if (key) {
        rows = rows.sort((a, b) => {
          const av = Number(a[key] ?? 0);
          const bv = Number(b[key] ?? 0);
          return direction === 'DESC' ? bv - av : av - bv;
        });
      }
    }
    return rows;
  }

  async count(options: { where?: Where } = {}): Promise<number> {
    await Promise.resolve();
    return this.rows().filter((row) => matches(row, options.where)).length;
  }

  async update(
    where: Where,
    changes: Record<string, unknown>,
  ): Promise<{ affected: number }> {
    await Promise.resolve();
    const rows = this.rows().filter((row) => matches(row, where));
    for (const row of rows) Object.assign(row, changes);
    return { affected: rows.length };
  }

  createQueryBuilder(): FakeQueryBuilder {
    return new FakeQueryBuilder(this.store, this.entityName);
  }
}

export interface InMemoryHarness {
  dataSource: DataSource;
  manager: EntityManager;
  store: Map<string, Row[]>;
  repository(entityName: string): Row[];
  add(entityName: string, row: Record<string, unknown>): Row;
  queryImpl: {
    current: ((sql: string, params?: unknown[]) => Promise<unknown>) | null;
  };
}

/** Builds a fake DataSource/EntityManager shared by all REAL domain services. */
export function createInMemoryHarness(): InMemoryHarness {
  const store = new Map<string, Row[]>();
  const queryImpl: InMemoryHarness['queryImpl'] = { current: null };
  const manager = {
    getRepository(entity: { name: string }) {
      return new FakeRepository(store, entity.name);
    },
    createQueryBuilder() {
      return new FakeQueryBuilder(store, null);
    },
    async query(sql: string, params?: unknown[]) {
      if (queryImpl.current) return queryImpl.current(sql, params);
      return [];
    },
  } as unknown as EntityManager;
  const dataSource = {
    async transaction<T>(work: (m: EntityManager) => Promise<T>): Promise<T> {
      return work(manager);
    },
    manager,
  } as unknown as DataSource;
  const repository = (entityName: string): Row[] => {
    if (!store.has(entityName)) store.set(entityName, []);
    return store.get(entityName) as Row[];
  };
  const add = (entityName: string, row: Record<string, unknown>): Row => {
    const pk = PRIMARY_KEYS[entityName] ?? 'id';
    const now = new Date();
    const full: Row = {
      ...row,
      [pk]: row[pk] ?? randomUUID(),
      created_at: row.created_at ?? now,
      updated_at: row.updated_at ?? now,
    };
    if (
      [
        'ServicePolicy',
        'SlaPolicy',
        'PricingConfig',
        'ServiceTypeConfig',
        'ServiceTopic',
        'ServiceIntent',
        'CaseFormSchema',
      ].includes(entityName)
    ) {
      full.effective_from = row.effective_from ?? now;
      full.validation_status = row.validation_status ?? 'validated';
      full.schema_version = row.schema_version ?? 1;
      full.approval_status = row.approval_status ?? 'engineering_validated';
    }
    repository(entityName).push(full);
    return full;
  };
  return { dataSource, manager, store, repository, add, queryImpl };
}
