import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * One reusable line of a pharmacist-owned prescription template.
 *
 * The shape mirrors EXACTLY the columns `prescription_items` actually
 * persists (medication_id / quantity / dosage / duration / instructions) so
 * "apply template" produces a draft that is valid against the existing
 * CreatePrescriptionDto without inventing fields. The DTO-only item fields
 * (`frequency_per_day`, `duration_days`, `suggested_times`) are deliberately
 * absent: they have no database column, so offering them here would be a fake
 * capability (the same rule the create page already lives by).
 *
 * NO patient identity is ever stored in a template — a template is a reusable
 * configuration, not a prescription (§11).
 */
export interface PrescriptionTemplateItem {
  medication_id: string;
  quantity: number;
  dosage: string;
  duration?: string | null;
  instructions?: string | null;
}

/**
 * PrescriptionTemplate — QUICK PRESCRIPTION (productivity, NOT clinical).
 *
 * A template is a pharmacist-owned, reusable prescription configuration:
 * a name plus a list of medication lines. It exists to remove repeated typing
 * from the create-prescription flow.
 *
 * HARD RULES this entity encodes:
 *  - Owner-scoped: `pharmacist_id` is the creator and the ONLY reader. There
 *    is no team-sharing model in this product, so templates stay private (§39)
 *    — one pharmacist never sees another's templates.
 *  - `pharmacy_id` records the scope the template was created in (the same
 *    resolution the prescription create path uses) so the row is meaningful
 *    for audit and for any future pharmacy-level view. It is NOT a sharing
 *    grant: reads are always filtered by owner.
 *  - Independent from prescriptions: applying a template COPIES its items into
 *    a new draft (§12). Editing or archiving a template can never change an
 *    existing prescription, and a submitted prescription never references a
 *    template row.
 *  - Soft deletion: `archived_at` instead of a destructive delete (§40).
 *    Archived templates are excluded from normal selection but remain
 *    readable by their owner.
 *  - Usage metadata (`last_used_at`, `use_count`) powers "recent templates"
 *    ordering. It is descriptive only — it is never used to rank medications
 *    by clinical suitability (§2.1).
 */
@Entity({ schema: 'prescription', name: 'prescription_templates' })
@Index(['pharmacist_id'])
@Index(['pharmacy_id'])
@Index(['is_favorite'])
@Index(['last_used_at'])
export class PrescriptionTemplate {
  @PrimaryGeneratedColumn('uuid', { name: 'template_id' })
  template_id: string;

  /** Owner (canonical `Pharmacist.pharmacist_id`, PRE-002 convention). */
  @Column({ type: 'uuid', name: 'pharmacist_id' })
  pharmacist_id: string;

  /** Pharmacy the template was created in (scope/audit, not a share grant). */
  @Column({ type: 'uuid', name: 'pharmacy_id' })
  pharmacy_id: string;

  @Column({ type: 'varchar', length: 120, name: 'name' })
  name: string;

  /** Reusable medication lines (see PrescriptionTemplateItem). */
  @Column({ type: 'jsonb', name: 'items' })
  items: PrescriptionTemplateItem[];

  @Column({ type: 'boolean', default: false, name: 'is_favorite' })
  is_favorite: boolean;

  /** Soft delete (§40): null = live, set = archived. */
  @Column({ type: 'timestamptz', nullable: true, name: 'archived_at' })
  archived_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'last_used_at' })
  last_used_at: Date | null;

  @Column({ type: 'integer', default: 0, name: 'use_count' })
  use_count: number;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;
}
