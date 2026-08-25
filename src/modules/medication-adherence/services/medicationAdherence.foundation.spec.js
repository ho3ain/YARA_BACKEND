"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const medicationIntakeStatus_enum_1 = require("../../medication/utils/medicationIntakeStatus.enum");
const adherence_status_enum_1 = require("../enums/adherence-status.enum");
const medicationAdherence_service_1 = require("./medicationAdherence.service");
function createService(existing = null) {
    const execute = jest.fn().mockResolvedValue({});
    const query = {
        insert: jest.fn().mockReturnThis(),
        into: jest.fn().mockReturnThis(),
        values: jest.fn().mockReturnThis(),
        orUpdate: jest.fn().mockReturnThis(),
        execute,
    };
    const repository = {
        findOne: jest.fn().mockResolvedValue(existing),
        createQueryBuilder: jest.fn().mockReturnValue(query),
        save: jest.fn(),
    };
    return {
        service: new medicationAdherence_service_1.MedicationAdherenceSyncService(repository),
        repository,
        query,
        execute,
    };
}
function intake(takenAt) {
    return {
        log_id: 'log1',
        patient_medication_id: 'pm1',
        medication_plan_id: 'plan1',
        expected_at: new Date('2026-08-23T08:00:00Z'),
        taken_at: new Date(takenAt),
        scheduled_time: null,
        status: medicationIntakeStatus_enum_1.MedicationIntakeStatus.TAKEN,
        dose_taken: 1,
        note: null,
    };
}
describe('MedicationAdherenceSyncService projection synchronization', () => {
    it('projects a normal Intake as TAKEN', async () => {
        const { service, query } = createService();
        await expect(service.syncFromIntake(intake('2026-08-23T08:10:00Z'))).resolves.toEqual(expect.objectContaining({ synced: true, status: adherence_status_enum_1.AdherenceStatus.TAKEN }));
        expect(query.values).toHaveBeenCalledWith(expect.objectContaining({ status: adherence_status_enum_1.AdherenceStatus.TAKEN }));
    });
    it('projects a delayed Intake as LATE', async () => {
        const { service, query } = createService();
        await service.syncFromIntake(intake('2026-08-23T09:00:00Z'));
        expect(query.values).toHaveBeenCalledWith(expect.objectContaining({ status: adherence_status_enum_1.AdherenceStatus.LATE }));
    });
    it('uses a unique-key upsert so repeated projection is idempotent', async () => {
        const { service, query, execute } = createService();
        const log = intake('2026-08-23T08:10:00Z');
        await service.syncFromIntake(log);
        await service.syncFromIntake(log);
        expect(execute).toHaveBeenCalledTimes(2);
        expect(query.orUpdate).toHaveBeenCalledWith(['medication_plan_id', 'taken_at', 'status'], ['patient_medication_id', 'expected_at']);
    });
    it('keeps Intake authoritative when no Plan can be resolved', async () => {
        const { service, execute } = createService();
        const log = intake('2026-08-23T08:10:00Z');
        log.medication_plan_id = null;
        await expect(service.syncFromIntake(log)).resolves.toEqual({
            synced: false,
            reason: 'MEDICATION_PLAN_ID_REQUIRED',
        });
        expect(execute).not.toHaveBeenCalled();
    });
});
