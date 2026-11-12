import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * The tenant/authorization boundary (OPS-012, model locked in the Phase 0.5
 * organization contract). `kind` selects which role vocabulary applies to the
 * organization's members — the two are never mixed:
 *
 *   pharmacy      → owner | pharmacist | staff
 *   support_team  → agent | supervisor | admin
 *   clinic        → no V1 member vocabulary yet (fail closed — see service)
 */
export const ORGANIZATION_KINDS = [
  'pharmacy',
  'support_team',
  'clinic',
] as const;
export type OrganizationKind = (typeof ORGANIZATION_KINDS)[number];

export const ORGANIZATION_ROLE_VOCABULARY: Record<
  OrganizationKind,
  readonly string[]
> = {
  pharmacy: ['owner', 'pharmacist', 'staff'],
  support_team: ['agent', 'supervisor', 'admin'],
  clinic: [],
};

@Entity({ schema: 'organization', name: 'organization' })
@Check(
  'CHK_organization_kind',
  `"kind" IN ('pharmacy', 'support_team', 'clinic')`,
)
@Check('CHK_organization_name_nonempty', `LENGTH("name") > 0`)
export class Organization {
  @PrimaryGeneratedColumn('uuid', { name: 'org_id' })
  org_id: string;

  @Column({ type: 'varchar', length: 30 })
  kind: OrganizationKind;

  @Column({ type: 'varchar', length: 150 })
  name: string;

  @Column({ type: 'varchar', length: 30, default: 'active' })
  status: string;

  @Column({ type: 'varchar', length: 64, nullable: true })
  timezone: string | null;

  /** Org-level verification timestamp (optional; owned by a later step). */
  @Column({ type: 'timestamptz', nullable: true, name: 'verified_at' })
  verified_at: Date | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;
}
