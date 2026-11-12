import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../../../entities/auth/user.entity';
import { HealthConnectorStatus, HealthProvider } from '../health-provider.enum';

/**
 * One row per (account, provider): what the user asked to connect, which data
 * types they actually granted, and the last sync outcome.
 *
 * `granted_types` is reported BY the device, not inferred here — neither Health
 * Connect nor HealthKit can be queried from the server, and inventing a scope
 * list would make the settings screen a decoration.
 *
 * `requested_types` is kept separately so the UI can distinguish "you did not ask
 * for sleep" from "you asked and were denied", which is the difference between a
 * greyed-out row and a row with a "grant access" action.
 */
@Entity({ schema: 'health', name: 'health_connectors' })
@Unique('UQ_health_connectors_user_provider', ['user_id', 'provider'])
export class HealthConnector {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  connector_id: string;

  @Column({ type: 'uuid', name: 'user_id' })
  user_id: string;

  @Column({ type: 'varchar', length: 24 })
  provider: HealthProvider;

  @Column({
    type: 'varchar',
    length: 32,
    default: HealthConnectorStatus.DISCONNECTED,
  })
  status: HealthConnectorStatus;

  @Column({ type: 'jsonb', default: () => "'[]'", name: 'requested_types' })
  requested_types: string[];

  @Column({ type: 'jsonb', default: () => "'[]'", name: 'granted_types' })
  granted_types: string[];

  @Column({ type: 'timestamptz', nullable: true, name: 'last_sync_at' })
  last_sync_at: Date | null;

  @Column({ type: 'int', default: 0, name: 'observation_count' })
  observation_count: number;

  @Column({
    type: 'varchar',
    length: 64,
    nullable: true,
    name: 'last_error_code',
  })
  last_error_code: string | null;

  @Column({
    type: 'varchar',
    length: 24,
    nullable: true,
    name: 'device_timezone',
  })
  device_timezone: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;
}
