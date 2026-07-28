import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
  OneToMany,
} from 'typeorm';

import { RoutineBlock } from './routine-block.entity';
import { RoutineStatus } from '../../modules/routine/enums/routine-status.enum';

@Entity({ schema: 'routine', name: 'routines' })
@Index(['owner_user_id'])
@Index(['recipient_id'])
export class Routine {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  owner_user_id: string;

  @Column({ type: 'uuid' })
  recipient_id: string;

  @Column({ type: 'varchar', length: 150 })
  title: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({
    type: 'enum',
    enum: RoutineStatus,
    default: RoutineStatus.DRAFT,
  })
  status: RoutineStatus;

  @Column({ type: 'timestamptz', nullable: true })
  start_date: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  end_date: Date | null;

  @Column({ type: 'varchar', length: 50, default: 'UTC' })
  timezone: string;

  @Column({ type: 'boolean', default: false })
  is_template: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @OneToMany(() => RoutineBlock, (block) => block.routine)
  blocks: RoutineBlock[];
}
