import { RlsContextService } from '../security/services/rls-context.service';
import { currentProviderAuthorityWithin } from '../security/services/provider-authority.service';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { User } from '../../entities/auth/user.entity';
import { Doctor } from '../../entities/user-profiles/doctor.entity';
import { Pharmacist } from '../../entities/user-profiles/pharmacist.entity';
import { PharmacistServiceProfile } from '../pharmacist-services/entities/pharmacist.entity';
import { AuditService } from '../audit/services/audit.service';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { PublicProfessional, ProfessionalMedia } from './professional.entity';
import type { ProfessionalRole } from './professional.entity';
import {
  ProfessionalDirectoryQuery,
  SaveProfessionalDto,
} from './professional.dto';
import type { MediaSlot } from './professional-media';

const EDITABLE = [
  'headline',
  'about',
  'city',
  'practice_address',
  'specialties',
  'skills',
  'languages',
  'experience',
  'education',
  'awards',
] as const;
type DirectoryIdentityRow = {
  profile_profile_id: string;
  public_role: ProfessionalRole;
  public_first_name: string;
  public_last_name: string;
  public_license_number: string;
};
type Identity = {
  first_name: string;
  last_name: string;
  license_number: string;
  role: ProfessionalRole;
  verified: boolean;
};

@Injectable()
export class ProfessionalService {
  constructor(
    @InjectRepository(PublicProfessional)
    private readonly profiles: Repository<PublicProfessional>,
    @InjectRepository(ProfessionalMedia)
    private readonly media: Repository<ProfessionalMedia>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Doctor) private readonly doctors: Repository<Doctor>,
    @InjectRepository(Pharmacist)
    private readonly pharmacists: Repository<Pharmacist>,
    @InjectRepository(PharmacistServiceProfile)
    private readonly providers: Repository<PharmacistServiceProfile>,
    private readonly db: DataSource,
    private readonly audit: AuditService,
    private readonly rls: RlsContextService,
  ) {}

  private async identity(owner: string): Promise<Identity> {
    const user = await this.users.findOne({
      where: { user_id: owner },
      select: ['user_id', 'role', 'status'],
    });
    if (
      !user ||
      user.status !== 'active' ||
      !['doctor', 'pharmacist'].includes(user.role)
    )
      throw new NotFoundException('PROFESSIONAL_UNAVAILABLE');
    const role = user.role as ProfessionalRole;
    const core =
      role === 'doctor'
        ? await this.doctors.findOneBy({ user_id: owner })
        : await this.pharmacists.findOneBy({ user_id: owner });
    if (!core)
      throw new NotFoundException('COMPLETE_PROFESSIONAL_IDENTITY_FIRST');
    const provider =
      role === 'pharmacist'
        ? await this.providers.findOneBy({ user_id: owner })
        : null;
    return {
      first_name: core.first_name,
      last_name: core.last_name,
      license_number: core.license_number,
      role,
      verified:
        role === 'doctor'
          ? (core as Doctor).verification_status === 'APPROVED'
          : provider?.verification_status === 'verified' &&
            provider.pharmacist_id === (core as Pharmacist).pharmacist_id,
    };
  }

  /** Explicit allowlist: never spread a canonical staff entity into a public response. */
  project(row: PublicProfessional, identity: Identity) {
    return {
      id: row.profile_id,
      role: identity.role,
      display_name: `${identity.first_name} ${identity.last_name}`.trim(),
      license_number: identity.license_number,
      identity_verified: identity.verified,
      headline: row.headline,
      about: row.about,
      city: row.city,
      practice_address: row.practice_address,
      specialties: row.specialties,
      skills: row.skills,
      languages: row.languages,
      experience: row.experience,
      education: row.education,
      awards: row.awards,
      avatar_url: row.has_avatar
        ? `/professionals/${row.profile_id}/media/avatar?v=${row.revision}`
        : null,
      banner_url: row.has_banner
        ? `/professionals/${row.profile_id}/media/banner?v=${row.revision}`
        : null,
      // Profile discovery does NOT enable doctor booking or provider-specific assignment.
      consultation: {
        direct_booking_enabled: false,
        provider_selection_enabled: false,
      },
      claims_source: 'self_declared',
    };
  }

  private async phase1Application(
    manager: EntityManager,
    owner: string,
  ): Promise<boolean> {
    const [row] = await manager.query<Array<{ exists: boolean }>>(
      'SELECT EXISTS(SELECT 1 FROM user_profiles.provider_applications WHERE user_id=$1) AS exists',
      [owner],
    );
    return row?.exists === true;
  }
  async me(actor: AuthenticatedUser) {
    const identity = await this.identity(actor.user_id);
    const row = await this.profiles.findOneBy({ owner_user_id: actor.user_id });
    const base =
      row ??
      this.profiles.create({
        owner_user_id: actor.user_id,
        published: false,
        revision: 0,
        headline: '',
        about: '',
        city: '',
        practice_address: '',
        specialties: [],
        skills: [],
        languages: [],
        experience: [],
        education: [],
        awards: [],
        has_avatar: false,
        has_banner: false,
      });
    const media = row
      ? await this.media.find({
          where: { profile_id: row.profile_id },
          select: ['slot', 'data'],
        })
      : [];
    return {
      ...this.project(base, identity),
      revision: base.revision,
      published: base.published,
      can_publish:
        identity.verified &&
        !(await this.rls.withActor(
          (m) => this.phase1Application(m, actor.user_id),
          actor.user_id,
        )),
      previews: Object.fromEntries(
        media.map((item) => [
          item.slot,
          `data:image/webp;base64,${item.data.toString('base64')}`,
        ]),
      ),
    };
  }

  private async locked(manager: EntityManager, actor: AuthenticatedUser) {
    // Serialize first-create and edits for the same owner, even before a profile row exists.
    await manager.getRepository(User).findOne({
      where: { user_id: actor.user_id },
      lock: { mode: 'pessimistic_write' },
    });
    const repo = manager.getRepository(PublicProfessional);
    return (
      (await repo.findOneBy({ owner_user_id: actor.user_id })) ??
      repo.create({ owner_user_id: actor.user_id })
    );
  }

  async save(actor: AuthenticatedUser, dto: SaveProfessionalDto) {
    const identity = await this.identity(actor.user_id);
    await this.db.transaction(async (manager) => {
      await this.rls.applyActor(manager, actor.user_id);
      const row = await this.locked(manager, actor);
      if ((row.revision ?? 0) !== dto.revision)
        throw new ConflictException('PROFILE_CHANGED_RELOAD');
      if (
        (await this.phase1Application(manager, actor.user_id)) &&
        (dto.published === true || (row.published && dto.published !== false))
      )
        throw new ForbiddenException('PHASE1_PRIVATE_PUBLICATION_DISABLED');
      if (dto.published === true && !identity.verified)
        throw new ForbiddenException('IDENTITY_VERIFICATION_REQUIRED');
      for (const key of EDITABLE)
        if (dto[key] !== undefined) Object.assign(row, { [key]: dto[key] });
      if (dto.published !== undefined) row.published = dto.published;
      if (dto.published === true) row.published_role = identity.role;
      if (row.published && !identity.verified) row.published = false;
      row.revision = (row.revision ?? 0) + 1;
      const saved = await manager.getRepository(PublicProfessional).save(row);
      await this.audit.log({
        entityType: 'public_professional',
        entityId: saved.profile_id,
        action: 'professional.presentation.save',
        userId: actor.user_id,
        entityManager: manager,
        payload: {
          published: saved.published,
          changed_fields: EDITABLE.filter((key) => dto[key] !== undefined),
        },
      });
    });
    return this.me(actor);
  }

  async setMedia(
    actor: AuthenticatedUser,
    slot: MediaSlot,
    bytes: Buffer | null,
    expectedRevision: number,
  ) {
    await this.identity(actor.user_id);
    await this.db.transaction(async (manager) => {
      await this.rls.applyActor(manager, actor.user_id);
      const row = await this.locked(manager, actor);
      if ((row.revision ?? 0) !== expectedRevision)
        throw new ConflictException('PROFILE_CHANGED_RELOAD');
      if (
        bytes &&
        row.published &&
        (await this.phase1Application(manager, actor.user_id))
      )
        throw new ForbiddenException('PHASE1_PRIVATE_PUBLICATION_DISABLED');
      row.revision = (row.revision ?? 0) + 1;
      if (slot === 'avatar') row.has_avatar = bytes !== null;
      else row.has_banner = bytes !== null;
      const saved = await manager.getRepository(PublicProfessional).save(row);
      const repo = manager.getRepository(ProfessionalMedia);
      if (bytes)
        await repo.save(
          repo.create({ profile_id: saved.profile_id, slot, data: bytes }),
        );
      else await repo.delete({ profile_id: saved.profile_id, slot });
      await this.audit.log({
        entityType: 'public_professional',
        entityId: saved.profile_id,
        action: bytes
          ? 'professional.image.replace'
          : 'professional.image.remove',
        userId: actor.user_id,
        entityManager: manager,
        payload: { slot },
      });
    });
    return this.me(actor);
  }

  async publicProfile(id: string) {
    const row = await this.profiles.findOneBy({
      profile_id: id,
      published: true,
    });
    if (!row) throw new NotFoundException('PROFESSIONAL_UNAVAILABLE');
    const identity = await this.identity(row.owner_user_id);
    if (!identity.verified || row.published_role !== identity.role)
      throw new NotFoundException('PROFESSIONAL_UNAVAILABLE');
    const phase1Blocked = await this.rls.withActor(async (manager) => {
      const hasPhase1 = await this.phase1Application(
        manager,
        row.owner_user_id,
      );
      if (!hasPhase1) return false;
      return !(await currentProviderAuthorityWithin(
        manager,
        row.owner_user_id,
        null,
      ));
    }, row.owner_user_id);
    if (phase1Blocked) throw new NotFoundException('PROFESSIONAL_UNAVAILABLE');
    return this.project(row, identity);
  }

  async publicMedia(id: string, slot: MediaSlot) {
    await this.publicProfile(id); // Revocation, suspension and role changes apply to every image request.
    const image = await this.media.findOne({
      where: { profile_id: id, slot },
      select: ['data'],
    });
    if (!image) throw new NotFoundException('IMAGE_NOT_FOUND');
    return image.data;
  }

  async directory(query: ProfessionalDirectoryQuery) {
    const qb = this.profiles
      .createQueryBuilder('profile')
      .innerJoin(
        User,
        'account',
        'account.user_id = profile.owner_user_id AND account.status = :active',
        { active: 'active' },
      )
      .leftJoin(Doctor, 'doctor', 'doctor.user_id = account.user_id')
      .leftJoin(
        Pharmacist,
        'pharmacist',
        'pharmacist.user_id = account.user_id',
      )
      .leftJoin(
        PharmacistServiceProfile,
        'provider',
        'provider.user_id = account.user_id',
      )
      .where('profile.published = true')
      .andWhere('profile.published_role = account.role')
      .andWhere(
        "((account.role = 'doctor' AND doctor.verification_status = 'APPROVED') OR (account.role = 'pharmacist' AND pharmacist.pharmacist_id IS NOT NULL AND provider.pharmacist_id = pharmacist.pharmacist_id AND provider.verification_status = 'verified'))",
      )
      .andWhere(
        '(NOT EXISTS(SELECT 1 FROM user_profiles.provider_applications pa WHERE pa.user_id = account.user_id) OR user_profiles.provider_is_eligible(account.user_id, NULL))',
      );
    if (query.role) qb.andWhere('account.role = :role', { role: query.role });
    if (query.specialty)
      qb.andWhere(':specialty = ANY(profile.specialties)', {
        specialty: query.specialty,
      });
    if (query.city) qb.andWhere('profile.city = :city', { city: query.city });
    if (query.q) {
      const search = `%${query.q.replace(/[\\%_]/g, '\\$&')}%`;
      qb.andWhere(
        "(CASE WHEN account.role = 'doctor' THEN doctor.first_name ELSE pharmacist.first_name END || ' ' || CASE WHEN account.role = 'doctor' THEN doctor.last_name ELSE pharmacist.last_name END ILIKE :search OR profile.headline ILIKE :search)",
        { search },
      );
    }
    const total = await qb.getCount();
    qb.addSelect('account.role', 'public_role');
    for (const field of ['first_name', 'last_name', 'license_number'])
      qb.addSelect(
        `CASE WHEN account.role = 'doctor' THEN doctor.${field} ELSE pharmacist.${field} END`,
        `public_${field}`,
      );
    const { entities, raw } = await qb
      .orderBy('profile.profile_id', 'ASC')
      .skip((query.page - 1) * query.limit)
      .take(query.limit)
      .getRawAndEntities<DirectoryIdentityRow>();
    const identities = new Map(raw.map((row) => [row.profile_profile_id, row]));
    const items = entities.map((row) => {
      const record = identities.get(row.profile_id)!;
      return this.project(row, {
        role: record.public_role,
        first_name: record.public_first_name,
        last_name: record.public_last_name,
        license_number: record.public_license_number,
        verified: true,
      });
    });
    return { items, total, page: query.page, limit: query.limit };
  }
}
