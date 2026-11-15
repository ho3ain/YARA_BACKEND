import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
} from 'typeorm';

@Entity({ schema: 'community', name: 'community_post_revisions' })
export class CommunityPostRevisionEntity {
  @PrimaryGeneratedColumn('uuid')
  revision_id!: string;

  @Column({ type: 'uuid' })
  post_id!: string;

  @Column({ type: 'uuid' })
  author_user_id!: string;

  @Column({ type: 'varchar', length: 300, nullable: true })
  title!: string | null;

  @Column({ type: 'text' })
  body!: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  edit_summary!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;
}
