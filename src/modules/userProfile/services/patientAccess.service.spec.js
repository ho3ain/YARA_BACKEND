"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const patientAccess_service_1 = require("./patientAccess.service");
const user_role_enum_1 = require("../../auth/enums/user-role.enum");
const caregiver_permission_enum_1 = require("../enums/caregiver-permission.enum");
const actor = { sub: 'user-1', user_id: 'user-1', role: user_role_enum_1.UserRole.PATIENT };
describe('PatientAccessService subject resolution', () => {
    let patientRepo;
    let caregiverRepo;
    let relationRepo;
    let service;
    beforeEach(() => {
        patientRepo = { findOne: jest.fn() };
        caregiverRepo = { findOne: jest.fn() };
        relationRepo = { findOne: jest.fn() };
        service = new patientAccess_service_1.PatientAccessService(relationRepo, patientRepo, caregiverRepo);
    });
    it('resolves the actor own Patient from user_id without is_self', async () => {
        const patient = { patient_id: 'p1', user_id: 'user-1' };
        patientRepo.findOne.mockResolvedValue(patient);
        await expect(service.resolvePatientForActor(actor)).resolves.toBe(patient);
        expect(patientRepo.findOne).toHaveBeenCalledWith({
            where: { user_id: 'user-1' },
        });
    });
    it('resolves a Patient without an account through caregiver relationship', async () => {
        const patient = { patient_id: 'p2', user_id: null };
        const caregiver = { caregiver_id: 'c1', user_id: 'user-1' };
        patientRepo.findOne.mockResolvedValue(patient);
        caregiverRepo.findOne.mockResolvedValue(caregiver);
        relationRepo.findOne.mockResolvedValue({
            patient_id: 'p2',
            caregiver_id: 'c1',
            deleted_at: null,
        });
        await expect(service.resolvePatientForActor(actor, 'p2')).resolves.toBe(patient);
    });
    it('accepts a legacy-cased stored permission for a managed Patient', async () => {
        const patient = { patient_id: 'p2', user_id: null };
        patientRepo.findOne.mockResolvedValue(patient);
        caregiverRepo.findOne.mockResolvedValue({
            caregiver_id: 'c1',
            user_id: 'user-1',
        });
        relationRepo.findOne.mockResolvedValue({
            patient_id: 'p2',
            caregiver_id: 'c1',
            permissions: ['VIEW_MEDICATIONS'],
            deleted_at: null,
        });
        await expect(service.resolvePatientForActor(actor, 'p2', caregiver_permission_enum_1.CaregiverPermission.VIEW_MEDICATIONS)).resolves.toBe(patient);
    });
    it('rejects a managed Patient operation without the required permission', async () => {
        patientRepo.findOne.mockResolvedValue({
            patient_id: 'p2',
            user_id: null,
        });
        caregiverRepo.findOne.mockResolvedValue({
            caregiver_id: 'c1',
            user_id: 'user-1',
        });
        relationRepo.findOne.mockResolvedValue({
            patient_id: 'p2',
            caregiver_id: 'c1',
            permissions: [caregiver_permission_enum_1.CaregiverPermission.VIEW_PROFILE],
            deleted_at: null,
        });
        await expect(service.resolvePatientForActor(actor, 'p2', caregiver_permission_enum_1.CaregiverPermission.EDIT_MEDICATIONS)).rejects.toThrow(common_1.ForbiddenException);
    });
    it('rejects access to another Patient without a relationship', async () => {
        patientRepo.findOne.mockResolvedValue({
            patient_id: 'p2',
            user_id: null,
        });
        caregiverRepo.findOne.mockResolvedValue({
            caregiver_id: 'c1',
            user_id: 'user-1',
        });
        relationRepo.findOne.mockResolvedValue(null);
        await expect(service.resolvePatientForActor(actor, 'p2')).rejects.toThrow(common_1.ForbiddenException);
    });
    it('rejects implicit self resolution when no linked Patient exists', async () => {
        patientRepo.findOne.mockResolvedValue(null);
        await expect(service.resolvePatientForActor(actor)).rejects.toThrow(common_1.NotFoundException);
    });
});
