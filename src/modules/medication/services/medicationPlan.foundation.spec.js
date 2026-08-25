"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const medication_plan_schedule_contract_1 = require("../contracts/medication-plan-schedule.contract");
const medicationPlan_service_1 = require("./medicationPlan.service");
describe('MedicationPlan schedule definition', () => {
    it('creates a plan without creating an expected occurrence timestamp', async () => {
        const repository = {
            create: jest.fn((value) => value),
            save: jest.fn((value) => Promise.resolve(value)),
        };
        const service = new medicationPlan_service_1.MedicationPlanService(repository, {
            getPatientMedicationOrFail: jest.fn().mockResolvedValue({
                patient_medication_id: 'pm1',
            }),
        });
        const result = await service.createMedicationPlan('p1', {
            patient_medication_id: 'pm1',
            plan_type: medication_plan_schedule_contract_1.MedicationPlanType.ONCE_DAILY,
            time_of_day: ['08:00'],
        });
        expect(result.expected_at).toBeNull();
        expect(result.plan_type).toBe(medication_plan_schedule_contract_1.MedicationPlanType.ONCE_DAILY);
        expect(result.start_date).toBeInstanceOf(Date);
    });
});
