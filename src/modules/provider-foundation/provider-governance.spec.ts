import { ProviderGovernanceService } from './provider-governance.service';
import {
  ProfessionEntity,
  ProviderLicenseEntity,
  ProviderQualificationEntity,
  ProviderScopeAuthorizationEntity,
} from './provider.entities';

describe('ProviderGovernanceService Unit Tests', () => {
  let service: ProviderGovernanceService;
  let mockDataSource: any;
  let mockProfessionRepo: any;
  let mockLicenseRepo: any;
  let mockQualRepo: any;
  let mockScopeRepo: any;

  beforeEach(() => {
    mockProfessionRepo = {
      find: jest.fn().mockResolvedValue([
        { code: 'PR-MED', name_fa: 'پزشکی و جراحی', name_en: 'Medicine & Surgery', sort_order: 1 },
        { code: 'PR-DEN', name_fa: 'دندان‌پزشکی', name_en: 'Dentistry', sort_order: 2 },
        { code: 'PR-PHA', name_fa: 'داروسازی', name_en: 'Pharmacy', sort_order: 3 },
      ]),
      findOne: jest.fn().mockImplementation(({ where }: any) => {
        if (where?.code === 'PR-MED' || where?.[0]?.code === 'PR-MED') {
          return Promise.resolve({ code: 'PR-MED', name_fa: 'پزشکی و جراحی' });
        }
        return Promise.resolve(null);
      }),
      create: jest.fn().mockImplementation((dto) => dto),
      save: jest.fn().mockImplementation((entity) => Promise.resolve({ profession_id: 'prof-uuid-1', ...entity })),
    };

    mockLicenseRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation((dto) => ({ license_id: 'lic-uuid-1', version: 1, ...dto })),
      save: jest.fn().mockImplementation((entity) => Promise.resolve({ license_id: 'lic-uuid-1', version: 1, ...entity })),
      find: jest.fn().mockResolvedValue([]),
    };

    mockQualRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation((dto) => ({ qualification_id: 'qual-uuid-1', ...dto })),
      save: jest.fn().mockImplementation((entity) => Promise.resolve({ qualification_id: 'qual-uuid-1', ...entity })),
      find: jest.fn().mockResolvedValue([]),
    };

    mockScopeRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation((dto) => ({ authorization_id: 'auth-uuid-1', ...dto })),
      save: jest.fn().mockImplementation((entity) => Promise.resolve({ authorization_id: 'auth-uuid-1', ...entity })),
      find: jest.fn().mockResolvedValue([]),
    };

    mockDataSource = {
      getRepository: jest.fn().mockImplementation((entity) => {
        if (entity === ProfessionEntity) return mockProfessionRepo;
        if (entity === ProviderLicenseEntity) return mockLicenseRepo;
        if (entity === ProviderQualificationEntity) return mockQualRepo;
        if (entity === ProviderScopeAuthorizationEntity) return mockScopeRepo;
        return {};
      }),
    };

    service = new ProviderGovernanceService(mockDataSource);
  });

  it('should list all active healthcare professions', async () => {
    const profs = await service.listProfessions();
    expect(profs).toHaveLength(3);
    expect(profs[0].code).toBe('PR-MED');
  });

  it('should submit and create a pending provider license', async () => {
    const userId = '11111111-1111-1111-1111-111111111111';
    const result = await service.submitLicense(userId, {
      profession_code: 'PR-MED',
      license_number: '123456',
      issuing_authority: 'سازمان نظام پزشکی',
    });

    expect(result.license_number).toBe('123456');
    expect(result.verification_status).toBe('PENDING');
  });

  it('should verify provider license with admin decision', async () => {
    const adminId = '99999999-9999-9999-9999-999999999999';
    mockLicenseRepo.findOne.mockResolvedValue({
      license_id: 'lic-123',
      user_id: 'usr-1',
      version: 1,
      verification_status: 'PENDING',
    });

    const result = await service.verifyLicense('lic-123', adminId, {
      status: 'VERIFIED',
      verification_notes: 'استعلام نظام پزشکی تأیید شد.',
    });

    expect(result.verification_status).toBe('VERIFIED');
    expect(result.verified_by).toBe(adminId);
    expect(result.version).toBe(2);
  });

  it('should authorize scope of practice for intervention', async () => {
    const adminId = '99999999-9999-9999-9999-999999999999';
    const result = await service.authorizeScope(adminId, {
      user_id: 'usr-1',
      intervention_id: 'int-1',
      authorization_level: 'INDEPENDENT',
      permitted_channels: ['CHANNEL-VIDEO', 'CHANNEL-IN_PERSON'],
      permitted_settings: ['SETTING-CLINIC', 'SETTING-VIRTUAL'],
    });

    expect(result.authorization_level).toBe('INDEPENDENT');
    expect(result.permitted_channels).toContain('CHANNEL-VIDEO');
  });
});
