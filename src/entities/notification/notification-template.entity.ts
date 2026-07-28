import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

@Entity({ schema: 'notification', name: 'notification_templates' })
@Index(['name'], { unique: true })
export class NotificationTemplate {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  template_id: string;

  @Column({ type: 'varchar', length: 100, unique: true, name: 'name' })
  name: string;

  @Column({ type: 'varchar', length: 255, name: 'subject' })
  subject: string;

  @Column({ type: 'text', name: 'body_template' })
  body_template: string;

  @Column({ type: 'varchar', array: true, name: 'channels' })
  channels: string[];

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;
}
