import { Entity, PrimaryColumn, Column, CreateDateColumn } from 'typeorm';

@Entity({ name: 'api_idempotency_keys', schema: 'public' })
export class ApiIdempotencyKey {
  @PrimaryColumn()
  key: string;

  @Column({ type: 'uuid' })
  user_id: string;

  @Column({ type: 'varchar', length: 255 })
  endpoint: string;

  @Column({ type: 'jsonb', nullable: true })
  response?: any;

  @CreateDateColumn()
  created_at: Date;
}
