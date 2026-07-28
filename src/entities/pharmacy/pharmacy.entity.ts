import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
  OneToMany,
  ManyToOne,
  JoinColumn,
} from 'typeorm';

import { Pharmacist } from '../user-profiles/pharmacist.entity';
import { Prescription } from '../prescription/prescription.entity';
import { RefillRequest } from '../medication/refill-request.entity';

@Entity({ schema: 'pharmacy', name: 'pharmacies' })
@Index(['name'])
@Index(['license_number'])
@Index(['owner_id'])
export class Pharmacy {
  @PrimaryGeneratedColumn('uuid', {
    name: 'pharmacy_id',
  })
  pharmacy_id: string;

  @Column({
    type: 'uuid',
    nullable: false,
  })
  owner_id: string;

  @ManyToOne(() => Pharmacist, {
    onDelete: 'RESTRICT',
    nullable: false,
  })
  @JoinColumn({ name: 'owner_id', referencedColumnName: 'user_id' })
  owner: Pharmacist;

  @Column({
    type: 'varchar',
    length: 255,
  })
  name: string;

  @Column({
    type: 'text',
    nullable: true,
  })
  address: string | null;

  @Column({
    type: 'varchar',
    length: 20,
    nullable: true,
  })
  phone_number: string | null;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  email: string | null;

  @Column({
    type: 'decimal',
    precision: 9,
    scale: 6,
    nullable: true,
  })
  latitude: string | null;

  @Column({
    type: 'decimal',
    precision: 9,
    scale: 6,
    nullable: true,
  })
  longitude: string | null;

  @Column({
    type: 'varchar',
    length: 100,
    unique: true,
  })
  license_number: string;

  @Column({
    type: 'boolean',
    default: true,
  })
  is_active: boolean;

  @CreateDateColumn({
    type: 'timestamptz',
  })
  created_at: Date;

  @UpdateDateColumn({
    type: 'timestamptz',
  })
  updated_at: Date;

  // -------------------------
  // RELATIONS
  // -------------------------

  @OneToMany(() => Prescription, (prescription) => prescription.pharmacy)
  prescriptions: Prescription[];

  @OneToMany(() => RefillRequest, (refillRequest) => refillRequest.pharmacy)
  refill_requests: RefillRequest[];
}
