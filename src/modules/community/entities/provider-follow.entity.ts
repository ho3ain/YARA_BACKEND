import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Unique,
} from 'typeorm';

@Entity({ schema: 'community', name: 'provider_follows' })
@Unique(['provider_user_id', 'follower_user_id'])
export class ProviderFollowEntity {
  @PrimaryGeneratedColumn('uuid')
  follow_id!: string;

  @Column({ type: 'uuid' })
  provider_user_id!: string;

  @Column({ type: 'uuid' })
  follower_user_id!: string;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;
}
