import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  OneToMany,
  JoinColumn,
  Index,
} from 'typeorm';

import { Pharmacy } from '../pharmacy/pharmacy.entity';
import { Patient } from '../user-profiles/patient.entity';
import { Pharmacist } from '../user-profiles/pharmacist.entity';
import { PrescriptionItem } from './prescription-item.entity';
import { RefillRequest } from '../medication/refill-request.entity';

export type PrescriptionStatus =
  | 'PENDING'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'CONVERTED'
  | 'CANCELLED';

@Entity({ schema: 'prescription', name: 'prescriptions' })
@Index(['pharmacy_id'])
@Index(['pharmacist_id'])
@Index(['patient_id'])
@Index(['prescription_date'])
@Index(['status'])
export class Prescription {
  @PrimaryGeneratedColumn('uuid', { name: 'prescription_id' })
  prescription_id: string;

  @Column({ type: 'uuid', name: 'pharmacy_id' })
  pharmacy_id: string;

  @Column({ type: 'uuid', name: 'pharmacist_id', nullable: true })
  pharmacist_id: string | null;

  @Column({ type: 'uuid', name: 'patient_id' })
  patient_id: string;

  @Column({
    type: 'varchar',
    length: 200,
    nullable: true,
    name: 'doctor_name',
  })
  doctor_name: string | null;

  @Column({
    type: 'varchar',
    length: 100,
    nullable: true,
    name: 'doctor_license',
  })
  doctor_license: string | null;

  @Column({ type: 'date', name: 'prescription_date' })
  prescription_date: Date;

  @Column({ type: 'text', nullable: true, name: 'notes' })
  notes: string | null;

  @Column({
    type: 'varchar',
    length: 50,
    default: 'PENDING',
    name: 'status',
  })
  status: PrescriptionStatus;

  @Column({ type: 'uuid', name: 'refill_request_id', nullable: true })
  refill_request_id: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;

  // -------------------------
  // RELATIONS
  // -------------------------

  @ManyToOne(() => Pharmacy, (pharmacy) => pharmacy.prescriptions, {
    onDelete: 'RESTRICT',
  })
  @JoinColumn({
    name: 'pharmacy_id',
    referencedColumnName: 'pharmacy_id',
  })
  pharmacy: Pharmacy;

  @ManyToOne(() => Pharmacist, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({
    name: 'pharmacist_id',
    referencedColumnName: 'pharmacist_id',
  })
  pharmacist: Pharmacist | null;

  @ManyToOne(() => Patient, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'patient_id',
    referencedColumnName: 'patient_id',
  })
  patient: Patient;

  @ManyToOne(() => RefillRequest, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({
    name: 'refill_request_id',
    referencedColumnName: 'id',
  })
  refill_request: RefillRequest | null;

  @OneToMany(() => PrescriptionItem, (item) => item.prescription, {
    cascade: false,
  })
  items: PrescriptionItem[];
}
