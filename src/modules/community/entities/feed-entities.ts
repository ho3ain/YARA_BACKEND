import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

const S = 'community';

export enum PublisherStatus {
  NOT_REQUESTED = 'NOT_REQUESTED',
  REQUESTED = 'REQUESTED',
  UNDER_REVIEW = 'UNDER_REVIEW',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
  SUSPENDED = 'SUSPENDED',
  REVOKED = 'REVOKED',
}

export enum HashtagStatus {
  ACTIVE = 'ACTIVE',
  INACTIVE = 'INACTIVE',
  MERGED = 'MERGED',
  PENDING_REVIEW = 'PENDING_REVIEW',
}

export enum FeedFeedbackType {
  NOT_INTERESTED = 'NOT_INTERESTED',
  HIDE = 'HIDE',
  REPORT = 'REPORT',
}

/**
 * Hashtag Entity: primary topic taxonomy with normalization, aliases, and discovery metrics.
 */
@Entity({ schema: S, name: 'hashtags' })
@Index('UQ_hashtags_canonical', ['canonical_name'], { unique: true })
@Index('IX_hashtags_normalized', ['normalized_name'])
@Index('IX_hashtags_trending', ['status', 'trending_score'])
export class HashtagEntity {
  @PrimaryGeneratedColumn('uuid')
  hashtag_id!: string;

  @Column({ type: 'varchar', length: 100, unique: true })
  canonical_name!: string;

  @Column({ type: 'varchar', length: 100 })
  normalized_name!: string;

  @Column({ type: 'varchar', length: 120 })
  display_name!: string;

  @Column({ type: 'varchar', length: 120, unique: true })
  slug!: string;

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  aliases!: string[];

  @Column({ type: 'varchar', length: 10, default: 'fa' })
  language!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ type: 'varchar', length: 30, default: HashtagStatus.ACTIVE })
  status!: HashtagStatus;

  @Column({ type: 'varchar', length: 30, default: 'PUBLIC' })
  visibility!: string;

  @Column({ type: 'int', default: 0 })
  usage_count!: number;

  @Column({ type: 'int', default: 0 })
  follower_count!: number;

  @Column({ type: 'float', default: 0 })
  trending_score!: number;

  @Column({ type: 'boolean', default: false })
  is_featured!: boolean;

  @Column({ type: 'uuid', nullable: true })
  created_by!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at!: Date;
}

/**
 * User Hashtag Follows.
 */
@Entity({ schema: S, name: 'user_hashtag_follows' })
@Index('UQ_user_hashtag_follow', ['user_id', 'hashtag_id'], { unique: true })
export class UserHashtagFollowEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid' })
  user_id!: string;

  @Column({ type: 'uuid' })
  hashtag_id!: string;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;
}

/**
 * Publisher Permission Entity: gates authoring and publishing in Community Feed V1.
 */
@Entity({ schema: S, name: 'publisher_permissions' })
@Index('UQ_publisher_permissions_user', ['user_id'], { unique: true })
export class PublisherPermissionEntity {
  @PrimaryGeneratedColumn('uuid')
  permission_id!: string;

  @Column({ type: 'uuid', unique: true })
  user_id!: string;

  @Column({ type: 'varchar', length: 30, default: PublisherStatus.NOT_REQUESTED })
  status!: PublisherStatus;

  @Column({ type: 'boolean', default: false })
  requires_pre_publication_approval!: boolean;

  @Column({ type: 'text', nullable: true })
  application_notes!: string | null;

  @Column({ type: 'text', nullable: true })
  decision_reason!: string | null;

  @Column({ type: 'uuid', nullable: true })
  decided_by!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  decided_at!: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at!: Date;
}

/**
 * Publisher Eligibility Approval Audit History.
 */
@Entity({ schema: S, name: 'publisher_approval_history' })
export class PublisherApprovalHistoryEntity {
  @PrimaryGeneratedColumn('uuid')
  history_id!: string;

  @Column({ type: 'uuid' })
  user_id!: string;

  @Column({ type: 'varchar', length: 30 })
  action!: string; // REQUEST, APPROVE, REJECT, SUSPEND, REVOKE, PRE_PUB_TOGGLE

  @Column({ type: 'varchar', length: 30 })
  previous_status!: string;

  @Column({ type: 'varchar', length: 30 })
  new_status!: string;

  @Column({ type: 'text', nullable: true })
  reason!: string | null;

  @Column({ type: 'uuid', nullable: true })
  actor_user_id!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;
}

/**
 * User Feed Preferences & Onboarding State.
 */
@Entity({ schema: S, name: 'user_feed_preferences' })
@Index('UQ_user_feed_preferences_user', ['user_id'], { unique: true })
export class FeedPreferenceEntity {
  @PrimaryGeneratedColumn('uuid')
  preference_id!: string;

  @Column({ type: 'uuid', unique: true })
  user_id!: string;

  @Column({ type: 'boolean', default: false })
  onboarding_completed!: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  onboarding_completed_at!: Date | null;

  @Column({ type: 'boolean', default: true })
  personalization_enabled!: boolean;

  @Column({ type: 'text', array: true, default: () => "'{text,image,poll,article}'" })
  preferred_content_types!: string[];

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at!: Date;
}

/**
 * User Feed Feedback (Hide, Not Interested, Report).
 */
@Entity({ schema: S, name: 'user_feed_feedback' })
@Index('IX_user_feed_feedback_user_post', ['user_id', 'post_id'])
export class FeedFeedbackEntity {
  @PrimaryGeneratedColumn('uuid')
  feedback_id!: string;

  @Column({ type: 'uuid' })
  user_id!: string;

  @Column({ type: 'uuid' })
  post_id!: string;

  @Column({ type: 'uuid', nullable: true })
  author_user_id!: string | null;

  @Column({ type: 'varchar', length: 30 })
  feedback_type!: FeedFeedbackType;

  @Column({ type: 'text', nullable: true })
  reason!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;
}

/**
 * Ranking Algorithm Configuration (Versioned & Rollback-capable).
 */
@Entity({ schema: S, name: 'feed_ranking_configs' })
@Index('IX_feed_ranking_configs_version', ['version'])
export class FeedRankingConfigEntity {
  @PrimaryGeneratedColumn('uuid')
  config_id!: string;

  @Column({ type: 'int', default: 1 })
  version!: number;

  @Column({ type: 'boolean', default: true })
  is_active!: boolean;

  @Column({ type: 'float', default: 0.30 })
  interest_relevance_weight!: number;

  @Column({ type: 'float', default: 0.20 })
  following_relevance_weight!: number;

  @Column({ type: 'float', default: 0.15 })
  recency_weight!: number;

  @Column({ type: 'float', default: 0.15 })
  engagement_quality_weight!: number;

  @Column({ type: 'float', default: 0.10 })
  content_quality_weight!: number;

  @Column({ type: 'float', default: 0.10 })
  exploration_weight!: number;

  @Column({ type: 'float', default: 48.0 })
  time_decay_half_life_hours!: number;

  @Column({ type: 'int', default: 2 })
  author_diversity_limit!: number;

  @Column({ type: 'int', default: 3 })
  topic_diversity_limit!: number;

  @Column({ type: 'float', default: 0.10 })
  exploration_ratio!: number;

  @Column({ type: 'uuid', nullable: true })
  created_by!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;
}

/**
 * Deduplicated Feed Impression & Reading Signals.
 */
@Entity({ schema: S, name: 'feed_impressions' })
@Index('IX_feed_impressions_post', ['post_id', 'created_at'])
export class FeedImpressionEntity {
  @PrimaryGeneratedColumn('uuid')
  impression_id!: string;

  @Column({ type: 'uuid' })
  post_id!: string;

  @Column({ type: 'uuid', nullable: true })
  user_id!: string | null;

  @Column({ type: 'varchar', length: 50, default: 'for_you' })
  feed_tab!: string;

  @Column({ type: 'int', default: 0 })
  read_duration_seconds!: number;

  @Column({ type: 'boolean', default: false })
  is_engaged!: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;
}

/**
 * Community Topic Entity: Master Healthcare Taxonomy (L0-L4)
 */
@Entity({ schema: S, name: 'community_topics' })
@Index('IX_topics_code', ['code'], { unique: true })
@Index('IX_topics_parent_id', ['parent_id'])
@Index('IX_topics_slug', ['slug'], { unique: true })
@Index('IX_topics_level_group', ['level', 'ui_group_key'])
@Index('IX_topics_dimension', ['dimension_type', 'is_commercial_prohibited'])
export class CommunityTopicEntity {
  @PrimaryGeneratedColumn('uuid')
  topic_id!: string;

  @Column({ type: 'varchar', length: 50, nullable: true, unique: true })
  code!: string | null;

  @Column({ type: 'varchar', length: 10, default: 'L0' })
  level!: string;

  @Column({ type: 'varchar', length: 50, default: 'DAILY_HEALTH' })
  ui_group_key!: string;

  @Column({ type: 'varchar', length: 40, default: 'HEALTH_DOMAIN' })
  dimension_type!: string;

  @Column({ type: 'uuid', nullable: true })
  parent_id!: string | null;

  @Column({ type: 'varchar', length: 150 })
  name!: string;

  @Column({ type: 'varchar', length: 150, unique: true })
  slug!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  short_description!: string | null;

  @Column({ type: 'jsonb', default: {} })
  translations!: Record<string, any>;

  @Column({ type: 'text', array: true, default: '{}' })
  aliases!: string[];

  @Column({ type: 'text', array: true, default: '{}' })
  synonyms!: string[];

  @Column({ type: 'text', array: true, default: '{}' })
  search_keywords!: string[];

  @Column({ type: 'varchar', length: 100, nullable: true })
  icon!: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  image!: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  cover_image!: string | null;

  @Column({ type: 'varchar', length: 30, default: 'ACTIVE' })
  status!: string;

  @Column({ type: 'boolean', default: false })
  is_featured!: boolean;

  @Column({ type: 'boolean', default: true })
  show_in_onboarding!: boolean;

  @Column({ type: 'boolean', default: true })
  show_in_explore!: boolean;

  @Column({ type: 'boolean', default: true })
  is_service_linkable!: boolean;

  @Column({ type: 'boolean', default: true })
  is_content_taggable!: boolean;

  @Column({ type: 'boolean', default: false })
  is_commercial_prohibited!: boolean;

  @Column({ type: 'int', default: 0 })
  display_order!: number;

  @Column({ type: 'varchar', length: 30, default: 'GENERAL' })
  safety_level!: string;

  @Column({ type: 'int', default: 0 })
  subtopics_count!: number;

  @Column({ type: 'int', default: 0 })
  posts_count!: number;

  @Column({ type: 'int', default: 0 })
  followers_count!: number;

  @Column({ type: 'uuid', nullable: true })
  canonical_topic_id!: string | null;

  @Column({ type: 'jsonb', default: {} })
  metadata!: Record<string, any>;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at!: Date;
}

/**
 * Community Topic Business Linkage Entity:
 * Multi-axial connections to Services, Provider Qualifications, Landing Pages, Campaigns, and Cross-Domains
 */
@Entity({ schema: S, name: 'community_topic_business_linkages' })
@Index('IX_topic_linkages_topic_type', ['topic_id', 'linkage_type'])
@Index('IX_topic_linkages_target', ['target_entity_type', 'target_entity_id'])
export class CommunityTopicBusinessLinkageEntity {
  @PrimaryGeneratedColumn('uuid')
  linkage_id!: string;

  @Column({ type: 'uuid' })
  topic_id!: string;

  @Column({ type: 'varchar', length: 50 })
  linkage_type!: string;

  @Column({ type: 'varchar', length: 50 })
  target_entity_type!: string;

  @Column({ type: 'varchar', length: 100 })
  target_entity_id!: string;

  @Column({ type: 'varchar', length: 200, nullable: true })
  target_entity_name!: string | null;

  @Column({ type: 'boolean', default: false })
  is_sensitive_firewalled!: boolean;

  @Column({ type: 'jsonb', default: {} })
  metadata!: Record<string, any>;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;
}

export const COMMUNITY_FEED_ENTITIES = [
  HashtagEntity,
  UserHashtagFollowEntity,
  PublisherPermissionEntity,
  PublisherApprovalHistoryEntity,
  FeedPreferenceEntity,
  FeedFeedbackEntity,
  FeedRankingConfigEntity,
  FeedImpressionEntity,
  CommunityTopicEntity,
  CommunityTopicBusinessLinkageEntity,
];
