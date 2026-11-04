import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  OneToMany,
  CreateDateColumn,
  Index,
  JoinColumn,
  Unique,
} from 'typeorm';

import { Routine } from './routine.entity';
import { RoutineItem } from './routine-item.entity';

/**
 * RoutineBlock.
 *
 * A RoutineBlock belongs to one Routine. CASCADE is acceptable
 * because a Block has no independent clinical value outside the
 * parent Routine.
 */
@Entity({ schema: 'routine', name: 'blocks' })
@Index(['routine_id'])
@Unique('UQ_routine_block_order', ['routine_id', 'order_index'])
export class RoutineBlock {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', name: 'routine_id' })
  routine_id: string;

  @ManyToOne(() => Routine, (routine) => routine.blocks, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'routine_id' })
  routine: Routine;

  @Column({ type: 'varchar', length: 100 })
  title: string;

  @Column({ type: 'int', default: 0 })
  order_index: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  /**
   * Items of this block. The scheduler (`RoutineSchedulerService`) joins
   * `block.items`; without this inverse side TypeORM rejects the join with
   * "Relation with property path items in entity was not found" and
   * `GET /routines/today` answered 500 for every caller.
   */
  @OneToMany(() => RoutineItem, (item) => item.block)
  items: RoutineItem[];
}
