import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Topics and tags — the two taxonomy kinds the content platform owns.
 *
 * They are separate tables on purpose: a topic is a hierarchy the editorial
 * team curates (and that audience rules and diversity limits reference by id),
 * while a tag is a flat label. Nothing here is a free-text blob: a rule that
 * says "cardiology" must resolve to a row, so a typo cannot silently create a
 * second audience that matches nobody.
 */
@Entity({ schema: 'content', name: 'content_topic' })
@Index('UQ_content_topic_slug', ['slug'], { unique: true })
export class ContentTopic {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 120 })
  slug: string;

  @Column({ type: 'varchar', length: 200 })
  name: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  /** Self reference, so a topic tree can grow without a new table. */
  @Column({ type: 'uuid', nullable: true })
  parent_id: string | null;

  @ManyToOne(() => ContentTopic, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'parent_id' })
  parent: ContentTopic | null;

  /** System topics are seeded and cannot be deleted while in use. */
  @Column({ type: 'boolean', default: false })
  is_system: boolean;

  @Column({ type: 'boolean', default: true })
  enabled: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'content', name: 'content_tag' })
@Index('UQ_content_tag_slug', ['slug'], { unique: true })
export class ContentTag {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 120 })
  slug: string;

  @Column({ type: 'varchar', length: 200 })
  name: string;

  @Column({ type: 'boolean', default: true })
  enabled: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/**
 * Health goal and treatment stage taxonomies.
 *
 * These exist because the article side needs them (an article is *about*
 * managing a goal or *for* a stage), and both are admin-editable lists with ids
 * — not strings typed into a form.
 *
 * They are NOT an audience source on their own: there is no per-patient goal or
 * stage row in the current schema, so `HEALTH_GOAL` is refused as a targeting
 * fact (see `rules/audience-rule.validator.ts`), and `TREATMENT_STAGE` is
 * evaluated only through the documented derivation over medication plans.
 */
@Entity({ schema: 'content', name: 'content_health_goal' })
@Index('UQ_content_health_goal_code', ['code'], { unique: true })
export class ContentHealthGoal {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 80 })
  code: string;

  @Column({ type: 'varchar', length: 200 })
  name: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ type: 'boolean', default: true })
  enabled: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'content', name: 'content_treatment_stage' })
@Index('UQ_content_treatment_stage_code', ['code'], { unique: true })
export class ContentTreatmentStage {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Matches the codes produced by the derived stage projection. */
  @Column({ type: 'varchar', length: 40 })
  code: string;

  @Column({ type: 'varchar', length: 200 })
  name: string;

  /** Ordering along the care path: initiation → maintenance → tapering. */
  @Column({ type: 'int', default: 0 })
  sequence: number;

  @Column({ type: 'boolean', default: true })
  enabled: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}
