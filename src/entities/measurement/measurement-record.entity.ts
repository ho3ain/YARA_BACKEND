import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { MeasurementSource } from '../../modules/measurement/enums/measurement-source.enum';
import { User } from '../auth/user.entity';
import { Patient } from '../user-profiles/patient.entity';
import { MeasurementDefinition } from './measurement-definition.entity';
import { MeasurementPlan } from './measurement-plan.entity';
import { MeasurementRecordComponent } from './measurement-record-component.entity';
import { MeasurementUnit } from './measurement-unit.entity';

@Entity({ schema: 'measurement', name: 'records' })
@Index(['patient_id', 'recorded_at'])
@Index(['recorded_by_user_id'])
@Index(['measurement_definition_id'])
@Index(['measurement_plan_id'])
@Index(
  'UQ_measurement_record_legacy_source',
  ['legacy_source', 'legacy_source_id'],
  {
    unique: true,
    where: '"legacy_source_id" IS NOT NULL',
  },
)
export class MeasurementRecord {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', nullable: true })
  measurement_plan_id: string | null;

  @Column({ type: 'uuid' })
  measurement_definition_id: string;

  @Column({ type: 'uuid', nullable: true })
  patient_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  recorded_by_user_id: string | null;

  /** @deprecated Legacy actor field retained for backfill. */
  @Column({ type: 'uuid', nullable: true })
  owner_user_id: string | null;

  /** @deprecated MeasurementRecipient adapter retained for backfill. */
  @Column({ type: 'uuid', nullable: true })
  recipient_id: string | null;

  @Column({ type: 'timestamptz' })
  recorded_at: Date;

  @Column({ type: 'enum', enum: MeasurementSource })
  source: MeasurementSource;

  @Column({ type: 'varchar', length: 20 })
  entered_unit_code: string;

  @Column({ type: 'varchar', length: 20 })
  normalized_unit_code: string;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  legacy_source: string | null;

  @Column({ type: 'uuid', nullable: true })
  legacy_source_id: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @ManyToOne(() => MeasurementPlan, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'measurement_plan_id' })
  measurement_plan: MeasurementPlan | null;

  @ManyToOne(() => MeasurementDefinition, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'measurement_definition_id' })
  measurement_definition: MeasurementDefinition;

  @ManyToOne(() => Patient, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'recorded_by_user_id' })
  recorded_by: User | null;

  @ManyToOne(() => MeasurementUnit, { onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'entered_unit_code',
    referencedColumnName: 'code',
  })
  entered_unit: MeasurementUnit;

  @ManyToOne(() => MeasurementUnit, { onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'normalized_unit_code',
    referencedColumnName: 'code',
  })
  normalized_unit: MeasurementUnit;

  @OneToMany(() => MeasurementRecordComponent, (component) => component.record)
  components: MeasurementRecordComponent[];
}
