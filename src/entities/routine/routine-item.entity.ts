import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  Index,
} from 'typeorm';

import { RoutineBlock } from './routine-block.entity';
import { RoutineItemType } from '../../modules/routine/enums/routine-item-type.enum';
import { ScheduleType } from '../../modules/routine/enums/schedule-type.enum';

@Entity({ schema: 'routine', name: 'items' })
@Index(['block_id'])
@Index(['reference_id'])
export class RoutineItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  block_id: string;

  @ManyToOne(() => RoutineBlock, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'block_id' })
  block: RoutineBlock;

  @Column({
    type: 'enum',
    enum: RoutineItemType,
  })
  item_type: RoutineItemType;

  @Column({ type: 'uuid', nullable: true })
  reference_id: string | null;

  @Column({
    type: 'enum',
    enum: ScheduleType,
  })
  schedule_type: ScheduleType;

  @Column({ type: 'jsonb' })
  schedule_config: Record<string, any>;

  @Column({ type: 'int', nullable: true })
  duration_minutes: number | null;

  @Column({ type: 'text', nullable: true })
  instructions: string | null;

  @Column({ type: 'int', default: 0 })
  order_index: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}
