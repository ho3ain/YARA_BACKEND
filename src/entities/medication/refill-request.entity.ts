import {
  Column,
  CreateDateColumn,
  Entity,
  ManyToOne,
  JoinColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

import { PatientMedication } from './patient-medication.entity';
import { Pharmacy } from '../pharmacy/pharmacy.entity';

export type RefillRequestStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'FULFILLED';

@Entity({ schema: 'pharmacy', name: 'refill_requests' })
@Index(['patient_id'])
@Index(['patient_medication_id'])
@Index(['pharmacy_id'])
@Index(['status'])
export class RefillRequest {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  patient_id: string;

  @Column('uuid')
  patient_medication_id: string;

  // ✅ اجباری برای امنیت و مالکیت داروخانه
  @Column('uuid')
  pharmacy_id: string | null;

  @Column({
    type: 'varchar',
    length: 16,
    default: 'PENDING',
  })
  status: RefillRequestStatus;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;

  // -------------------------
  // RELATIONS
  // -------------------------

  @ManyToOne(() => PatientMedication, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'patient_medication_id' })
  patientMedication: PatientMedication;

  @ManyToOne(() => Pharmacy, (pharmacy) => pharmacy.refill_requests, {
    onDelete: 'RESTRICT',
  })
  @JoinColumn({ name: 'pharmacy_id' })
  pharmacy: Pharmacy;
}
