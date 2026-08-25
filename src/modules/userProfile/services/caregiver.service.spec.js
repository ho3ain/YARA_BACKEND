"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const caregiver_invite_entity_1 = require("../../../entities/user-profiles/caregiver-invite.entity");
const patient_caregiver_audit_logs_entity_1 = require("../../../entities/user-profiles/patient-caregiver-audit-logs.entity");
const patient_caregiver_entity_1 = require("../../../entities/user-profiles/patient-caregiver.entity");
const caregiver_permission_enum_1 = require("../enums/caregiver-permission.enum");
const caregiver_service_1 = require("./caregiver.service");
describe('CaregiverService relationship lifecycle', () => {
    const patient = { patient_id: 'p1', user_id: 'u1' };
    const caregiver = { caregiver_id: 'c1', user_id: 'u2' };
    let patientRepo;
    let caregiverRepo;
    let relationshipRepo;
    let inviteRepo;
    let auditRepo;
    let events;
    let service;
    beforeEach(() => {
        patientRepo = { findOne: jest.fn().mockResolvedValue(patient) };
        caregiverRepo = {
            findOne: jest.fn().mockResolvedValue(caregiver),
            update: jest.fn(),
        };
        auditRepo = { save: jest.fn().mockResolvedValue(undefined) };
        relationshipRepo = {
            findOne: jest.fn(),
            create: jest.fn((value) => value),
            save: jest.fn((value) => Promise.resolve(value)),
            softDelete: jest.fn().mockResolvedValue(undefined),
            manager: { transaction: jest.fn() },
        };
        const manager = {
            getRepository: jest.fn((entity) => {
                if (entity === patient_caregiver_entity_1.PatientCaregiver)
                    return relationshipRepo;
                if (entity === patient_caregiver_audit_logs_entity_1.PatientCaregiverAuditLog)
                    return auditRepo;
                throw new Error('Unexpected repository');
            }),
        };
        relationshipRepo.manager.transaction.mockImplementation(
        // Jest's generic transaction callback is intentionally represented by a mock.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return
        (callback) => callback(manager));
        inviteRepo = { manager: { transaction: jest.fn() } };
        events = {
            emitCaregiverAdded: jest.fn(),
            emitCaregiverRemoved: jest.fn(),
            emitCaregiverInviteSent: jest.fn(),
            emitCaregiverInviteAccepted: jest.fn(),
        };
        service = new caregiver_service_1.CaregiverService(patientRepo, caregiverRepo, relationshipRepo, inviteRepo, auditRepo, events);
    });
    it('restores the existing soft-deleted relationship instead of inserting', async () => {
        const revoked = {
            patient_id: 'p1',
            caregiver_id: 'c1',
            permissions: [caregiver_permission_enum_1.CaregiverPermission.VIEW_PROFILE],
            deleted_at: new Date(),
        };
        relationshipRepo.findOne.mockResolvedValue(revoked);
        const result = await service.addPatientCaregiver('u1', 'c1', [
            caregiver_permission_enum_1.CaregiverPermission.VIEW_MEDICATIONS,
        ]);
        expect(result).toBe(revoked);
        expect(revoked.deleted_at).toBeNull();
        expect(revoked.permissions).toEqual([caregiver_permission_enum_1.CaregiverPermission.VIEW_MEDICATIONS]);
        expect(relationshipRepo.create).not.toHaveBeenCalled();
        expect(auditRepo.save).toHaveBeenCalledWith(expect.objectContaining({ action: 'RESTORE_CAREGIVER' }));
    });
    it('makes re-adding an already active relationship idempotent', async () => {
        const active = {
            patient_id: 'p1',
            caregiver_id: 'c1',
            permissions: [caregiver_permission_enum_1.CaregiverPermission.VIEW_PROFILE],
            deleted_at: null,
        };
        relationshipRepo.findOne.mockResolvedValue(active);
        await expect(service.addPatientCaregiver('u1', 'c1', [
            caregiver_permission_enum_1.CaregiverPermission.VIEW_PROFILE,
        ])).resolves.toBe(active);
        expect(relationshipRepo.save).not.toHaveBeenCalled();
        expect(auditRepo.save).not.toHaveBeenCalled();
    });
    it('makes repeated revoke idempotent without deleting history', async () => {
        relationshipRepo.findOne.mockResolvedValue({
            patient_id: 'p1',
            caregiver_id: 'c1',
            deleted_at: new Date(),
        });
        await expect(service.deletePatientCaregiver('u1', 'c1')).resolves.toEqual({
            deleted: true,
            already_revoked: true,
        });
        expect(relationshipRepo.softDelete).not.toHaveBeenCalled();
        expect(auditRepo.save).not.toHaveBeenCalled();
    });
    it('soft-deletes an active relationship and retains an audit record', async () => {
        relationshipRepo.findOne.mockResolvedValue({
            patient_id: 'p1',
            caregiver_id: 'c1',
            permissions: [caregiver_permission_enum_1.CaregiverPermission.VIEW_PROFILE],
            deleted_at: null,
        });
        await expect(service.deletePatientCaregiver('u1', 'c1')).resolves.toEqual({
            deleted: true,
            already_revoked: false,
        });
        expect(relationshipRepo.softDelete).toHaveBeenCalledWith({
            patient_id: 'p1',
            caregiver_id: 'c1',
        });
        expect(auditRepo.save).toHaveBeenCalledWith(expect.objectContaining({ action: 'REVOKE_CAREGIVER' }));
    });
    it('maps a concurrent duplicate insert to a stable application error', async () => {
        relationshipRepo.findOne.mockResolvedValue(null);
        relationshipRepo.save.mockRejectedValue({ code: '23505' });
        await expect(service.addPatientCaregiver('u1', 'c1', [
            caregiver_permission_enum_1.CaregiverPermission.VIEW_PROFILE,
        ])).rejects.toThrow(common_1.BadRequestException);
    });
    it('uses persisted id as the canonical invite identifier', async () => {
        const savedInvite = {
            id: 'invite-1',
            patient_id: 'p1',
            email: 'caregiver@example.com',
            permissions: [caregiver_permission_enum_1.CaregiverPermission.VIEW_PROFILE],
            expires_at: new Date(Date.now() + 60000),
        };
        const transactionInviteRepo = {
            count: jest.fn().mockResolvedValue(0),
            findOne: jest.fn().mockResolvedValue(null),
            create: jest.fn((value) => value),
            save: jest.fn().mockResolvedValue(savedInvite),
        };
        const manager = {
            getRepository: jest.fn((entity) => {
                if (entity === caregiver_invite_entity_1.CaregiverInvite)
                    return transactionInviteRepo;
                if (entity === patient_caregiver_audit_logs_entity_1.PatientCaregiverAuditLog)
                    return auditRepo;
                throw new Error('Unexpected repository');
            }),
        };
        inviteRepo.manager.transaction.mockImplementation(
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return
        (callback) => callback(manager));
        const result = await service.inviteCaregiver('u1', 'caregiver@example.com', [caregiver_permission_enum_1.CaregiverPermission.VIEW_PROFILE]);
        expect(result.invite_id).toBe('invite-1');
        expect(events.emitCaregiverInviteSent).toHaveBeenCalledWith(expect.objectContaining({ invite_id: 'invite-1' }));
    });
});
