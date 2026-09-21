import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';

import { Organization } from '../../../entities/organization/organization.entity';
import { OrganizationMember } from '../../../entities/organization/organization-member.entity';
import { User } from '../../../entities/auth/user.entity';
import {
  ChatConversation,
  SUPPORT_ACTIVE_STATUSES,
} from '../../../entities/communication/chat-conversation.entity';
import { SupportCategory } from '../../../entities/communication/support-taxonomy.entity';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { AuditService } from '../../audit/services/audit.service';

/**
 * OPS-054 — the Admin support management service: category CRUD over the
 * CANONICAL `communication.support_categories` table (OPS-040; no parallel
 * storage, no new table) and the support-team workload read (REAL DB-backed
 * open-ticket counts per assignee over `chat_conversations` — the same
 * source the OPS-043 list serves; never client math, never estimates).
 *
 * Authorization (locked decision): the route gate is
 * `support.category.manage`; INSIDE, the live membership policy re-verifies
 * fail-closed — platform admins OR ACTIVE members of a support-team org
 * holding a supervisor-level role_in_org (supervisor|admin). Support AGENTS
 * are 403 and deny-audited even if a grant ever reaches them.
 */

/** pg unique-violation probe (same helper shape as the mutations service). */
function isPgUniqueViolation(error: unknown, constraint: string): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const pgError = error.driverError as { code?: string; constraint?: string };
  return (
    pgError?.code === '23505' &&
    typeof pgError?.constraint === 'string' &&
    pgError.constraint.includes(constraint)
  );
}

@Injectable()
export class SupportCategoryAdminService {
  constructor(
    @InjectRepository(SupportCategory)
    private readonly categories: Repository<SupportCategory>,
    @InjectRepository(OrganizationMember)
    private readonly members: Repository<OrganizationMember>,
    @InjectRepository(Organization)
    private readonly organizations: Repository<Organization>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    @InjectRepository(ChatConversation)
    private readonly conversations: Repository<ChatConversation>,
    private readonly audit: AuditService,
  ) {}

  /**
   * Live management policy: platform admin OR active supervisor-level member
   * of a support_team organization. Denials are deny-audited.
   */
  private async assertManager(actor: AuthenticatedUser): Promise<void> {
    const account = await this.users.findOne({
      where: { user_id: actor.user_id },
      select: ['user_id', 'role', 'status'],
    });
    // User.role is a DB enum — compare through its string value.
    // SUPER-ADMIN FOUNDATION: `super_admin` is a platform admin on the same
    // official footing as `admin` (the grant lives in role_permissions and
    // this policy check is the membership-side gate, unchanged otherwise).
    const isPlatformAdmin =
      (String(account?.role) === 'admin' ||
        String(account?.role) === 'super_admin') &&
      account?.status === 'active';
    if (isPlatformAdmin) return;

    const memberships = await this.members.find({
      where: {
        user_id: actor.user_id,
        status: 'active',
      },
    });
    const supervisors = memberships.filter(
      (m) =>
        m.ended_at === null &&
        (m.role_in_org === 'supervisor' || m.role_in_org === 'admin'),
    );
    for (const membership of supervisors) {
      const org = await this.organizations.findOne({
        where: { org_id: membership.organization_id },
        select: ['org_id', 'kind'],
      });
      if (String(org?.kind) === 'support_team') return;
    }

    await this.audit.log({
      entityType: 'support.category',
      entityId: actor.user_id,
      action: 'support.access_denied',
      userId: actor.user_id,
      result: 'denied',
      payload: {
        operation: 'category.manage',
        reason: 'SUPPORT_PERMISSION_DENIED',
      },
    });
    throw new ForbiddenException({
      error_code: 'SUPPORT_PERMISSION_DENIED',
      message: 'Support category management requires a supervisor-level grant',
    });
  }

  /** FULL list (management view): disabled rows included, name_fa order. */
  async listAll(
    actor: AuthenticatedUser,
  ): Promise<{ items: SupportCategory[] }> {
    await this.assertManager(actor);
    const items = await this.categories
      .createQueryBuilder('c')
      .select([
        'c.id',
        'c.slug',
        'c.name_fa',
        'c.parent_id',
        'c.enabled',
        'c.created_at',
        'c.updated_at',
      ])
      .orderBy('c.name_fa', 'ASC')
      .getMany();
    return { items };
  }

  async create(
    actor: AuthenticatedUser,
    input: { slug: string; name_fa: string; parent_id?: string | null },
  ): Promise<SupportCategory> {
    await this.assertManager(actor);
    if (input.parent_id) {
      const parent = await this.categories.findOne({
        where: { id: input.parent_id },
      });
      if (!parent) {
        throw new NotFoundException('Parent category not found');
      }
    }
    try {
      const saved = await this.categories.save(
        this.categories.create({
          slug: input.slug,
          name_fa: input.name_fa,
          parent_id: input.parent_id ?? null,
          enabled: true,
        }),
      );
      await this.audit.log({
        entityType: 'support.category',
        entityId: saved.id,
        action: 'support.category.created',
        userId: actor.user_id,
        result: 'success',
        payload: { slug: saved.slug, name_fa_length: saved.name_fa.length },
      });
      return saved;
    } catch (error) {
      if (isPgUniqueViolation(error, 'slug')) {
        throw new ConflictException({
          error_code: 'SUPPORT_CATEGORY_DUPLICATE',
          message: 'A category with this slug already exists',
        });
      }
      throw error;
    }
  }

  /**
   * Lifecycle update. `slug` is IMMUTABLE (stable referenced identity of the
   * ticket taxonomy); `enabled` is the truthful lifecycle (NO hard delete —
   * existing tickets keep their category history; a disabled category is
   * hidden from NEW filter choices and rejected for new tickets).
   */
  async update(
    actor: AuthenticatedUser,
    categoryId: string,
    input: { name_fa?: string; enabled?: boolean; parent_id?: string | null },
  ): Promise<SupportCategory> {
    await this.assertManager(actor);
    const category = await this.categories.findOne({
      where: { id: categoryId },
    });
    if (!category) throw new NotFoundException('Category not found');

    if (input.parent_id !== undefined && input.parent_id !== null) {
      if (input.parent_id === categoryId) {
        throw new ConflictException({
          error_code: 'SUPPORT_CATEGORY_CYCLE',
          message: 'A category cannot be its own parent',
        });
      }
      const parent = await this.categories.findOne({
        where: { id: input.parent_id },
      });
      if (!parent) {
        throw new NotFoundException('Parent category not found');
      }
    }

    if (input.name_fa !== undefined) category.name_fa = input.name_fa;
    if (input.enabled !== undefined) category.enabled = input.enabled;
    if (input.parent_id !== undefined) category.parent_id = input.parent_id;
    const saved = await this.categories.save(category);

    await this.audit.log({
      entityType: 'support.category',
      entityId: saved.id,
      action: 'support.category.updated',
      userId: actor.user_id,
      result: 'success',
      payload: {
        enabled: saved.enabled,
        name_fa_changed: input.name_fa !== undefined,
        parent_changed: input.parent_id !== undefined,
      },
    });
    return saved;
  }

  /**
   * Workload: REAL open-ticket counts per assignee of ONE support-team org
   * (server GROUP BY over chat_conversations — the OPS-043 source of truth;
   * active statuses only, deleted tickets excluded, unassigned NOT counted
   * per-person). The route gate is `orgs.read` — the same roster-visibility
   * permission the members listing uses. Read-only: no audit event (roster
   * reads are not audited, per the OPS-034 precedent).
   */
  async workload(
    actor: AuthenticatedUser,
    orgId: string,
  ): Promise<{ items: Array<{ assignee_id: string; open_count: number }> }> {
    const org = await this.organizations.findOne({
      where: { org_id: orgId },
      select: ['org_id', 'kind'],
    });
    if (!org || org.kind !== 'support_team') {
      throw new NotFoundException('Support team not found');
    }

    const rows: Array<{ assignee_id: unknown; open_count: unknown }> =
      await this.conversations
        .createQueryBuilder('t')
        .select('t.assignee_id', 'assignee_id')
        .addSelect('COUNT(*)', 'open_count')
        .where(
          't.organization_id = :orgId AND t.deleted_at IS NULL AND t.assignee_id IS NOT NULL',
          { orgId },
        )
        .andWhere('t.status IN (:...statuses)', {
          statuses: [...SUPPORT_ACTIVE_STATUSES],
        })
        .groupBy('t.assignee_id')
        .getRawMany();

    return {
      items: rows.map((r) => ({
        assignee_id: String(r.assignee_id),
        open_count: Number(r.open_count),
      })),
    };
  }
}
