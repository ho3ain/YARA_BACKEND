import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';

import { Organization } from '../../../entities/organization/organization.entity';
import { OrganizationMember } from '../../../entities/organization/organization-member.entity';

/**
 * Live organization context for an actor (OPS-012).
 *
 * Every read resolves CURRENT membership state from the database — active
 * status AND no end date — which is what makes suspension and removal take
 * effect on the next request with no logout and no cache to invalidate.
 */
@Injectable()
export class OrganizationContextService {
  constructor(
    @InjectRepository(OrganizationMember)
    private readonly members: Repository<OrganizationMember>,
    @InjectRepository(Organization)
    private readonly organizations: Repository<Organization>,
  ) {}

  /** Active memberships with their organization rows attached. */
  async getActiveOrganizations(userId: string): Promise<OrganizationMember[]> {
    return this.members.find({
      where: { user_id: userId, status: 'active', ended_at: IsNull() },
      relations: { organization: true },
    });
  }

  /** Active memberships in organizations of the given kind. */
  async getActiveOrganizationsByKind(
    userId: string,
    kind: string,
  ): Promise<OrganizationMember[]> {
    const memberships = await this.getActiveOrganizations(userId);
    return memberships.filter((m) => m.organization?.kind === kind);
  }

  /** Organization rows of a kind the user is an active member of. */
  async getActiveOrganizationsOfKind(
    userId: string,
    kind: string,
  ): Promise<Organization[]> {
    const memberships = await this.getActiveOrganizationsByKind(userId, kind);
    const orgIds = memberships.map((m) => m.organization_id);
    if (!orgIds.length) return [];
    return this.organizations.find({ where: { org_id: In(orgIds) } });
  }
}
