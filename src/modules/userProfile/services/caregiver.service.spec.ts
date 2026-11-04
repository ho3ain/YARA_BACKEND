import { BadRequestException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { Caregiver } from '../../../entities/user-profiles/caregiver.entity';
import { CaregiverInvite } from '../../../entities/user-profiles/caregiver-invite.entity';
import { PatientCaregiverAuditLog } from '../../../entities/user-profiles/patient-caregiver-audit-logs.entity';
import { PatientCaregiver } from '../../../entities/user-profiles/patient-caregiver.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { CaregiverPermission } from '../enums/caregiver-permission.enum';
import { CaregiverService } from './caregiver.service';
import { Connection } from '../../connection/entities/connection.entity';
import { RelationshipConsent } from '../../consents/entities/relationship-consent.entity';
import { ProfileEventsService } from './profileEvents.service';

describe('CaregiverService relationship lifecycle', () => {
  const patient = { patient_id: 'p1', user_id: 'u1' } as Patient;
  const caregiver = { caregiver_id: 'c1', user_id: 'u2' } as Caregiver;

  let patientRepo: { findOne: jest.Mock };
  let caregiverRepo: { findOne: jest.Mock; update: jest.Mock };
  let relationshipRepo: {
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    softDelete: jest.Mock;
    manager: { transaction: jest.Mock };
  };
  let connectionRepo: {
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    manager: { transaction: jest.Mock };
  };
  let consentRepo: { findOne: jest.Mock; save: jest.Mock };
  let inviteRepo: { manager: { transaction: jest.Mock } };
  let auditRepo: { save: jest.Mock };
  let events: {
    emitCaregiverAdded: jest.Mock;
    emitCaregiverRemoved: jest.Mock;
    emitCaregiverInviteSent: jest.Mock;
    emitCaregiverInviteAccepted: jest.Mock;
  };
  let service: CaregiverService;

  beforeEach(() => {
    patientRepo = { findOne: jest.fn().mockResolvedValue(patient) };
    caregiverRepo = {
      findOne: jest.fn().mockResolvedValue(caregiver),
      update: jest.fn(),
    };
    auditRepo = { save: jest.fn().mockResolvedValue(undefined) };
    relationshipRepo = {
      findOne: jest.fn(),
      create: jest.fn((value: PatientCaregiver) => value),
      save: jest.fn((value: PatientCaregiver) => Promise.resolve(value)),
      softDelete: jest.fn().mockResolvedValue(undefined),
      manager: { transaction: jest.fn() },
    };
    connectionRepo = {
      findOne: jest.fn(),
      create: jest.fn((value) => value),
      save: jest.fn((value) =>
        Promise.resolve({ id: 'new-connection', ...value }),
      ),
      manager: { transaction: jest.fn() },
    };
    consentRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      save: jest.fn(),
    };
    const manager = {
      getRepository: jest.fn((entity) => {
        if (entity === PatientCaregiver) return relationshipRepo;
        if (entity === Connection) return connectionRepo;
        if (entity === RelationshipConsent) return consentRepo;
        if (entity === PatientCaregiverAuditLog) return auditRepo;
        throw new Error('Unexpected repository');
      }),
    };
    connectionRepo.manager.transaction.mockImplementation(
      // Jest's generic transaction callback is intentionally represented by a mock.
      // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return
      (callback) => callback(manager),
    );
    inviteRepo = { manager: { transaction: jest.fn() } };
    events = {
      emitCaregiverAdded: jest.fn(),
      emitCaregiverRemoved: jest.fn(),
      emitCaregiverInviteSent: jest.fn(),
      emitCaregiverInviteAccepted: jest.fn(),
    };

    service = new CaregiverService(
      patientRepo as unknown as Repository<Patient>,
      caregiverRepo as unknown as Repository<Caregiver>,
      relationshipRepo as unknown as Repository<PatientCaregiver>,
      connectionRepo as unknown as Repository<Connection>,
      inviteRepo as unknown as Repository<CaregiverInvite>,
      auditRepo as unknown as Repository<PatientCaregiverAuditLog>,
      events as unknown as ProfileEventsService,
    );
  });

  it('creates a fresh Connection after revocation while restoring the legacy projection', async () => {
    const revoked = {
      id: 'old-connection',
      status: 'revoked',
      permissions: ['view_profile'],
    };
    const legacy = {
      patient_id: 'p1',
      caregiver_id: 'c1',
      permissions: ['view_profile'],
      deleted_at: new Date(),
    };
    connectionRepo.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(revoked);
    relationshipRepo.findOne.mockResolvedValue(legacy);
    const result = await service.addPatientCaregiver('u1', 'c1', [
      CaregiverPermission.VIEW_MEDICATIONS,
    ]);
    expect(result.id).toBe('new-connection');
    expect(result.id).not.toBe(revoked.id);
    expect(revoked.status).toBe('revoked');
    expect(legacy.deleted_at).toBeNull();
    expect(legacy.permissions).toEqual([CaregiverPermission.VIEW_MEDICATIONS]);
    expect(auditRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'RESTORE_CAREGIVER' }),
    );
  });

  it('makes re-adding an already active relationship idempotent', async () => {
    const active = {
      id: 'active',
      permissions: [CaregiverPermission.VIEW_PROFILE],
      isActive: () => true,
    };
    connectionRepo.findOne.mockResolvedValue(active);
    await expect(
      service.addPatientCaregiver('u1', 'c1', [
        CaregiverPermission.VIEW_PROFILE,
      ]),
    ).resolves.toBe(active);
    expect(connectionRepo.save).not.toHaveBeenCalled();
    expect(auditRepo.save).not.toHaveBeenCalled();
  });

  it('makes repeated revoke idempotent without deleting history', async () => {
    connectionRepo.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'revoked', status: 'revoked' });
    await expect(service.deletePatientCaregiver('u1', 'c1')).resolves.toEqual({
      deleted: true,
      already_revoked: true,
    });
    expect(relationshipRepo.softDelete).not.toHaveBeenCalled();
    expect(auditRepo.save).not.toHaveBeenCalled();
  });

  it('revokes the canonical Connection, withdraws consent and soft-deletes the legacy projection', async () => {
    const active = {
      id: 'conn',
      target_person_id: 'p1',
      acceptor_person_id: 'c1',
      permissions: ['view_profile'],
    };
    const consent = {
      id: 'consent',
      status: 'granted',
      revoked_at: null,
      revoked_by: null,
    };
    connectionRepo.findOne.mockResolvedValue(active);
    consentRepo.findOne.mockResolvedValue(consent);
    await expect(service.deletePatientCaregiver('u1', 'c1')).resolves.toEqual({
      deleted: true,
      already_revoked: false,
    });
    expect(active).toMatchObject({ status: 'revoked' });
    expect(consent).toMatchObject({ status: 'withdrawn', revoked_by: 'u1' });
    expect(relationshipRepo.softDelete).toHaveBeenCalledWith({
      patient_id: 'p1',
      caregiver_id: 'c1',
    });
    expect(auditRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'REVOKE_CAREGIVER' }),
    );
  });

  it('maps a concurrent duplicate Connection insert to a stable application error', async () => {
    connectionRepo.findOne.mockResolvedValue(null);
    connectionRepo.save.mockRejectedValue({ code: '23505' });
    await expect(
      service.addPatientCaregiver('u1', 'c1', [
        CaregiverPermission.VIEW_PROFILE,
      ]),
    ).rejects.toThrow(BadRequestException);
  });

  it('uses persisted id as the canonical invite identifier', async () => {
    const savedInvite = {
      id: 'invite-1',
      patient_id: 'p1',
      email: 'caregiver@example.com',
      permissions: [CaregiverPermission.VIEW_PROFILE],
      expires_at: new Date(Date.now() + 60_000),
    } as CaregiverInvite;
    const transactionInviteRepo = {
      count: jest.fn().mockResolvedValue(0),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((value: CaregiverInvite) => value),
      save: jest.fn().mockResolvedValue(savedInvite),
    };
    const manager = {
      getRepository: jest.fn((entity) => {
        if (entity === CaregiverInvite) return transactionInviteRepo;
        if (entity === PatientCaregiverAuditLog) return auditRepo;
        throw new Error('Unexpected repository');
      }),
    };
    inviteRepo.manager.transaction.mockImplementation(
      // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return
      (callback) => callback(manager),
    );

    const result = await service.inviteCaregiver(
      'u1',
      'caregiver@example.com',
      [CaregiverPermission.VIEW_PROFILE],
    );

    expect(result.invite_id).toBe('invite-1');
    expect(events.emitCaregiverInviteSent).toHaveBeenCalledWith(
      expect.objectContaining({ invite_id: 'invite-1' }),
    );
  });
});

describe('CaregiverService avatar update (B8)', () => {
  const caregiver = { caregiver_id: 'c1', user_id: 'u2' } as Caregiver;

  function build() {
    const caregiverRepo = {
      findOne: jest.fn().mockResolvedValue({ ...caregiver }),
      update: jest.fn().mockResolvedValue(undefined),
    };
    const service = new CaregiverService(
      // Partial test doubles: relationship-lifecycle deps are unused here.
      {} as Repository<Patient>,
      caregiverRepo as unknown as Repository<Caregiver>,
      {} as Repository<PatientCaregiver>,
      {} as Repository<Connection>,
      {} as Repository<CaregiverInvite>,
      {} as Repository<PatientCaregiverAuditLog>,
      {} as ProfileEventsService,
    );
    return { service, caregiverRepo };
  }

  it('persists a valid curated avatar pair', async () => {
    const { service, caregiverRepo } = build();
    await service.updateCaregiverMe('u2', {
      avatar_color: '#7358E8',
      avatar_icon: 'Heart',
    });
    expect(caregiverRepo.update).toHaveBeenCalledWith(
      { caregiver_id: 'c1' },
      { avatar_color: '#7358E8', avatar_icon: 'Heart' },
    );
  });

  it('persists explicit nulls (clearing the avatar)', async () => {
    const { service, caregiverRepo } = build();
    await service.updateCaregiverMe('u2', {
      avatar_color: null,
      avatar_icon: null,
    });
    expect(caregiverRepo.update).toHaveBeenCalledWith(
      { caregiver_id: 'c1' },
      { avatar_color: null, avatar_icon: null },
    );
  });

  it('never lets unknown fields through to the repository update', async () => {
    const { service, caregiverRepo } = build();
    // The DTO whitelist is the gate; the service passes ONLY its own fields —
    // a hostile extra key must not reach the entity write.
    const hostile = {
      avatar_color: '#6F9F45',
      avatar_icon: 'Leaf',
      caregiver_id: 'hacked',
      user_id: 'someone-else',
    };
    await service.updateCaregiverMe('u2', hostile);
    const written = caregiverRepo.update.mock.calls[0][1] as Record<
      string,
      unknown
    >;
    expect(Object.keys(written).sort()).toEqual([
      'avatar_color',
      'avatar_icon',
    ]);
  });
});
