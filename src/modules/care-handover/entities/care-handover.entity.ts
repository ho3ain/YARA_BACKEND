import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export enum CareHandoverStatus {
  PENDING = 'pending',
  ACKNOWLEDGED = 'acknowledged',
  DECLINED = 'declined',
}

/**
 * Care Handover (user product spec §3.3 / frontend spec phase 4): a
 * structured transfer of care responsibility from one companion to another
 * for the same patient — a status summary plus the still-open actions. The
 * receiver must explicitly acknowledge; until then responsibility has NOT
 * moved. The patient can always see every handover on their record.
 */
@Entity({ name: 'care_handovers', schema: 'public' })
export class CareHandover {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', name: 'patient_id' })
  @Index()
  patient_id: string;

  @Column({ type: 'uuid', name: 'from_user_id' })
  from_user_id: string;

  @Column({ type: 'uuid', name: 'to_user_id' })
  to_user_id: string;

  @Column({ type: 'text', name: 'summary' })
  summary: string;

  @Column({ type: 'text', name: 'open_items', nullable: true })
  open_items: string | null;

  @Column({
    type: 'enum',
    enum: CareHandoverStatus,
    enumName: 'care_handover_status',
    default: CareHandoverStatus.PENDING,
  })
  status: CareHandoverStatus;

  @Column({ type: 'timestamptz', name: 'responded_at', nullable: true })
  responded_at: Date | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;
}
