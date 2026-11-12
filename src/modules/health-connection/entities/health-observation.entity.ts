import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  Unique,
} from 'typeorm';
import { HealthConnector } from './health-connector.entity';

/**
 * A single synced sample from a device health store.
 *
 * Rules that make this table trustworthy rather than a dump:
 *   - `recorded_at` is the *device-local instant the sample refers to* and
 *     `source_timezone` records the zone it was taken in. Sleep and blood
 *     pressure are meaningless without it (a night that starts at 23:30 crosses
 *     a day boundary in one zone and not in another), so both are required.
 *   - `native_id` + `connector_id` is UNIQUE and ingestion uses ON CONFLICT DO
 *     NOTHING, so a retry after a dropped response cannot double-count steps —
 *     the most common way these integrations lie about totals.
 *   - `payload` stays in the unit the store handed over (`source_unit`), and the
 *     app converts for display using the account's unit preference. Converting at
 *     write time would make the raw reading unrecoverable.
 */
@Entity({ schema: 'health', name: 'health_observations' })
@Unique('UQ_health_observations_connector_native', [
  'connector_id',
  'native_id',
])
@Index(['user_id', 'data_type', 'recorded_at'])
export class HealthObservation {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  observation_id: string;

  @Column({ type: 'uuid', name: 'user_id' })
  user_id: string;

  @Column({ type: 'uuid', name: 'connector_id' })
  connector_id: string;

  @Column({ type: 'varchar', length: 32, name: 'data_type' })
  data_type: string;

  @Column({ type: 'timestamptz', name: 'recorded_at' })
  recorded_at: Date;

  @Column({ type: 'varchar', length: 64, name: 'source_timezone' })
  source_timezone: string;

  /** Numbers/objects as delivered — never rewritten by a display conversion. */
  @Column({ type: 'jsonb' })
  payload: Record<string, unknown>;

  @Column({ type: 'varchar', length: 16, nullable: true, name: 'source_unit' })
  source_unit: string | null;

  /** Id from Health Connect / HealthKit, for idempotent re-ingestion. */
  @Column({ type: 'varchar', length: 190, name: 'native_id' })
  native_id: string;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @ManyToOne(() => HealthConnector, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'connector_id' })
  connector: HealthConnector;
}
