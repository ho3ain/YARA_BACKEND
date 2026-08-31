import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

import type { ProgressSectionSetting } from '../utils/section-setting.types';

/**
 * ProgressViewConfig — per-user, per-subject layout of the Progress screen.
 *
 * Why it is persisted server-side (and not in local component state):
 *  - the "customize" contract (hidden sections, ordering, per-card range and
 *    list/chart mode) has to survive reinstalls, device changes and the
 *    caregiver switching between subjects;
 *  - the PDF export must render the SAME sections the user actually sees.
 *
 * Scoping is (user_id, patient_id): an actor customizing the view for their
 * own self-patient must not change what they see for a managed patient.
 *
 * `hidden_sections` / `section_order` hold section ids (see
 * `ProgressChartStrategyRegistry.sectionIds()`); unknown ids are dropped by
 * the service rather than trusted, so a removed metric can never wedge the
 * screen.
 */
@Entity({ schema: 'progress', name: 'view_configs' })
export class ProgressViewConfig {
  @PrimaryColumn({ type: 'uuid', name: 'user_id' })
  user_id: string;

  @PrimaryColumn({ type: 'uuid', name: 'patient_id' })
  patient_id: string;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  hidden_sections: string[];

  /** Ordered section ids. Sections absent from the list are appended last. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  section_order: string[];

  @Column({ type: 'varchar', length: 20, default: 'list', name: 'view_mode' })
  view_mode: string;

  @Column({
    type: 'varchar',
    length: 20,
    default: 'last_30_days',
    name: 'time_range',
  })
  time_range: string;

  /** Optional explicit bounds, used only when time_range === 'custom'. */
  @Column({ type: 'date', nullable: true, name: 'custom_from' })
  custom_from: string | null;

  @Column({ type: 'date', nullable: true, name: 'custom_to' })
  custom_to: string | null;

  /** Per-section overrides: { [sectionId]: { range, hidden } }. */
  @Column({ type: 'jsonb', default: () => "'{}'" })
  section_settings: Record<string, ProgressSectionSetting>;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;
}
