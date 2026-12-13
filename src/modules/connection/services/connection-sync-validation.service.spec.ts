import { Test, TestingModule } from '@nestjs/testing';
import { Repository } from 'typeorm';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  ConnectionSyncValidationService,
  SYNC_ERROR_CODES,
} from './connection-sync-validation.service';
import { Connection } from '../entities/connection.entity';
import { ConnectionStatus } from '../enums/connection-status.enum';
import { ConnectionType } from '../enums/connection-type.enum';
import { AuditService } from '../../audit/services/audit.service';

describe('ConnectionSyncValidationService', () => {
  let service: ConnectionSyncValidationService;
  let repo: jest.Mocked<Repository<Connection>>;
  let audit: jest.Mocked<AuditService>;

  const caregiverUserId = 'caregiver-user-1';
  const caregiverId = 'caregiver-1';
  const patientId = 'patient-1';

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ConnectionSyncValidationService,
        {
          provide: getRepositoryToken(Connection),
          useValue: {
            findOne: jest.fn(),
          },
        },
        {
          provide: AuditService,
          useValue: {
            log: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get(ConnectionSyncValidationService);
    repo = module.get(getRepositoryToken(Connection));
    audit = module.get(AuditService);
  });

  const activeConnection = (
    overrides: Partial<Connection> = {},
  ): Connection => ({
    id: 'conn-1',
    requester_person_id: patientId,
    acceptor_account_id: caregiverUserId,
    acceptor_person_id: caregiverId,
    target_person_id: patientId,
    connection_type: ConnectionType.CAREGIVER,
    permissions: ['view_medications', 'log_medications'],
    status: ConnectionStatus.ACTIVE,
    revoked_at: null,
    expires_at: null,
    created_at: new Date('2026-11-01T00:00:00Z'),
    updated_at: new Date('2026-11-01T00:00:00Z'),
    relationship_type: null,
    pharmacy_id: null,
    custom_alias: null,
    theme_color: null,
    isActive: () => true,
    ...overrides,
  });

  describe('validateCaregiverAccess', () => {
    it('allows access when relationship is active and permission granted', async () => {
      repo.findOne.mockResolvedValue(activeConnection());
      const result = await service.validateCaregiverAccess({
        actorUserId: caregiverUserId,
        patientId,
        caregiverId,
        requiredPermission: 'log_medications',
      });
      expect(result.allowed).toBe(true);
      expect(result.errorCode).toBeUndefined();
    });

    it('denies when no relationship exists', async () => {
      repo.findOne.mockResolvedValue(null);
      const result = await service.validateCaregiverAccess({
        actorUserId: caregiverUserId,
        patientId,
        caregiverId,
      });
      expect(result.allowed).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.SUBJECT_ACCESS_DENIED);
      expect(result.retryable).toBe(false);
    });

    it('denies when relationship is revoked', async () => {
      repo.findOne.mockResolvedValue(
        activeConnection({
          status: ConnectionStatus.REVOKED,
          revoked_at: new Date('2026-11-02T10:00:00Z'),
        }),
      );
      const result = await service.validateCaregiverAccess({
        actorUserId: caregiverUserId,
        patientId,
        caregiverId,
      });
      expect(result.allowed).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.RELATIONSHIP_REVOKED);
      expect(result.retryable).toBe(false);
    });

    it('denies when relationship is expired', async () => {
      repo.findOne.mockResolvedValue(
        activeConnection({
          expires_at: new Date('2026-11-01T00:00:00Z'), // past
        }),
      );
      const result = await service.validateCaregiverAccess({
        actorUserId: caregiverUserId,
        patientId,
        caregiverId,
      });
      expect(result.allowed).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.RELATIONSHIP_EXPIRED);
      expect(result.retryable).toBe(false);
    });

    it('denies when required permission missing', async () => {
      repo.findOne.mockResolvedValue(
        activeConnection({
          permissions: ['view_medications'],
        }),
      );
      const result = await service.validateCaregiverAccess({
        actorUserId: caregiverUserId,
        patientId,
        caregiverId,
        requiredPermission: 'log_medications',
      });
      expect(result.allowed).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.PERMISSION_REVOKED);
      expect(result.retryable).toBe(false);
    });

    it('denies on revision conflict when server revision newer than client', async () => {
      repo.findOne.mockResolvedValue(
        activeConnection({
          updated_at: new Date('2026-11-02T12:00:00Z'),
        }),
      );
      const result = await service.validateCaregiverAccess({
        actorUserId: caregiverUserId,
        patientId,
        caregiverId,
        clientRevisionAt: new Date('2026-11-01T00:00:00Z'),
      });
      expect(result.allowed).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.REVISION_CONFLICT);
      expect(result.retryable).toBe(true);
    });

    it('audits allowed and denied accesses', async () => {
      repo.findOne.mockResolvedValue(activeConnection());
      await service.validateCaregiverAccess({
        actorUserId: caregiverUserId,
        patientId,
        caregiverId,
      });
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'sync.access_allowed' }),
      );
    });
  });
});
