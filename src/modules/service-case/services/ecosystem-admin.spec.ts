import { EcosystemAdminService } from './ecosystem-admin.service';
import {
  InterventionEntity,
  ServiceDeliveryModeEntity,
  ServiceInterventionEntity,
  ServiceTopicLinkageEntity,
  ServiceTypeConfig,
} from '../entities/service-catalog.entity';

describe('EcosystemAdminService Unit Tests', () => {
  let service: EcosystemAdminService;
  let mockDataSource: any;
  let mockInterventionRepo: any;
  let mockServiceInterventionRepo: any;
  let mockDeliveryModeRepo: any;
  let mockTopicLinkageRepo: any;
  let mockServiceTypeRepo: any;

  beforeEach(() => {
    mockInterventionRepo = {
      find: jest.fn().mockResolvedValue([
        { code: 'INT-WOUND-DEBRIDE', name_fa: 'دبریدمان و پانسمان زخم', category: 'NURSING' },
      ]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation((dto) => dto),
      save: jest.fn().mockImplementation((e) => Promise.resolve({ intervention_id: 'inv-1', ...e })),
    };

    mockServiceTypeRepo = {
      findOne: jest.fn().mockResolvedValue({ service_type_id: 'srv-1', key: 'tele_cardio' }),
    };

    mockServiceInterventionRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation((dto) => dto),
      save: jest.fn().mockImplementation((e) => Promise.resolve({ link_id: 'link-1', ...e })),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    mockDeliveryModeRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation((dto) => dto),
      save: jest.fn().mockImplementation((e) => Promise.resolve({ delivery_mode_id: 'dm-1', ...e })),
      find: jest.fn().mockResolvedValue([]),
    };

    mockTopicLinkageRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation((dto) => dto),
      save: jest.fn().mockImplementation((e) => Promise.resolve({ linkage_id: 'tl-1', ...e })),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      find: jest.fn().mockResolvedValue([]),
    };

    mockDataSource = {
      getRepository: jest.fn().mockImplementation((entity) => {
        if (entity === InterventionEntity) return mockInterventionRepo;
        if (entity === ServiceTypeConfig) return mockServiceTypeRepo;
        if (entity === ServiceInterventionEntity) return mockServiceInterventionRepo;
        if (entity === ServiceDeliveryModeEntity) return mockDeliveryModeRepo;
        if (entity === ServiceTopicLinkageEntity) return mockTopicLinkageRepo;
        return {};
      }),
    };

    service = new EcosystemAdminService(mockDataSource);
  });

  it('should upsert clinical intervention', async () => {
    const result = await service.upsertIntervention({
      code: 'INT-CBT-SESSION',
      name_fa: 'روان‌درمانی شناختی رفتاری',
      name_en: 'CBT Psychotherapy',
      category: 'PSYCHOLOGY',
      authorized_profession_codes: ['PR-PSYCH', 'PR-MED'],
      required_qualifications: ['QUAL-CBT'],
    });

    expect(result.code).toBe('INT-CBT-SESSION');
    expect(result.category).toBe('PSYCHOLOGY');
  });

  it('should link service type to clinical intervention', async () => {
    mockInterventionRepo.findOne.mockResolvedValue({ intervention_id: 'inv-1', code: 'INT-CBT' });
    const result = await service.linkServiceIntervention({
      service_type_id: 'srv-1',
      intervention_id: 'inv-1',
      is_mandatory: true,
      execution_order: 1,
    });

    expect(result.service_type_id).toBe('srv-1');
    expect(result.intervention_id).toBe('inv-1');
    expect(result.is_mandatory).toBe(true);
  });

  it('should configure orthogonal delivery mode', async () => {
    const result = await service.upsertServiceDeliveryMode({
      service_type_id: 'srv-1',
      interaction_channel: 'CHANNEL-VIDEO',
      care_setting: 'SETTING-VIRTUAL',
      execution_model: 'EXEC-DIRECT_CARE',
      max_duration_minutes: 45,
    });

    expect(result.interaction_channel).toBe('CHANNEL-VIDEO');
    expect(result.care_setting).toBe('SETTING-VIRTUAL');
  });

  it('should link health taxonomy topic (H07) with commercial privacy flag', async () => {
    const result = await service.linkServiceTopic({
      service_type_id: 'srv-1',
      topic_code: 'H07.01',
      relevance_weight: 95,
      is_primary: true,
      is_commercial_prohibited: true,
      clinical_indication: 'درمان اضطراب و افسردگی شدید',
    });

    expect(result.topic_code).toBe('H07.01');
    expect(result.is_commercial_prohibited).toBe(true);
  });
});
