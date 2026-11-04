import 'reflect-metadata';
import { DataSource } from 'typeorm';

import { ENTITIES, dataSourceOptions } from './data-source';

/**
 * RELEASE-VERIFICATION DB-01 — regression guard for the CLI entity registry.
 *
 * WHY THIS TEST EXISTS
 * --------------------
 * `src/data-source.ts` is the ONLY entity model the TypeORM CLI sees. It cannot
 * use `autoLoadEntities` (that requires booting Nest), so it carries an explicit
 * `ENTITIES` list. That list had drifted from the schema the migrations build:
 *
 *   1. Nine entity modules were never registered — the whole Operations
 *      Platform domain (`organization`, `organization_unit`,
 *      `organization_member`, `staff_invites`), the permission tables
 *      (`permissions`, `role_permissions`), `user_devices` and `doctor`.
 *   2. Five partial UNIQUE indexes existed only as raw SQL inside migrations
 *      and were not declared on their entities.
 *
 * The combined effect was that `npm run migration:generate` — a first-class,
 * documented script — diffed an incomplete model against the real database and
 * emitted a 602-line migration that DROPPED 109 constraints and 32 indexes.
 * Among the losses were the integrity guarantees that application code
 * actively depends on by catching their 23505 unique-violation:
 *
 *   UQ_support_one_open_case        -> SupportTicketMutationsService (409 path)
 *   UQ_support_message_dedupe       -> SupportTicketMessagesService (OPS-047)
 *   UQ_notification_idempotency_key -> at-most-once notification dispatch
 *   uq_reminder_active_entity       -> no duplicate active reminders
 *   uq_pharmacies_organization      -> one pharmacy per organisation
 *   ck_refill_requests_status       -> refill state machine
 *   CHK_users_role_allowed          -> role vocabulary
 *
 * Applying that file would not have raised an error: the services would simply
 * have stopped hitting the constraint and started writing duplicates.
 *
 * WHAT IS ASSERTED
 * ----------------
 * Everything below is checked against the entity METADATA (no database needed),
 * which is exactly the input `migration:generate` diffs. If a future change
 * unregisters one of these entities or deletes one of these index
 * declarations, this suite fails before the destructive migration can ever be
 * generated again.
 */
describe('data-source CLI entity registry (DB-01 regression)', () => {
  class MetadataDataSource extends DataSource {
    async prepareMetadata(): Promise<void> {
      await this.buildMetadatas();
    }
  }
  let ds: MetadataDataSource;
  beforeAll(async () => {
    // Metadata resolution is offline; no DB connection is opened.
    if (dataSourceOptions.type !== 'postgres') {
      throw new Error('CLI entity registry must use PostgreSQL');
    }
    ds = new MetadataDataSource({
      ...dataSourceOptions,
      type: 'postgres',
      entities: ENTITIES,
      migrations: [],
      synchronize: false,
    });
    await ds.prepareMetadata();
  });

  const metadataFor = (table: string) => {
    const md = ds.entityMetadatas.find(
      (m) => m.tableName === table,
    );
    if (!md) {
      throw new Error(
        `entity for table "${table}" is NOT registered in data-source ENTITIES`,
      );
    }
    return md;
  };

  const indexNames = (table: string): string[] =>
    metadataFor(table)
      .indices.map((i) => i.name)
      .filter((n): n is string => Boolean(n));

  afterAll(async () => {
    // No connection was ever opened; this only releases the metadata graph.
    ds.entityMetadatas.length = 0;
  });

  it('registers every entity module that owns an operations-platform table', () => {
    // Each entry is a table created by a migration whose entity used to be
    // missing from the registry.
    const required = [
      'organization',
      'organization_unit',
      'organization_member',
      'staff_invites',
      'permissions',
      'role_permissions',
      'user_devices',
      'doctors',
    ];
    const registered = new Set(
      ds.entityMetadatas.map((m) => m.tableName),
    );
    const missing = required.filter((t) => !registered.has(t));
    expect(missing).toEqual([]);
  });

  it('registers no duplicate entity class (a duplicate silently doubles the diff)', () => {
    const names = ENTITIES.map((e) => (e as { name: string }).name);
    const dupes = names.filter((n, i) => names.indexOf(n) !== i);
    expect(dupes).toEqual([]);
  });

  describe('integrity-critical partial unique indexes are declared on their entities', () => {
    const cases: Array<[string, string]> = [
      ['chat_conversations', 'UQ_support_one_open_case'],
      ['chat_messages', 'UQ_support_message_dedupe'],
      ['chat_messages', 'UQ_support_message_seq'],
      ['notifications', 'UQ_notification_idempotency_key'],
      // Stored lower-case: the migration wrote the identifier UNQUOTED, so
      // PostgreSQL folded it. Declaring it with capitals would create a second,
      // redundant index instead of matching the existing one.
      ['pharmacies', 'uq_pharmacies_organization'],
      ['reminder', 'UQ_reminder_active_entity'],
      ['reminder_occurrences', 'UQ_reminder_occurrence_due'],
    ];

    it.each(cases)(
      '%s declares %s',
      (table, index) => {
        expect(indexNames(table)).toContain(index);
      },
    );

    it('marks each of them UNIQUE — a non-unique declaration would not stop duplicates', () => {
      for (const [table, index] of cases) {
        const md = metadataFor(table);
        const im = md.indices.find((i) => i.name === index);
        expect(im).toBeDefined();
        // TypeORM exposes uniqueness as `isUnique` on IndexMetadata (there is
        // no `unique` property — asserting on one silently reads `undefined`).
        expect(im!.isUnique).toBe(true);
      }
    });

    it('keeps the partial predicate on the four indexes that need one', () => {
      const partials: Array<[string, string, string]> = [
        ['chat_conversations', 'UQ_support_one_open_case', 'deleted_at'],
        ['chat_messages', 'UQ_support_message_dedupe', 'dedupe_key'],
        ['chat_messages', 'UQ_support_message_seq', 'conversation_seq'],
        ['notifications', 'UQ_notification_idempotency_key', 'idempotency_key'],
      ];
      for (const [table, index, mustMention] of partials) {
        const md = metadataFor(table);
        const im = md.indices.find((i) => i.name === index);
        expect(im?.where).toBeTruthy();
        expect(im!.where).toContain(mustMention);
      }
    });
  });

  it('does not declare the pharmacy organisation index with folded-case drift', () => {
    // Guards the specific trap documented above: both spellings present means a
    // redundant duplicate index has been introduced.
    const names = indexNames('pharmacies');
    expect(names).toContain('uq_pharmacies_organization');
    expect(names).not.toContain('UQ_pharmacies_organization');
  });
});
