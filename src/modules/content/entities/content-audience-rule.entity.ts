import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Who something is for (`INCLUDE`) and who it must never reach (`EXCLUDE`),
 * written as a structured rule tree instead of SQL.
 *
 * Both effects live in one table with a discriminator. Splitting exclusion into a
 * parallel table would mean two rule dialects to validate, and the whole point of
 * an exclusion is that it is evaluated by the same engine, in the same order,
 * with the same guarantees — plus a mandatory reason, because "do not show this
 * to patients on drug X" needs to be reviewable later.
 *
 * The owner is a (`subject_type`, `subject_id`) pair instead of an `article_id`
 * foreign key, because the audience engine is not a content feature: an article,
 * a campaign and (later) a notification or a segment all answer the same
 * question about the same facts. The cost of that generality is that the database
 * can no longer enforce that the subject exists, so the service does it on every
 * write (`assertSubjectExists`) and a dangling rule is a bug a test can catch.
 *
 * `rule` is a validated JSON tree (see `rules/audience-rule.types.ts`). A rule
 * that references ids which do not exist is refused before it is saved, so an
 * audience can never be silently empty because of a typo.
 */
export const CONTENT_AUDIENCE_SUBJECT_TYPES = [
  'CONTENT_ARTICLE',
  'CAMPAIGN',
] as const;
export type ContentAudienceSubjectType =
  (typeof CONTENT_AUDIENCE_SUBJECT_TYPES)[number];

@Entity({ schema: 'content', name: 'content_audience_rule' })
@Index(['subject_type', 'subject_id'])
@Index(['effect', 'enabled'])
export class ContentAudienceRule {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 24, default: 'CONTENT_ARTICLE' })
  subject_type: ContentAudienceSubjectType;

  /** id of the article or campaign that owns the rule. */
  @Column({ type: 'uuid' })
  subject_id: string;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ type: 'varchar', length: 16, default: 'INCLUDE' })
  effect: 'INCLUDE' | 'EXCLUDE';

  /** Why the exclusion exists; required when `effect` is EXCLUDE. */
  @Column({ type: 'varchar', length: 500, nullable: true })
  reason: string | null;

  @Column({ type: 'jsonb' })
  rule: Record<string, unknown>;

  /** Rules are evaluated in ascending priority; exclusions win on ties. */
  @Column({ type: 'int', default: 100 })
  priority: number;

  @Column({ type: 'boolean', default: true })
  enabled: boolean;

  /** When the tree last passed validation, and against which revision. */
  @Column({ type: 'timestamptz', nullable: true })
  validated_at: Date | null;

  @Column({ type: 'uuid', nullable: true })
  created_by_user_id: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}
