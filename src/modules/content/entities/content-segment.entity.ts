import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * A saved audience definition — the seed of a Segment Engine.
 *
 * Content and campaigns reference a segment instead of re-typing the same rule
 * tree, which is the difference between "targeting" as a shared capability and
 * targeting as an article feature copied somewhere else. The tree is the same
 * validated DSL the eligibility engine and the SQL compiler already use.
 *
 * `last_estimate_*` holds a snapshot, not a live number: it is written when an
 * admin asks for an estimate so the list view can show scale without running ten
 * aggregate queries per page load. `estimate` re-reads the real database.
 *
 * No segment stores, exports or lists members. There is no phone-number or
 * user-id export surface anywhere in this module.
 */
@Entity({ schema: 'content', name: 'content_segment' })
@Index('UQ_content_segment_slug', ['slug'], { unique: true })
@Index(['enabled'])
export class ContentSegment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 128 })
  slug: string;

  @Column({ type: 'varchar', length: 160 })
  name: string;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  description: string | null;

  /** Validated AND/OR/NOT tree over the supported facts — never SQL. */
  @Column({ type: 'jsonb' })
  rule: Record<string, unknown>;

  /** Why this segment exists, in one line: reviewed targeting needs a purpose. */
  @Column({ type: 'varchar', length: 300, nullable: true })
  purpose: string | null;

  @Column({ type: 'boolean', default: true })
  enabled: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  validated_at: Date | null;

  @Column({ type: 'int', nullable: true })
  last_estimate_count: number | null;

  @Column({ type: 'jsonb', nullable: true })
  last_estimate_breakdown: Record<string, unknown> | null;

  @Column({ type: 'timestamptz', nullable: true })
  last_estimate_at: Date | null;

  @Column({ type: 'uuid', nullable: true })
  created_by_user_id: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}
