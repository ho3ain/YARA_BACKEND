"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const medication_plan_schedule_contract_1 = require("../../medication/contracts/medication-plan-schedule.contract");
const medicationIntakeStatus_enum_1 = require("../../medication/utils/medicationIntakeStatus.enum");
const adherence_status_enum_1 = require("../enums/adherence-status.enum");
const medicationOccurrenceReconciliation_service_1 = require("./medicationOccurrenceReconciliation.service");
function plan() {
    return {
        plan_id: 'plan1',
        patient_medication_id: 'pm1',
        start_date: new Date('2026-08-23T00:00:00Z'),
        end_date: null,
        plan_type: medication_plan_schedule_contract_1.MedicationPlanType.ONCE_DAILY,
        frequency_count: null,
        frequency_unit: null,
        specific_days: null,
        time_of_day: ['08:00:00'],
        cycle_on_days: null,
        cycle_off_days: null,
        condition: null,
        quantity_per_dose: null,
        expected_at: null,
        patient_medication: {
            patient_medication_id: 'pm1',
            patient_id: 'p1',
            is_active: true,
            patient: { timezone: 'UTC' },
        },
    };
}
function setup(intakes = []) {
    const execute = jest.fn().mockResolvedValue({});
    const query = {
        insert: jest.fn().mockReturnThis(),
        into: jest.fn().mockReturnThis(),
        values: jest.fn().mockReturnThis(),
        orUpdate: jest.fn().mockReturnThis(),
        execute,
    };
    const service = new medicationOccurrenceReconciliation_service_1.MedicationOccurrenceReconciliationService({
        find: jest.fn().mockResolvedValue([plan()]),
    }, {
        find: jest.fn().mockResolvedValue(intakes),
    }, {
        find: jest.fn().mockResolvedValue([]),
        createQueryBuilder: jest.fn().mockReturnValue(query),
    }, { emit: jest.fn() });
    return { service, query, execute };
}
const from = new Date('2026-08-23T07:00:00Z');
const to = new Date('2026-08-23T12:00:00Z');
describe('recoverable medication occurrence reconciliation', () => {
    it('recovers a MISSED occurrence after scheduler downtime', async () => {
        const { service, query } = setup();
        await expect(service.reconcileRange(from, to, to)).resolves.toEqual({
            plans: 1,
            occurrences: 1,
        });
        expect(query.values).toHaveBeenCalledWith([
            expect.objectContaining({
                expected_at: new Date('2026-08-23T08:00:00Z'),
                status: adherence_status_enum_1.AdherenceStatus.MISSED,
            }),
        ]);
    });
    it('uses operational Intake and prevents a false MISSED projection', async () => {
        const intake = {
            patient_medication_id: 'pm1',
            medication_plan_id: 'plan1',
            expected_at: new Date('2026-08-23T08:00:00Z'),
            taken_at: new Date('2026-08-23T08:10:00Z'),
            status: medicationIntakeStatus_enum_1.MedicationIntakeStatus.TAKEN,
        };
        const { service, query } = setup([intake]);
        await service.reconcileRange(from, to, to);
        expect(query.values).toHaveBeenCalledWith([
            expect.objectContaining({
                status: adherence_status_enum_1.AdherenceStatus.TAKEN,
                taken_at: intake.taken_at,
            }),
        ]);
    });
    it('is idempotent through the canonical occurrence unique-key upsert', async () => {
        const { service, query, execute } = setup();
        await service.reconcileRange(from, to, to);
        await service.reconcileRange(from, to, to);
        expect(execute).toHaveBeenCalledTimes(2);
        expect(query.orUpdate).toHaveBeenCalledWith(['medication_plan_id', 'taken_at', 'status'], ['patient_medication_id', 'expected_at']);
    });
});
