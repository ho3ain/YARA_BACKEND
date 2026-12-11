import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { ConnectionStatus } from '../enums/connection-status.enum';
import { ConnectionType } from '../enums/connection-type.enum';

/**
 * Connection — Generic, post-accept relationship.
 * Single Source of Truth for all patient↔caregiver and related relationships.
 *
 * Architecture:
 *   - requester_person_id: who created the original ConnectionRequest
 *     (the Patient who wants access granted)
 *   - acceptor_account_id: who accepted the request (their user account)
 *   - acceptor_person_id: the acceptor's person profile id
 *   - target_person_id: whose data is accessible (typically = requester_person_id)
 *
 * Actor/Subject distinction:
 *   - Subject (patient whose data is accessed) = target_person_id
 *   - Actor (caregiver/doctor/pharmacist) = acceptor_person_id (via acceptor_account_id)
 *
 * This entity supersedes PatientCaregiver for all new code paths.
 * Legacy PatientCaregiver continues to work for V1.0.0-frozen clients.
 *
 * Indexes:
 *   - target_person_id + status: "who has access to me?"
 *   - acceptor_account_id + status: "my accepted connections"
 *   - pharmacy_id + status: "this pharmacy's connections" (PHARMACY type only)
 *   - expires_at: for relationship expiration cleanup
 *
 * PHARMACY connections (Pharmacy Phase-1): `pharmacy_id` pins the connection
 * to the accepting pharmacist's ACTIVE membership pharmacy.
 */
@Entity('connections')
@Index('IX_connection_target', ['target_person_id', 'status'])
@Index('IX_connection_acceptor', ['acceptor_account_id', 'status'])
@Index('IX_connection_requester', ['requester_person_id', 'status'])
@Index('IX_connection_pharmacy', ['pharmacy_id', 'status'])
@Index('IX_connection_expires', ['expires_at'])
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
   * Relationship type hint for UI/display purposes.
   * e.g. 'supporter', 'care_assistant', 'authorized_rep', 'family_member'.
   * Not an authorization boundary — permissions are in the `permissions` array.
   */
  @Column('varchar', { length: 50, nullable: true, name: 'relationship_type' })
  relationship_type!: string | null;

  /**
   * PHARMACY-type connections only: the accepting pharmacist's membership
   * pharmacy (tenant isolation anchor). NULL for every other type.
   */
  @Column('uuid', { name: 'pharmacy_id', nullable: true })
  pharmacy_id!: string | null;

  @Column('simple-array')
  permissions!: string[];

  /** Optional user-defined alias/nickname for this connection (e.g. «مادر»، «همسر»). */
  @Column('varchar', { length: 100, nullable: true, name: 'custom_alias' })
  custom_alias!: string | null;

  /** Optional appearance theme color ID matching medication appearance colors. */
  @Column('varchar', { length: 50, nullable: true, name: 'theme_color' })
  theme_color!: string | null;

  @Column('varchar', { length: 20, default: 'active' })
  status!: ConnectionStatus;

  /**
   * Relationship expiration. NULL = indefinite (no expiry).
   * When set and past, the connection is treated as expired for authorization.
   */
  @Column('timestamptz', { name: 'expires_at', nullable: true })
  expires_at!: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  created_at!: Date;

  /** Revision is updated in the database whenever this relationship changes. */
  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at!: Date;

  @Column('timestamptz', { name: 'revoked_at', nullable: true })
  revoked_at!: Date | null;

  /**
   * Returns true if the connection is currently active (not revoked, not expired).
   */
  isActive(): boolean {
    if (this.status !== ConnectionStatus.ACTIVE) return false;
    if (this.revoked_at) return false;
    if (this.expires_at && this.expires_at <= new Date()) return false;
    return true;
  }
}
