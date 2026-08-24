import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

import { RoutineBlock } from './routine-block.entity';
import { RoutineItemType } from '../../modules/routine/enums/routine-item-type.enum';
import { ScheduleType } from '../../modules/routine/enums/schedule-type.enum';

/**
 * RoutineItem.
 *
 * A RoutineItem belongs to one RoutineBlock. `reference_id` is a
 * polymorphic reference to a domain entity (medication, activity,
 * etc.). This column is intentionally raw (no FK) because the
 * referenced entity depends on `item_type`. Application code MUST
 * validate that `reference_id` corresponds to an existing entity
 * of the matching type before insert/update.
 */
@Entity({ schema: 'routine', name: 'items' })
@Index(['block_id'])
@Index(['reference_id'])
@Index(['item_type'])
export class RoutineItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', name: 'block_id' })
  block_id: string;

  @ManyToOne(() => RoutineBlock, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'block_id' })
  block: RoutineBlock;

  @Column({
    type: 'enum',
    enum: RoutineItemType,
    name: 'item_type',
  })
  item_type: RoutineItemType;

  @Column({ type: 'uuid', nullable: true, name: 'reference_id' })
  reference_id: string | null;

  @Column({
    type: 'enum',
    enum: ScheduleType,
    name: 'schedule_type',
  })
  schedule_type: ScheduleType;

  @Column({ type: 'jsonb', name: 'schedule_config' })
  schedule_config: Record<string, any>;

  @Column({ type: 'int', nullable: true, name: 'duration_minutes' })
  duration_minutes: number | null;

  @Column({ type: 'text', nullable: true })
  instructions: string | null;

  @Column({ type: 'int', default: 0, name: 'order_index' })
  order_index: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}
