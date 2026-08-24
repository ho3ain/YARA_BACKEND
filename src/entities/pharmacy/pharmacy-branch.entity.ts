import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { Pharmacy } from './pharmacy.entity';

/**
 * PharmacyBranch.
 *
 * PHA-003: A branch is owned by exactly one Pharmacy. The pharmacy_id
 * FK is required. Cross-branch queries must respect the parent
 * pharmacy scope.
 */
@Entity({ schema: 'pharmacy', name: 'pharmacy_branches' })
@Index(['pharmacy_id'])
export class PharmacyBranch {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  branch_id: string;

  @Column({ type: 'uuid', name: 'pharmacy_id' })
  pharmacy_id: string;

  @Column({ type: 'varchar', length: 255, name: 'branch_name' })
  branch_name: string;

  @Column({ type: 'text', nullable: true, name: 'address' })
  address: string | null;

  @Column({ type: 'varchar', length: 20, nullable: true, name: 'phone_number' })
  phone_number: string | null;

  @Column({
    type: 'decimal',
    precision: 9,
    scale: 6,
    nullable: true,
    name: 'latitude',
  })
  latitude: string | null;

  @Column({
    type: 'decimal',
    precision: 9,
    scale: 6,
    nullable: true,
    name: 'longitude',
  })
  longitude: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;

  @ManyToOne(() => Pharmacy, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'pharmacy_id' })
  pharmacy: Pharmacy;
}
