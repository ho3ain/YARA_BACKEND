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

import { ContentArticle } from './content-article.entity';
import { ContentSegment } from './content-segment.entity';
import { ContentAction } from './content-action.entity';
import {
  ContentCampaignChannel,
  ContentCampaignPlacement,
  ContentCampaignStatus,
} from '../enums/content-campaign.enum';

/**
 * A campaign: an audience, a piece of content, a placement and a window.
 *
 * This is the foundation only, and the shape shows it. The fields that a real
 * delivery system would need (`sent_count`, `provider`, `template_id`, `cost`)
 * are absent because nothing here sends anything — a campaign becomes visible in
 * the app because `GET /content/campaigns/for-me` answers with it, and it stops
 * being visible when the window closes. Counting impressions is real
 * (`content_interaction.campaign_id`), promising "delivered to 4,102 users" is
 * not.
 *
 * `start_at`/`end_at` drive the activation sweep, which moves rows between
 * states through the same service the admin API uses — so a campaign with an
 * undefined audience or an unpublished article never becomes `ACTIVE`, whether
 * the request came from a person or from the clock.
 */
@Entity({ schema: 'content', name: 'content_campaign' })
@Index('UQ_content_campaign_slug', ['slug'], { unique: true })
@Index(['status', 'start_at'])
@Index(['placement', 'status'])
export class ContentCampaign {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 128 })
  slug: string;

  @Column({ type: 'varchar', length: 160 })
  name: string;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  description: string | null;

  @Column({
    type: 'varchar',
    length: 16,
    default: ContentCampaignStatus.DRAFT,
  })
  status: ContentCampaignStatus;

  @Column({ type: 'varchar', length: 24 })
  placement: ContentCampaignPlacement;

  @Column({
    type: 'varchar',
    length: 16,
    default: ContentCampaignChannel.IN_APP,
  })
  channel: ContentCampaignChannel;

  /** The content the campaign points a reader at. Optional: a campaign can be
   *  an audience-wide notice with no article, and the gate checks the
   *  combination rather than assuming one. */
  @Column({ type: 'uuid', nullable: true })
  article_id: string | null;

  @ManyToOne(() => ContentArticle, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'article_id' })
  article: ContentArticle | null;

  /**
   * The button under the teaser, from the same action catalogue the article slots
   * use. It is a *catalogue reference*, not an inline label: the copy lives in
   * the app, and the backend only ever answers "this action, resolved for you".
   */
  @Column({ type: 'uuid', nullable: true })
  cta_action_id: string | null;

  @ManyToOne(() => ContentAction, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'cta_action_id' })
  cta_action: ContentAction | null;

  /** Reusable audience definition; a campaign may also carry its own rules. */
  @Column({ type: 'uuid', nullable: true })
  segment_id: string | null;

  @ManyToOne(() => ContentSegment, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'segment_id' })
  segment: ContentSegment | null;

  @Column({ type: 'timestamptz', nullable: true })
  start_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  end_at: Date | null;

  @Column({ type: 'varchar', length: 64, default: 'Asia/Tehran' })
  timezone: string;

  /** How many times one reader may be shown this campaign per day. */
  @Column({ type: 'int', default: 1 })
  impression_cap_per_user_daily: number;

  @Column({ type: 'timestamptz', nullable: true })
  activated_at: Date | null;

  @Column({ type: 'uuid', nullable: true })
  activated_by_user_id: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  paused_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  completed_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  canceled_at: Date | null;

  /** Why the campaign exists / what it should change; required to activate. */
  @Column({ type: 'varchar', length: 300, nullable: true })
  objective: string | null;

  @Column({ type: 'text', nullable: true })
  status_note: string | null;

  @Column({ type: 'int', default: 1 })
  revision: number;

  @Column({ type: 'uuid', nullable: true })
  created_by_user_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  scheduled_by_user_id: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}
