import { Entity, PrimaryColumn, Column, CreateDateColumn } from 'typeorm';

@Entity({ name: 'api_idempotency_keys', schema: 'public' })
export class ApiIdempotencyKey {
  @PrimaryColumn()
  key: string;

  /**
   * Nullable on purpose: the IdempotencyMiddleware runs BEFORE the JWT
   * guard, so it cannot always know the acting user. Anonymous/system
   * requests store NULL. (Storing a placeholder such as 'anonymous'
   * failed with an invalid-uuid error and silently disabled the whole
   * idempotency cache.)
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
