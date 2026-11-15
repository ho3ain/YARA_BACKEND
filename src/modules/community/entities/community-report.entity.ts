import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import {
  ReportTargetType,
  ViolationCategory,
  ReportStatus,
} from '../constants/community.constants';

@Entity({ schema: 'community', name: 'community_reports' })
export class CommunityReportEntity {
  @PrimaryGeneratedColumn('uuid')
  report_id!: string;

  @Column({ type: 'uuid' })
  reporter_user_id!: string;

  @Column({ type: 'uuid' })
  community_id!: string;

  @Column({
    type: 'varchar',
    length: 30,
  })
  target_type!: ReportTargetType;

  @Column({ type: 'uuid' })
  target_id!: string;

  @Column({
    type: 'varchar',
    length: 50,
  })
  violation_category!: ViolationCategory;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({
    type: 'varchar',
    length: 30,
    default: ReportStatus.SUBMITTED,
  })
  status!: ReportStatus;

  @Column({ type: 'uuid', nullable: true })
  assigned_to!: string | null;

  @Column({ type: 'text', nullable: true })
  resolution_reason!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  resolved_at!: Date | null;

  @Column({ type: 'uuid', nullable: true })
  resolved_by!: string | null;
}
