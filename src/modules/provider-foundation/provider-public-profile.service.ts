import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { User } from '../../entities/auth/user.entity';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { AuditService } from '../audit/services/audit.service';
import { EncryptionService } from '../security/services/encryption.service';
import { RlsContextService } from '../security/services/rls-context.service';
import { currentProviderAuthorityWithin } from '../security/services/provider-authority.service';
import {
  ProviderPublicProfile,
  type PublicExperienceEntry,
} from './provider.entities';
import { PROVIDER_POLICY_CONFIG } from './provider.policy';
import type {
  ProviderPublicDirectoryQueryDto,
  SaveProviderPublicProfileDto,
} from './provider.dto';

type ApplicationRow = {
  application_id: string;
  provider_type: 'doctor' | 'pharmacist';
};
type PublicationRow = {
  user_id: string;
  application_id: string;
  published: boolean;
  version: number;
  consent_text: string;
  consent_at: Date | null;
  headline: string;
  about: string;
  city: string;
  languages: string[];
  experience: PublicExperienceEntry[];
};
type ClaimRow = {
  claim_id: string;
  dimension: string;
  value_encrypted: string;
  catalog_label: string | null;
  valid_from: Date | null;
  provenance: string;
};
type ServiceRow = {
  service_type_id: string;
  name_fa: string;
  consultation_mode: string;
  description: string;
  prerequisites: string[];
  duration_minutes: number | null;
  requirement_version: number;
  source_reference: string;
};

function sameConfig(actual: unknown, expected: unknown): boolean {
  const parse = (value: unknown): unknown =>
    typeof value === 'string' ? JSON.parse(value) : value;
  const sort = (value: unknown): string =>
    JSON.stringify(
      parse(value),
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.keys(value).sort()
        : undefined,
    );
  return sort(actual) === sort(expected);
}

function cleanText(value: string): string {
  return value.trim();
}

/** Explicit opt-in projection from current canonical claims and authorizations.
 * Never copies private evidence, review notes, identity identifiers or a second
 * authority into a public table. Revocation removes eligibility on next read. */
@Injectable()
export class ProviderPublicProfileService {
  constructor(
    private readonly db: DataSource,
    private readonly rls: RlsContextService,
    private readonly encryption: EncryptionService,
    private readonly audit: AuditService,
  ) {}

  private async owner<T>(
    actor: AuthenticatedUser,
    work: (m: EntityManager, app: ApplicationRow) => Promise<T>,
  ): Promise<T> {
    return this.rls.withActor(async (m) => {
      const user = await m.getRepository(User).findOne({
        where: { user_id: actor.user_id, status: 'active' },
        lock: { mode: 'pessimistic_read' },
      });
      if (!user || !['doctor', 'pharmacist'].includes(String(user.role)))
        throw new ForbiddenException('PROFESSIONAL_ACCOUNT_REQUIRED');
      const [channel] = await m.query<
        Array<{ channel: string; provider_type: string }>
      >(
        'SELECT channel,provider_type FROM auth.provider_registration_channels WHERE user_id=$1',
        [actor.user_id],
      );
      if (
        channel?.channel !== 'panel' ||
        channel.provider_type !== String(user.role)
      )
        throw new ForbiddenException('PANEL_REGISTRATION_REQUIRED');
      const [app] = await m.query<ApplicationRow[]>(
        'SELECT application_id,provider_type FROM user_profiles.provider_applications WHERE user_id=$1',
        [actor.user_id],
      );
      if (!app) throw new NotFoundException('PROVIDER_APPLICATION_NOT_FOUND');
      return work(m, app);
    }, actor.user_id);
  }

  private async canPublish(m: EntityManager, userId: string): Promise<boolean> {
    if (!(await currentProviderAuthorityWithin(m, userId, null))) return false;
    const [policy] = await m.query<Array<{ config: unknown }>>(
      "SELECT config FROM user_profiles.provider_current_policy('public_profile')",
    );
    return Boolean(
      policy &&
      sameConfig(policy.config, PROVIDER_POLICY_CONFIG.public_profile),
    );
  }

  private view(row: PublicationRow) {
    return {
      published: row.published,
      version: row.version,
      consent_text: row.consent_text,
      headline: row.headline,
      about: row.about,
      city: row.city,
      languages: row.languages,
      experience: row.experience,
    };
  }

  async me(actor: AuthenticatedUser) {
    return this.owner(actor, async (m, app) => {
      const repo = m.getRepository(ProviderPublicProfile);
      let row = await repo.findOneBy({ user_id: actor.user_id });
      if (!row) {
        row = repo.create({
          user_id: actor.user_id,
          application_id: app.application_id,
          published: false,
          version: 0,
          consent_text: '',
          consent_at: null,
          headline: '',
          about: '',
          city: '',
          languages: [],
          experience: [],
          updated_at: new Date(),
        });
        await repo.save(row);
      }
      const history = await m.query<Array<Record<string, unknown>>>(
        'SELECT version,snapshot,reason,created_at FROM user_profiles.provider_public_profile_revisions WHERE user_id=$1 ORDER BY version DESC LIMIT 50',
        [actor.user_id],
      );
      return {
        ...this.view(row),
        can_publish: await this.canPublish(m, actor.user_id),
        history,
      };
    });
  }

  async save(actor: AuthenticatedUser, dto: SaveProviderPublicProfileDto) {
    return this.owner(actor, async (m, app) => {
      const repo = m.getRepository(ProviderPublicProfile);
      let row = await repo.findOne({
        where: { user_id: actor.user_id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row) {
        row = repo.create({
          user_id: actor.user_id,
          application_id: app.application_id,
          published: false,
          version: 0,
          consent_text: '',
          consent_at: null,
          headline: '',
          about: '',
          city: '',
          languages: [],
          experience: [],
          updated_at: new Date(),
        });
        await repo.save(row);
      }
      if (row.version !== dto.expected_version)
        throw new ConflictException('PUBLIC_PROFILE_VERSION_CONFLICT');
      if (dto.reason.trim().length < 3)
        throw new BadRequestException('ATTRIBUTABLE_REASON_REQUIRED');
      if (dto.published && dto.consent_text.trim().length < 3)
        throw new BadRequestException('EXPLICIT_PUBLICATION_CONSENT_REQUIRED');
      if (dto.published && !(await this.canPublish(m, actor.user_id)))
        throw new ConflictException('CURRENT_REVIEWED_AUTHORITY_REQUIRED');
      row.published = dto.published;
      row.consent_text = cleanText(dto.consent_text);
      row.consent_at = dto.published ? new Date() : row.consent_at;
      row.headline = cleanText(dto.headline);
      row.about = cleanText(dto.about);
      row.city = cleanText(dto.city);
      row.languages = [
        ...new Set(dto.languages.map(cleanText).filter(Boolean)),
      ];
      row.experience = dto.experience.map((entry) => ({
        title: cleanText(entry.title),
        organization: cleanText(entry.organization),
        period: cleanText(entry.period),
        description: cleanText(entry.description),
      }));
      row.version++;
      row.updated_at = new Date();
      await repo.save(row);
      const snapshot = {
        ...this.view(row),
        consent_at: row.consent_at,
      };
      await m.query(
        'INSERT INTO user_profiles.provider_public_profile_revisions(user_id,version,snapshot,changed_by,reason) VALUES($1,$2,$3,$4,$5)',
        [
          actor.user_id,
          row.version,
          JSON.stringify(snapshot),
          actor.user_id,
          cleanText(dto.reason),
        ],
      );
      await this.audit.log({
        entityType: 'provider_public_profile',
        entityId: actor.user_id,
        userId: actor.user_id,
        action: 'provider.public_profile_saved',
        entityManager: m,
        payload: { published: row.published, version: row.version },
      });
      return {
        ...this.view(row),
        can_publish: await this.canPublish(m, actor.user_id),
      };
    });
  }

  async publicProfile(userId: string) {
    return this.rls.withActor(async (m) => {
      const [row] = await m.query<PublicationRow[]>(
        'SELECT user_id,application_id,published,version,consent_text,consent_at,headline,about,city,languages,experience FROM user_profiles.provider_public_profiles WHERE user_id=$1 AND published=true',
        [userId],
      );
      if (!row) throw new NotFoundException('PUBLIC_PROFILE_NOT_FOUND');
      if (!(await currentProviderAuthorityWithin(m, userId, null)))
        throw new NotFoundException('PUBLIC_PROFILE_NOT_FOUND');
      const [account] = await m.query<
        Array<{
          role: string;
          first_name: string | null;
          last_name: string | null;
        }>
      >(
        `SELECT u.role,CASE WHEN u.role='doctor' THEN d.first_name ELSE ph.first_name END first_name,
                CASE WHEN u.role='doctor' THEN d.last_name ELSE ph.last_name END last_name
           FROM auth.users u LEFT JOIN user_profiles.doctors d ON d.user_id=u.user_id
           LEFT JOIN user_profiles.pharmacists ph ON ph.user_id=u.user_id
          WHERE u.user_id=$1 AND u.status='active' AND u.role IN ('doctor','pharmacist')`,
        [userId],
      );
      if (!account?.first_name || !account.last_name)
        throw new NotFoundException('PUBLIC_PROFILE_NOT_FOUND');
      const [policy] = await m.query<Array<{ config: unknown }>>(
        "SELECT config FROM user_profiles.provider_current_policy('public_profile')",
      );
      if (
        !policy ||
        !sameConfig(policy.config, PROVIDER_POLICY_CONFIG.public_profile)
      )
        throw new NotFoundException('PUBLIC_PROFILE_NOT_FOUND');
      const claims = await m.query<ClaimRow[]>(
        `SELECT c.claim_id,c.dimension,c.value_encrypted,c.valid_from,c.provenance,cat.label_fa catalog_label
           FROM user_profiles.provider_claims c
           JOIN user_profiles.provider_applications a ON a.application_id=c.application_id
           LEFT JOIN user_profiles.provider_catalog cat ON cat.entry_id=c.catalog_entry_id AND cat.version=c.catalog_version AND cat.status='active'
          WHERE c.user_id=$1 AND c.revision=a.approved_revision AND c.status='verified' AND c.provenance='human_reviewed'
            AND c.valid_from<=now() AND (c.expires_at IS NULL OR c.expires_at>now())
            AND (c.catalog_entry_id IS NULL OR cat.entry_id IS NOT NULL)
          ORDER BY c.dimension,c.claim_id`,
        [userId],
      );
      const declared = await m.query<ClaimRow[]>(
        `SELECT c.claim_id,c.dimension,c.value_encrypted,c.valid_from,c.provenance,NULL::varchar catalog_label
           FROM user_profiles.provider_claims c
           JOIN user_profiles.provider_applications a ON a.application_id=c.application_id
          WHERE c.user_id=$1 AND c.revision=a.approved_revision AND c.status='self_declared'
            AND c.dimension IN ('practice_location','declared_area','experience','language')
          ORDER BY c.dimension,c.claim_id`,
        [userId],
      );
      const services = await m.query<ServiceRow[]>(
        `SELECT st.service_type_id,st.name_fa,req.consultation_mode,req.description,req.prerequisites,req.duration_minutes,
                req.version requirement_version,req.source_reference
           FROM user_profiles.provider_service_authorizations sa
           JOIN user_profiles.provider_service_requirements req ON req.service_type_id=sa.service_type_id
           JOIN service_case.service_types st ON st.service_type_id=sa.service_type_id
           JOIN user_profiles.provider_applications a ON a.application_id=sa.application_id
          WHERE sa.user_id=$1 AND sa.status='authorized' AND (sa.expires_at IS NULL OR sa.expires_at>now())
            AND req.version=sa.requirement_version AND req.status='active' AND req.provider_type=a.provider_type
            AND st.active=true AND st.approval_status='product_approved'
            AND user_profiles.provider_is_eligible($1,st.service_type_id)
          ORDER BY st.service_type_id`,
        [userId],
      );
      const value = (claim: ClaimRow): string =>
        claim.catalog_label ?? this.encryption.decrypt(claim.value_encrypted);
      const verified = (dimension: string) =>
        claims
          .filter((claim) => claim.dimension === dimension)
          .map((claim) => ({
            value: value(claim),
            provenance: 'human_reviewed',
            source: {
              type: 'current_verified_claim',
              claim_id: claim.claim_id,
              reviewed_at: claim.valid_from,
            },
          }));
      const selfClaims = (dimension: string) =>
        declared
          .filter((claim) => claim.dimension === dimension)
          .map((claim) => ({
            value: value(claim),
            provenance: 'self_declared',
            source: {
              type: 'current_owner_declaration',
              claim_id: claim.claim_id,
            },
          }));
      const identityAndCredentialReviewed =
        verified('identity').length > 0 && verified('credential').length > 0;
      if (!identityAndCredentialReviewed)
        throw new NotFoundException('PUBLIC_PROFILE_NOT_FOUND');
      return {
        profile_id: userId,
        professional_title: account.role === 'doctor' ? 'پزشک' : 'داروساز',
        provider_type: account.role,
        display_name: `${account.first_name} ${account.last_name}`.trim(),
        identity_and_credential_reviewed: true,
        verified_information: {
          provenance: 'human_reviewed',
          degrees_and_qualifications: verified('qualification'),
          education: verified('education'),
          specialties: verified('specialty'),
          subspecialties: verified('subspecialty'),
          practice_centers: verified('practice_center'),
        },
        self_declared_information: {
          provenance: 'self_declared',
          headline: row.headline || null,
          about: row.about || null,
          city: row.city || null,
          languages: [
            ...row.languages.map((language) => ({
              value: language,
              provenance: 'self_declared',
              source: { type: 'opt_in_public_profile' },
            })),
            ...selfClaims('language'),
          ],
          experience_entries: row.experience.map((entry) => ({
            ...entry,
            provenance: 'self_declared',
            source: { type: 'opt_in_public_profile' },
          })),
          experience_claims: selfClaims('experience'),
          activity_areas: selfClaims('declared_area'),
          declared_locations: selfClaims('practice_location'),
        },
        authorized_services: services.map((service) => ({
          service_id: service.service_type_id,
          name: service.name_fa,
          method: service.consultation_mode,
          description: service.description,
          prerequisites: service.prerequisites,
          duration_minutes: service.duration_minutes,
          provenance: 'current_service_authorization',
          source: {
            type: 'admin_sourced_requirement',
            requirement_version: service.requirement_version,
            reference: service.source_reference,
          },
        })),
        publication: {
          policy: 'explicit_owner_consent_and_live_canonical_authority',
          revision: row.version,
          consented_at: row.consent_at,
        },
      };
    }, userId);
  }

  async directory(query: ProviderPublicDirectoryQueryDto) {
    const limit = query.limit ?? 20;
    const offset = query.offset ?? 0;
    const rows = await this.rls.withService('consultation-lifecycle-ops', (m) =>
      m.query<Array<{ user_id: string }>>(
        'SELECT user_id FROM user_profiles.provider_public_profiles WHERE published=true AND ($1::text IS NULL OR city=$1) ORDER BY updated_at DESC,user_id ASC LIMIT $2 OFFSET $3',
        [query.city?.trim() || null, limit + 1, offset],
      ),
    );
    const candidates = rows.slice(0, limit);
    const items: Array<
      Awaited<ReturnType<ProviderPublicProfileService['publicProfile']>>
    > = [];
    for (const row of candidates) {
      try {
        items.push(await this.publicProfile(row.user_id));
      } catch (error) {
        if (!(error instanceof NotFoundException)) throw error;
      }
    }
    return { items, limit, offset, has_more: rows.length > limit };
  }
}
