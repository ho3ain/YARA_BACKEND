import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { ConnectionStatus } from '../enums/connection-status.enum';
import { ConnectionType } from '../enums/connection-type.enum';

/**
 * Connection — Generic, post-accept relationship.
 *
 * Architecture:
 *   - requester_person_id: who created the original ConnectionRequest
 *     (the Patient who wants a Caregiver to have access)
 *   - acceptor_account_id: who accepted the request (the Caregiver's account)
 *   - acceptor_person_id: the Caregiver's person profile id
 *   - target_person_id: whose data is accessible (typically = requester_person_id)
 *
 * This entity is GENERIC and supersedes PatientCaregiver for new code paths.
 * Legacy PatientCaregiver continues to work for V1.0.0-frozen clients.
 *
 * Indexes:
 *   - target_person_id + status: "who has access to me?"
 *   - acceptor_account_id + status: "my accepted connections"
 *   - pharmacy_id + status: "this pharmacy's connections" (PHARMACY type only)
 *
 * PHARMACY connections (Pharmacy Phase-1): `pharmacy_id` pins the connection
 * to the accepting pharmacist's ACTIVE membership pharmacy (resolved via the
 * canonical PharmacistContextService path at accept time). It is NULL for all
 * other connection types — additive, backward-safe, no data rewrite.
 */
@Entity('connections')
@Index('IX_connection_target', ['target_person_id', 'status'])
@Index('IX_connection_acceptor', ['acceptor_account_id', 'status'])
@Index('IX_connection_requester', ['requester_person_id', 'status'])
@Index('IX_connection_pharmacy', ['pharmacy_id', 'status'])
export class Connection {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column('uuid', { name: 'requester_person_id' })
  requester_person_id!: string;

  @Column('uuid', { name: 'acceptor_account_id' })
  acceptor_account_id!: string;

  @Column('uuid', { name: 'acceptor_person_id' })
  acceptor_person_id!: string;

  @Column('uuid', { name: 'target_person_id' })
  target_person_id!: string;

  @Column('varchar', { length: 50 })
  connection_type!: ConnectionType;

  /**
   * PHARMACY-type connections only: the accepting pharmacist's membership
   * pharmacy (tenant isolation anchor). NULL for every other type.
   */
  @Column('uuid', { name: 'pharmacy_id', nullable: true })
  pharmacy_id!: string | null;

  @Column('simple-array')
  permissions!: string[];

  @Column('varchar', { length: 20, default: 'active' })
  status!: ConnectionStatus;

  @CreateDateColumn({ name: 'created_at' })
  created_at!: Date;

  @Column('timestamptz', { name: 'revoked_at', nullable: true })
  revoked_at!: Date | null;
}
