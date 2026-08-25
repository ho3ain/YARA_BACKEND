"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const adherence_status_enum_1 = require("../../medication-adherence/enums/adherence-status.enum");
const medicationIntake_service_1 = require("./medicationIntake.service");
function setup(duplicate = false) {
    const manager = {
        exists: jest.fn().mockResolvedValue(duplicate),
        create: jest.fn((_entity, value) => value),
        save: jest.fn((value) => Promise.resolve(value)),
        findOne: jest.fn().mockResolvedValue(null),
    };
    const intakeRepo = {
        manager: {
            transaction: jest.fn(
            // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return
            (callback) => callback(manager)),
        },
    };
    const adherenceSync = {
        syncFromIntake: jest.fn().mockResolvedValue({
            synced: true,
            status: adherence_status_enum_1.AdherenceStatus.TAKEN,
        }),
    };
    const service = new medicationIntake_service_1.MedicationIntakeService(intakeRepo, {
        getPatientMedicationOrFail: jest.fn().mockResolvedValue({
            patient_medication_id: 'pm1',
            is_active: true,
        }),
    }, { recordDose: jest.fn() }, { updatePrediction: jest.fn() }, adherenceSync);
    return { service, adherenceSync };
}
describe('MedicationIntakeService operational source contract', () => {
    it('persists Intake before synchronizing the Adherence projection', async () => {
        const { service, adherenceSync } = setup();
        const result = await service.recordIntake('p1', {
            patient_medication_id: 'pm1',
            medication_plan_id: 'plan1',
            expected_at: '2026-08-23T08:00:00Z',
            taken_at: '2026-08-23T08:10:00Z',
        });
        expect(adherenceSync.syncFromIntake).toHaveBeenCalledWith(expect.objectContaining({
            patient_medication_id: 'pm1',
            medication_plan_id: 'plan1',
        }));
        expect(result).toEqual(expect.objectContaining({ adherence_status: adherence_status_enum_1.AdherenceStatus.TAKEN }));
    });
    it('does not create a second operational Intake for the same occurrence', async () => {
        const { service, adherenceSync } = setup(true);
        await expect(service.recordIntake('p1', {
            patient_medication_id: 'pm1',
            medication_plan_id: 'plan1',
            expected_at: '2026-08-23T08:00:00Z',
        })).rejects.toThrow(common_1.ConflictException);
        expect(adherenceSync.syncFromIntake).not.toHaveBeenCalled();
    });
});
