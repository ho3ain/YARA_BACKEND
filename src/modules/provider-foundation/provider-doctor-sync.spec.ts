import type { DataSource, EntityManager } from 'typeorm';
import { User } from '../../entities/auth/user.entity';
import { Notification } from '../../entities/notification/notification.entity';
import type { AuditService } from '../audit/services/audit.service';
import { UserRole } from '../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import type { EncryptionService } from '../security/services/encryption.service';
import type { RlsContextService } from '../security/services/rls-context.service';
import type { AttachmentCryptoService } from '../service-case/services/attachment-crypto.service';
import { PROVIDER_POLICY_CONFIG } from './provider.policy';
import {
  ProviderApplication,
  ProviderClaim,
  ProviderGovernancePolicy,
  ProviderReview,
  type ApplicationState,
} from './provider.entities';
import { ProviderFoundationService } from './provider.service';

describe('ProviderFoundationService.review doctor verification sync', () => {
  const reviewerActor: AuthenticatedUser = {
    sub: 'reviewer-1',
    user_id: 'reviewer-1',
    role: UserRole.SUPER_ADMIN,
  };

  function makeService(params: {
    providerType: 'doctor' | 'pharmacist';
    initialState: ApplicationState;
    approvedRevision: number | null;
    doctorUpdateCalls: Array<{ sql: string; values: unknown[] }>;
  }) {
    const appRow = {
      application_id: 'app-1',
      user_id: 'provider-1',
      provider_type: params.providerType,
      state: params.initialState,
      version: 2,
      revision: 1,
      approved_revision: params.approvedRevision,
      eligibility_status: 'active',
      license_fingerprint: null,
      draft_encrypted: 'enc',
      created_at: new Date(),
      updated_at: new Date(),
    } as ProviderApplication;

    const claims = [
      {
        claim_id: 'claim-id',
        application_id: 'app-1',
        user_id: 'provider-1',
        revision: 1,
        dimension: 'identity',
        status: 'submitted',
        version: 1,
        document_ids: ['doc-1'],
        catalog_entry_id: null,
        catalog_version: null,
        valid_from: null,
        expires_at: null,
        reviewed_by: null,
      },
      {
        claim_id: 'claim-cred',
        application_id: 'app-1',
        user_id: 'provider-1',
        revision: 1,
        dimension: 'credential',
        status: 'submitted',
        version: 1,
        document_ids: ['doc-2'],
        catalog_entry_id: null,
        catalog_version: null,
        valid_from: null,
        expires_at: null,
        reviewed_by: null,
      },
    ] as unknown as ProviderClaim[];

    const policies = Object.entries(PROVIDER_POLICY_CONFIG).map(
      ([key, config], idx) =>
        ({
          policy_id: `policy-${idx}`,
          key,
          version: 1,
          status: 'approved',
          config,
        }) as unknown as ProviderGovernancePolicy,
    );

    const reviewerUser = {
      user_id: 'reviewer-1',
      role: 'super_admin',
      status: 'active',
    } as User;

    const providerUser = {
      user_id: 'provider-1',
      role: params.providerType,
      status: 'active',
    } as User;

    const qb = {
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      setLock: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(appRow),
    };

    const userRepo = {
      findOne: jest
        .fn()
        .mockImplementation(({ where }: { where: { user_id?: string } }) =>
          Promise.resolve(
            where.user_id === 'reviewer-1' ? reviewerUser : providerUser,
          ),
        ),
    };
    const appRepo = {
      findOne: jest.fn().mockResolvedValue(appRow),
      createQueryBuilder: jest.fn().mockReturnValue(qb),
    };
    const policyRepo = {
      find: jest.fn().mockResolvedValue(policies),
    };
    const claimRepo = {
      find: jest.fn().mockResolvedValue(claims),
    };
    const reviewRepo = {
      insert: jest.fn().mockResolvedValue(undefined),
    };
    const notificationRepo = {
      insert: jest.fn().mockResolvedValue(undefined),
    };

    const manager = {
      getRepository: jest.fn((entity: unknown) => {
        if (entity === User) return userRepo;
        if (entity === ProviderApplication) return appRepo;
        if (entity === ProviderGovernancePolicy) return policyRepo;
        if (entity === ProviderClaim) return claimRepo;
        if (entity === ProviderReview) return reviewRepo;
        if (entity === Notification) return notificationRepo;
        throw new Error(`Unexpected repository: ${String(entity)}`);
      }),
      save: jest
        .fn()
        .mockImplementation((value: unknown) => Promise.resolve(value)),
      query: jest.fn((sql: string, values: unknown[] = []) => {
        if (sql.includes('provider_has_permission')) {
          return Promise.resolve([{ allowed: true }]);
        }
        if (sql.includes('UPDATE user_profiles.doctors')) {
          params.doctorUpdateCalls.push({ sql, values });
          return Promise.resolve([]);
        }
        return Promise.resolve([]);
      }),
    } as unknown as EntityManager;

    const db = {
      transaction: jest.fn(
        <T>(cb: (m: EntityManager) => Promise<T>): Promise<T> => cb(manager),
      ),
    } as unknown as DataSource;

    const rls = {
      applyActor: jest.fn().mockResolvedValue(undefined),
    } as unknown as RlsContextService;

    const audit = {
      log: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditService;

    const service = new ProviderFoundationService(
      db,
      rls,
      {} as EncryptionService,
      {} as AttachmentCryptoService,
      audit,
    );

    return { service, appRow };
  }

  it('sets user_profiles.doctors.verification_status to APPROVED when approving a doctor application', async () => {
    const doctorUpdateCalls: Array<{ sql: string; values: unknown[] }> = [];
    const { service } = makeService({
      providerType: 'doctor',
      initialState: 'UNDER_REVIEW',
      approvedRevision: null,
      doctorUpdateCalls,
    });

    const result = await service.review(reviewerActor, 'app-1', {
      expected_version: 2,
      state: 'APPROVED',
      reason: 'Verified identity and medical license',
      evidence_source: 'Manual IRIMC check',
      claim_decisions: [
        { claim_id: 'claim-id', expected_version: 1, status: 'verified' },
        { claim_id: 'claim-cred', expected_version: 1, status: 'verified' },
      ],
    });

    expect(result.state).toBe('APPROVED');
    expect(doctorUpdateCalls).toHaveLength(1);
    expect(doctorUpdateCalls[0].sql).toContain(
      "verification_status = 'APPROVED'",
    );
    expect(doctorUpdateCalls[0].values).toEqual([
      'provider-1',
      'reviewer-1',
      'Verified identity and medical license',
    ]);
  });

  it('sets user_profiles.doctors.verification_status to REJECTED when rejecting an unapproved doctor application', async () => {
    const doctorUpdateCalls: Array<{ sql: string; values: unknown[] }> = [];
    const { service } = makeService({
      providerType: 'doctor',
      initialState: 'UNDER_REVIEW',
      approvedRevision: null,
      doctorUpdateCalls,
    });

    const result = await service.review(reviewerActor, 'app-1', {
      expected_version: 2,
      state: 'REJECTED',
      reason: 'Invalid license evidence',
      evidence_source: 'Manual IRIMC check',
    });

    expect(result.state).toBe('REJECTED');
    expect(doctorUpdateCalls).toHaveLength(1);
    expect(doctorUpdateCalls[0].sql).toContain(
      "verification_status = 'REJECTED'",
    );
    expect(doctorUpdateCalls[0].values).toEqual([
      'provider-1',
      'reviewer-1',
      'Invalid license evidence',
    ]);
  });

  it('preserves existing approved doctor verification_status when rejecting a subsequent revision', async () => {
    const doctorUpdateCalls: Array<{ sql: string; values: unknown[] }> = [];
    const { service } = makeService({
      providerType: 'doctor',
      initialState: 'UNDER_REVIEW',
      approvedRevision: 1,
      doctorUpdateCalls,
    });

    const result = await service.review(reviewerActor, 'app-1', {
      expected_version: 2,
      state: 'REJECTED',
      reason: 'Update revision rejected',
      evidence_source: 'Manual review',
    });

    expect(result.state).toBe('REJECTED');
    expect(doctorUpdateCalls).toHaveLength(0);
  });

  it('does not update user_profiles.doctors when approving a pharmacist application', async () => {
    const doctorUpdateCalls: Array<{ sql: string; values: unknown[] }> = [];
    const { service } = makeService({
      providerType: 'pharmacist',
      initialState: 'UNDER_REVIEW',
      approvedRevision: null,
      doctorUpdateCalls,
    });

    const result = await service.review(reviewerActor, 'app-1', {
      expected_version: 2,
      state: 'APPROVED',
      reason: 'Verified pharmacist credentials',
      evidence_source: 'Manual pharmacy board check',
      claim_decisions: [
        { claim_id: 'claim-id', expected_version: 1, status: 'verified' },
        { claim_id: 'claim-cred', expected_version: 1, status: 'verified' },
      ],
    });

    expect(result.state).toBe('APPROVED');
    expect(doctorUpdateCalls).toHaveLength(0);
  });
});
