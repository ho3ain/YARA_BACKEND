import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

import { Medication } from '../../../entities/medication/medication.entity';
import { MedicalCondition } from '../../../entities/medication/medical-condition.entity';
import { Symptom } from '../../../entities/symptom/symptom.entity';
import { ContentArticle } from './content-article.entity';
import {
  ContentHealthGoal,
  ContentTag,
  ContentTopic,
  ContentTreatmentStage,
} from './content-taxonomy.entity';

/**
 * Article ↔ real-domain links.
 *
 * Every one of these points at an existing row in the domain that owns the
 * concept — `medication.medications`, `medication.medical_conditions`,
 * `symptom.symptoms` — and none of them duplicates the name. That is what makes
 * both the audience engine and the ranking engine work off ids that mean the
 * same thing on both sides of the system.
 *
 * `weight` lets editorial say "this article is mainly about medication X"
 * without inventing a new table per relation kind.
 */
abstract class ContentArticleLinkBase {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  article_id: string;

  @ManyToOne(() => ContentArticle, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'article_id' })
  article: ContentArticle;

  @Column({ type: 'float', default: 1 })
  weight: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

@Entity({ schema: 'content', name: 'content_article_topic' })
@Unique('UQ_content_article_topic', ['article_id', 'topic_id'])
@Index(['topic_id'])
export class ContentArticleTopic extends ContentArticleLinkBase {
  @Column({ type: 'uuid' })
  topic_id: string;

  @ManyToOne(() => ContentTopic, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'topic_id' })
  topic: ContentTopic;

  /** Primary topic is the one shown on the card; exactly one per article. */
  @Column({ type: 'boolean', default: false })
  is_primary: boolean;
}

@Entity({ schema: 'content', name: 'content_article_tag' })
@Unique('UQ_content_article_tag', ['article_id', 'tag_id'])
@Index(['tag_id'])
export class ContentArticleTag extends ContentArticleLinkBase {
  @Column({ type: 'uuid' })
  tag_id: string;

  @ManyToOne(() => ContentTag, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'tag_id' })
  tag: ContentTag;
}

@Entity({ schema: 'content', name: 'content_article_condition' })
@Unique('UQ_content_article_condition', ['article_id', 'condition_id'])
@Index(['condition_id'])
export class ContentArticleCondition extends ContentArticleLinkBase {
  @Column({ type: 'uuid' })
  condition_id: string;

  @ManyToOne(() => MedicalCondition, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'condition_id' })
  condition: MedicalCondition;
}

@Entity({ schema: 'content', name: 'content_article_symptom' })
@Unique('UQ_content_article_symptom', ['article_id', 'symptom_id'])
@Index(['symptom_id'])
export class ContentArticleSymptom extends ContentArticleLinkBase {
  @Column({ type: 'uuid' })
  symptom_id: string;

  @ManyToOne(() => Symptom, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'symptom_id' })
  symptom: Symptom;
}

@Entity({ schema: 'content', name: 'content_article_medication' })
@Unique('UQ_content_article_medication', ['article_id', 'medication_id'])
@Index(['medication_id'])
export class ContentArticleMedication extends ContentArticleLinkBase {
  @Column({ type: 'uuid' })
  medication_id: string;

  @ManyToOne(() => Medication, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'medication_id' })
  medication: Medication;
}

@Entity({ schema: 'content', name: 'content_article_health_goal' })
@Unique('UQ_content_article_health_goal', ['article_id', 'health_goal_id'])
export class ContentArticleHealthGoal extends ContentArticleLinkBase {
  @Column({ type: 'uuid' })
  health_goal_id: string;

  @ManyToOne(() => ContentHealthGoal, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'health_goal_id' })
  health_goal: ContentHealthGoal;
}

@Entity({ schema: 'content', name: 'content_article_treatment_stage' })
@Unique('UQ_content_article_treatment_stage', ['article_id', 'stage_id'])
export class ContentArticleTreatmentStage extends ContentArticleLinkBase {
  @Column({ type: 'uuid' })
  stage_id: string;

  @ManyToOne(() => ContentTreatmentStage, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'stage_id' })
  stage: ContentTreatmentStage;
}
