import { Entity, PrimaryColumn, Column, CreateDateColumn } from 'typeorm';

@Entity({ name: 'api_idempotency_keys', schema: 'public' })
export class ApiIdempotencyKey {
  @PrimaryColumn()
  key: string;

  /** Nullable for historical rows. New transactional domain entries carry
   * an authenticated owner; ownerless legacy entries must never be replayed.
   */
  @Column({ type: 'uuid', nullable: true })
  user_id: string | null;

  @Column({ type: 'varchar', length: 255 })
  endpoint: string;

  @Column({ type: 'jsonb', nullable: true })
  response?: any;

  @CreateDateColumn()
  created_at: Date;
}
