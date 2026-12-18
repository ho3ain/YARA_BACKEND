import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  ProfessionEntity,
  ProviderLicenseEntity,
  ProviderQualificationEntity,
  ProviderScopeAuthorizationEntity,
} from './provider.entities';
import {
  AuthorizeProviderScopeDto,
  CreateProfessionDto,
  SubmitProviderLicenseDto,
  SubmitProviderQualificationDto,
  VerifyProviderLicenseDto,
  VerifyProviderQualificationDto,
} from './provider-governance.dto';

@Injectable()
export class ProviderGovernanceService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  // ── 1. Professions Hierarchy ──────────────────────────────────────────
  async listProfessions(): Promise<ProfessionEntity[]> {
    return this.dataSource.getRepository(ProfessionEntity).find({
      where: { is_active: true },
      order: { sort_order: 'ASC', code: 'ASC' },
    });
  }

  async createProfession(dto: CreateProfessionDto): Promise<ProfessionEntity> {
    const repo = this.dataSource.getRepository(ProfessionEntity);
    const existing = await repo.findOne({ where: [{ code: dto.code }, { slug: dto.slug }] });
    if (existing) {
      throw new ConflictException(`PROFESSION_ALREADY_EXISTS: ${dto.code}`);
    }
    const prof = repo.create({
      code: dto.code,
      name_fa: dto.name_fa,
      name_en: dto.name_en,
      slug: dto.slug,
      icon: dto.icon || 'Stethoscope',
      description: dto.description || null,
      regulatory_body: dto.regulatory_body || null,
      sort_order: dto.sort_order ?? 0,
      is_active: dto.is_active ?? true,
    });
    return repo.save(prof);
  }

  // ── 2. Official Provider Licensure ────────────────────────────────────
  async submitLicense(userId: string, dto: SubmitProviderLicenseDto): Promise<ProviderLicenseEntity> {
    const prof = await this.dataSource.getRepository(ProfessionEntity).findOne({ where: { code: dto.profession_code } });
    if (!prof) {
      throw new BadRequestException(`INVALID_PROFESSION_CODE: ${dto.profession_code}`);
    }

    const licenseRepo = this.dataSource.getRepository(ProviderLicenseEntity);
    const existing = await licenseRepo.findOne({
      where: { profession_code: dto.profession_code, license_number: dto.license_number },
    });
    if (existing && existing.user_id !== userId) {
      throw new ConflictException('LICENSE_ALREADY_REGISTERED_BY_ANOTHER_USER');
    }

    const license = existing || licenseRepo.create({ user_id: userId, profession_code: dto.profession_code, license_number: dto.license_number });
    license.issuing_authority = dto.issuing_authority;
    license.issue_date = dto.issue_date || null;
    license.expiry_date = dto.expiry_date || null;
    license.verification_document_url = dto.verification_document_url || null;
    license.conditions_or_restrictions = dto.conditions_or_restrictions || null;
    license.verification_status = 'PENDING';
    license.is_active = true;

    return licenseRepo.save(license);
  }

  async verifyLicense(
    licenseId: string,
    adminId: string,
    dto: VerifyProviderLicenseDto,
  ): Promise<ProviderLicenseEntity> {
    const licenseRepo = this.dataSource.getRepository(ProviderLicenseEntity);
    const license = await licenseRepo.findOne({ where: { license_id: licenseId } });
    if (!license) {
      throw new NotFoundException(`LICENSE_NOT_FOUND: ${licenseId}`);
    }

    license.verification_status = dto.status;
    license.verified_by = adminId;
    license.verified_at = new Date();
    license.verification_notes = dto.verification_notes || null;
    if (dto.conditions_or_restrictions !== undefined) {
      license.conditions_or_restrictions = dto.conditions_or_restrictions;
    }
    license.version += 1;

    return licenseRepo.save(license);
  }

  async getLicensesByUser(userId: string): Promise<ProviderLicenseEntity[]> {
    return this.dataSource.getRepository(ProviderLicenseEntity).find({
      where: { user_id: userId },
      order: { created_at: 'DESC' },
    });
  }

  // ── 3. Clinical Qualifications ────────────────────────────────────────
  async submitQualification(userId: string, dto: SubmitProviderQualificationDto): Promise<ProviderQualificationEntity> {
    const qualRepo = this.dataSource.getRepository(ProviderQualificationEntity);
    const existing = await qualRepo.findOne({
      where: { user_id: userId, qualification_code: dto.qualification_code },
    });

    const qual = existing || qualRepo.create({ user_id: userId, qualification_code: dto.qualification_code });
    qual.profession_code = dto.profession_code;
    qual.title_fa = dto.title_fa;
    qual.title_en = dto.title_en || null;
    qual.issuing_institution = dto.issuing_institution;
    qual.credential_type = dto.credential_type;
    qual.issue_date = dto.issue_date || null;
    qual.expiry_date = dto.expiry_date || null;
    qual.verification_document_url = dto.verification_document_url || null;
    qual.status = 'PENDING';

    return qualRepo.save(qual);
  }

  async verifyQualification(
    qualificationId: string,
    adminId: string,
    dto: VerifyProviderQualificationDto,
  ): Promise<ProviderQualificationEntity> {
    const qualRepo = this.dataSource.getRepository(ProviderQualificationEntity);
    const qual = await qualRepo.findOne({ where: { qualification_id: qualificationId } });
    if (!qual) {
      throw new NotFoundException(`QUALIFICATION_NOT_FOUND: ${qualificationId}`);
    }

    qual.status = dto.status;
    qual.verified_by = adminId;
    qual.verified_at = new Date();
    qual.verification_notes = dto.verification_notes || null;

    return qualRepo.save(qual);
  }

  async getQualificationsByUser(userId: string): Promise<ProviderQualificationEntity[]> {
    return this.dataSource.getRepository(ProviderQualificationEntity).find({
      where: { user_id: userId },
      order: { created_at: 'DESC' },
    });
  }

  // ── 4. Scope of Practice & Interventions Authorization ────────────────
  async authorizeScope(adminId: string, dto: AuthorizeProviderScopeDto): Promise<ProviderScopeAuthorizationEntity> {
    const scopeRepo = this.dataSource.getRepository(ProviderScopeAuthorizationEntity);
    const existing = await scopeRepo.findOne({
      where: { user_id: dto.user_id, intervention_id: dto.intervention_id },
    });

    const auth = existing || scopeRepo.create({ user_id: dto.user_id, intervention_id: dto.intervention_id });
    auth.authorization_level = dto.authorization_level;
    auth.supervising_provider_id = dto.supervising_provider_id || null;
    auth.permitted_channels = dto.permitted_channels;
    auth.permitted_settings = dto.permitted_settings;
    auth.valid_from = dto.valid_from || new Date().toISOString().split('T')[0];
    auth.valid_to = dto.valid_to || null;
    auth.status = dto.status || 'ACTIVE';
    auth.authorized_by = adminId;
    auth.authorized_at = new Date();
    auth.version = (auth.version || 0) + 1;

    return scopeRepo.save(auth);
  }

  async getProviderScope(userId: string): Promise<ProviderScopeAuthorizationEntity[]> {
    return this.dataSource.getRepository(ProviderScopeAuthorizationEntity).find({
      where: { user_id: userId, status: 'ACTIVE' },
    });
  }

  // ── 5. Full Verified Credentials Profile ──────────────────────────────
  async getFullProviderCredentials(userId: string) {
    const [licenses, qualifications, scopes] = await Promise.all([
      this.getLicensesByUser(userId),
      this.getQualificationsByUser(userId),
      this.getProviderScope(userId),
    ]);

    return {
      user_id: userId,
      has_verified_license: licenses.some((l) => l.verification_status === 'VERIFIED' && l.is_active),
      licenses,
      qualifications,
      authorized_scopes: scopes,
    };
  }
}
