import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { User } from '../../entities/auth/user.entity';
import { UserRole } from '../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { AuditService } from '../audit/services/audit.service';
import { RlsContextService } from '../security/services/rls-context.service';
import {
  DELEGATABLE_PROVIDER_PERMISSIONS,
  type AssignDelegatedRoleDto,
  type SaveDelegatedRoleDto,
} from './provider.dto';

type DelegatedRole = {
  role_id: string;
  title: string;
  active: boolean;
  version: number;
  permissions: string[];
};
@Injectable()
export class ProviderDelegationService {
  constructor(
    private readonly db: DataSource,
    private readonly rls: RlsContextService,
    private readonly audit: AuditService,
  ) {}
  private async superAdmin<T>(
    actor: AuthenticatedUser,
    fn: (m: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction(async (m) => {
      await this.rls.applyActor(m, actor.user_id);
      const u = await m.getRepository(User).findOne({
        where: { user_id: actor.user_id, status: 'active' },
        lock: { mode: 'pessimistic_read' },
      });
      if (u?.role !== UserRole.SUPER_ADMIN)
        throw new ForbiddenException('CURRENT_SUPER_ADMIN_REQUIRED');
      const [authority] = await m.query<Array<{ allowed: boolean }>>(
        "SELECT user_profiles.provider_has_permission('provider.delegation.manage') allowed",
      );
      if (!authority?.allowed)
        throw new ForbiddenException('CURRENT_DELEGATION_PERMISSION_REQUIRED');
      await m.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('yara:delegated-provider-roles',0))",
      );
      return fn(m);
    });
  }
  private async read(m: EntityManager, id?: string): Promise<DelegatedRole[]> {
    return m.query<DelegatedRole[]>(
      `SELECT r.role_id,r.title,r.active,r.version,COALESCE(array_agg(p.code ORDER BY p.code) FILTER(WHERE p.code IS NOT NULL),'{}') permissions
      FROM auth.delegated_roles r LEFT JOIN auth.delegated_role_permissions rp ON rp.role_id=r.role_id LEFT JOIN auth.permissions p ON p.permission_id=rp.permission_id
      WHERE ($1::uuid IS NULL OR r.role_id=$1) GROUP BY r.role_id ORDER BY r.title,r.role_id LIMIT 200`,
      [id ?? null],
    );
  }
  async list(actor: AuthenticatedUser) {
    return this.superAdmin(actor, async (m) => ({
      items: await this.read(m),
      delegatable_permissions: DELEGATABLE_PROVIDER_PERMISSIONS,
    }));
  }
  async detail(actor: AuthenticatedUser, id: string) {
    return this.superAdmin(actor, async (m) => {
      const [role] = await this.read(m, id);
      if (!role) throw new NotFoundException('DELEGATED_ROLE_NOT_FOUND');
      const members = await m.query<
        Array<{ user_id: string; active: boolean; version: number }>
      >(
        'SELECT user_id,active,version FROM auth.delegated_role_memberships WHERE role_id=$1 ORDER BY user_id LIMIT 200',
        [id],
      );
      const history = await m.query<Array<Record<string, unknown>>>(
        'SELECT * FROM auth.delegated_role_revisions WHERE role_id=$1 ORDER BY created_at DESC,revision_id DESC LIMIT 200',
        [id],
      );
      return { role, members, history };
    });
  }
  async save(actor: AuthenticatedUser, dto: SaveDelegatedRoleDto, id?: string) {
    return this.superAdmin(actor, async (m) => {
      if (
        dto.title.trim().length < 2 ||
        dto.reason.trim().length < 3 ||
        dto.permissions.some(
          (p) =>
            !DELEGATABLE_PROVIDER_PERMISSIONS.includes(
              p as (typeof DELEGATABLE_PROVIDER_PERMISSIONS)[number],
            ),
        )
      )
        throw new BadRequestException('SCOPED_ROLE_TITLE_REASON_REQUIRED');
      const current = id
        ? (
            await m.query<Array<{ version: number }>>(
              'SELECT version FROM auth.delegated_roles WHERE role_id=$1 FOR UPDATE',
              [id],
            )
          )[0]
        : null;
      if (id && !current)
        throw new NotFoundException('DELEGATED_ROLE_NOT_FOUND');
      if ((current?.version ?? 0) !== dto.expected_version)
        throw new ConflictException('DELEGATED_ROLE_VERSION_CONFLICT');
      const duplicate = await m.query<Array<{ role_id: string }>>(
        'SELECT role_id FROM auth.delegated_roles WHERE lower(trim(title))=lower($1) AND ($2::uuid IS NULL OR role_id<>$2)',
        [dto.title.trim(), id ?? null],
      );
      if (duplicate.length)
        throw new ConflictException('DELEGATED_ROLE_TITLE_EXISTS');
      const [saved] = id
        ? await m.query<Array<{ role_id: string; version: number }>>(
            'WITH changed AS (UPDATE auth.delegated_roles SET title=$2,active=$3,version=version+1,changed_by=$4,reason=$5,updated_at=clock_timestamp() WHERE role_id=$1 RETURNING role_id,version) SELECT * FROM changed',
            [
              id,
              dto.title.trim(),
              dto.active,
              actor.user_id,
              dto.reason.trim(),
            ],
          )
        : await m.query<Array<{ role_id: string; version: number }>>(
            'INSERT INTO auth.delegated_roles(title,active,changed_by,reason) VALUES($1,$2,$3,$4) RETURNING role_id,version',
            [dto.title.trim(), dto.active, actor.user_id, dto.reason.trim()],
          );
      await m.query(
        'DELETE FROM auth.delegated_role_permissions WHERE role_id=$1',
        [saved.role_id],
      );
      for (const code of dto.permissions)
        await m.query(
          'INSERT INTO auth.delegated_role_permissions(role_id,permission_id) SELECT $1,permission_id FROM auth.permissions WHERE code=$2',
          [saved.role_id, code],
        );
      const [role] = await this.read(m, saved.role_id);
      await this.history(
        m,
        actor,
        saved.role_id,
        null,
        saved.version,
        role,
        dto.reason,
      );
      return role;
    });
  }
  async assign(
    actor: AuthenticatedUser,
    id: string,
    dto: AssignDelegatedRoleDto,
  ) {
    return this.superAdmin(actor, async (m) => {
      const [role] = await m.query<Array<{ active: boolean }>>(
        'SELECT active FROM auth.delegated_roles WHERE role_id=$1 FOR UPDATE',
        [id],
      );
      if (!role) throw new NotFoundException('DELEGATED_ROLE_NOT_FOUND');
      if (dto.active && !role.active)
        throw new ConflictException('DELEGATED_ROLE_INACTIVE');
      if (dto.reason.trim().length < 3)
        throw new BadRequestException('DELEGATION_REASON_REQUIRED');
      if (dto.user_id === actor.user_id)
        throw new ForbiddenException('SELF_DELEGATION_FORBIDDEN');
      const subject = await m.getRepository(User).findOne({
        where: { user_id: dto.user_id },
        lock: { mode: 'pessimistic_read' },
      });
      if (
        !subject ||
        ![UserRole.ADMIN, UserRole.SUPPORT].includes(subject.role) ||
        (dto.active && subject.status !== 'active')
      )
        throw new BadRequestException('EXISTING_ACTIVE_STAFF_REQUIRED');
      const [existing] = await m.query<Array<{ version: number }>>(
        'SELECT version FROM auth.delegated_role_memberships WHERE role_id=$1 AND user_id=$2 FOR UPDATE',
        [id, dto.user_id],
      );
      if ((existing?.version ?? 0) !== dto.expected_version)
        throw new ConflictException('ROLE_MEMBERSHIP_VERSION_CONFLICT');
      const [saved] = await m.query<
        Array<{
          user_id: string;
          role_id: string;
          active: boolean;
          version: number;
        }>
      >(
        `INSERT INTO auth.delegated_role_memberships(role_id,user_id,active,version,changed_by,reason) VALUES($1,$2,$3,1,$4,$5)
      ON CONFLICT(role_id,user_id) DO UPDATE SET active=EXCLUDED.active,version=auth.delegated_role_memberships.version+1,changed_by=EXCLUDED.changed_by,reason=EXCLUDED.reason RETURNING role_id,user_id,active,version`,
        [id, dto.user_id, dto.active, actor.user_id, dto.reason.trim()],
      );
      await this.history(
        m,
        actor,
        id,
        dto.user_id,
        saved.version,
        saved,
        dto.reason,
      );
      return saved;
    });
  }
  private async history(
    m: EntityManager,
    actor: AuthenticatedUser,
    roleId: string,
    subject: string | null,
    version: number,
    snapshot: Record<string, unknown>,
    reason: string,
  ) {
    await m.query(
      'INSERT INTO auth.delegated_role_revisions(role_id,subject_id,version,snapshot,changed_by,reason) VALUES($1,$2,$3,$4,$5,$6)',
      [
        roleId,
        subject,
        version,
        JSON.stringify(snapshot),
        actor.user_id,
        reason.trim(),
      ],
    );
    await this.audit.log({
      entityType: 'delegated_role',
      entityId: roleId,
      userId: actor.user_id,
      action: 'authorization.delegation_changed',
      entityManager: m,
      payload: { subject_id: subject, version },
    });
  }
}
