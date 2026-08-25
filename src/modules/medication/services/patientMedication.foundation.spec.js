"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const patientMedication_service_1 = require("./patientMedication.service");
describe('PatientMedication active uniqueness', () => {
    it('maps a concurrent partial-unique violation to ConflictException', async () => {
        const queryBuilder = {
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            getExists: jest.fn().mockResolvedValue(false),
        };
        const patientMedicationRepo = {
            createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
            create: jest.fn((value) => value),
            save: jest.fn().mockRejectedValue({
                code: '23505',
                constraint: 'UQ_patient_medications_active',
            }),
        };
        const medicationRepo = {
            findOne: jest.fn().mockResolvedValue({ medication_id: 'm1' }),
        };
        const service = new patientMedication_service_1.PatientMedicationService(patientMedicationRepo, medicationRepo, {
            checkInteractionsForNewMedication: jest.fn().mockResolvedValue([]),
        }, {});
        await expect(service.addPatientMedication('p1', { medication_id: 'm1' })).rejects.toThrow(common_1.ConflictException);
    });
});
