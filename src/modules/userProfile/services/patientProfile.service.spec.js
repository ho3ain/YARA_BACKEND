"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const patientProfile_service_1 = require("./patientProfile.service");
const dto = {
    first_name: 'Test',
    last_name: 'Patient',
};
describe('PatientProfileService self Patient contract', () => {
    let repository;
    let service;
    beforeEach(() => {
        repository = {
            findOne: jest.fn(),
            create: jest.fn((value) => value),
            save: jest.fn((value) => Promise.resolve(value)),
            update: jest.fn(),
        };
        service = new patientProfile_service_1.PatientProfileService(repository, {
            emitPatientProfileUpdated: jest.fn(),
        }, { calculate: jest.fn() });
    });
    it('uses user_id as the self Patient source of truth', async () => {
        const patient = {
            patient_id: 'p1',
            user_id: 'u1',
            is_self: false,
        };
        repository.findOne.mockResolvedValue(patient);
        await expect(service.getPatientMe('u1')).resolves.toBe(patient);
        expect(repository.findOne).toHaveBeenCalledWith({
            where: { user_id: 'u1' },
        });
    });
    it('creates a backward-compatible self profile linked by user_id', async () => {
        repository.findOne.mockResolvedValue(null);
        await service.createSelfPatient('u1', dto);
        expect(repository.create).toHaveBeenCalledWith(expect.objectContaining({ user_id: 'u1', is_self: true }));
    });
    it('rejects duplicate self Patient creation deterministically', async () => {
        repository.findOne.mockResolvedValue({ patient_id: 'p1' });
        await expect(service.createSelfPatient('u1', dto)).rejects.toThrow(common_1.ConflictException);
        expect(repository.save).not.toHaveBeenCalled();
    });
    it('maps a concurrent database uniqueness violation to conflict', async () => {
        repository.findOne.mockResolvedValue(null);
        repository.save.mockRejectedValue({ code: '23505' });
        await expect(service.createSelfPatient('u1', dto)).rejects.toThrow(common_1.ConflictException);
    });
});
