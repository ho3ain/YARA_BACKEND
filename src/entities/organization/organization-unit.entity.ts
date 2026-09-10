import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { Organization } from './organization.entity';

/**
 * A branch/unit inside an organization (OPS-012). The table exists because the
 * roadmap names it in this step's database work; no V1 surface consumes it
 * yet — future workspace scoping attaches here, and this entity must not
 * grow speculative columns until that consumer exists.
 */
@Entity({ schema: 'organization', name: 'organization_unit' })
@Index('IX_organization_unit_org', ['organization_id'])
export class OrganizationUnit {
  @PrimaryGeneratedColumn('uuid', { name: 'unit_id' })
  unit_id: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organization_id: string;

  @Column({ type: 'varchar', length: 150 })
  name: string;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @ManyToOne(() => Organization, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id' })
  organization: Organization;
}
