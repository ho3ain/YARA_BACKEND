import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
} from 'typeorm';

@Entity({
  schema: 'routine',
  name: 'tasks',
})
export class RoutineTask {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  routine_id: string;

  @Column()
  block_id: string;

  @Column()
  item_id: string;

  @Column()
  owner_user_id: string;

  @Column()
  recipient_id: string;

  @Column({
    type: 'timestamptz',
  })
  scheduled_at: Date;

  @Column({
    default: 'pending',
  })
  status: 'pending' | 'completed' | 'missed' | 'skipped';

  @Column({
    nullable: true,
  })
  completed_at: Date;

  @CreateDateColumn()
  created_at: Date;
}
