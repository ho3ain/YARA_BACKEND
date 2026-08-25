"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const medication_plan_schedule_contract_1 = require("./medication-plan-schedule.contract");
describe('Medication plan schedule contract', () => {
    it.each([
        ['daily', medication_plan_schedule_contract_1.MedicationPlanType.MULTIPLE_TIMES_DAILY],
        ['weekly', medication_plan_schedule_contract_1.MedicationPlanType.SPECIFIC_DAYS],
        ['DEFAULT', medication_plan_schedule_contract_1.MedicationPlanType.AS_NEEDED],
        ['twice_daily', medication_plan_schedule_contract_1.MedicationPlanType.TWICE_DAILY],
    ])('normalizes legacy plan type %s', (input, expected) => {
        expect((0, medication_plan_schedule_contract_1.normalizeMedicationPlanType)(input)).toBe(expected);
    });
    it.each([
        ['HOUR', medication_plan_schedule_contract_1.MedicationIntervalUnit.HOUR],
        ['day', medication_plan_schedule_contract_1.MedicationIntervalUnit.DAY],
        [' month ', medication_plan_schedule_contract_1.MedicationIntervalUnit.MONTH],
    ])('normalizes interval unit %s', (input, expected) => {
        expect((0, medication_plan_schedule_contract_1.normalizeMedicationIntervalUnit)(input)).toBe(expected);
    });
    it('accepts each canonical MVP schedule shape', () => {
        const schedules = [
            { plan_type: medication_plan_schedule_contract_1.MedicationPlanType.ONCE_DAILY, time_of_day: ['08:00'] },
            {
                plan_type: medication_plan_schedule_contract_1.MedicationPlanType.TWICE_DAILY,
                time_of_day: ['08:00', '20:00'],
            },
            { plan_type: medication_plan_schedule_contract_1.MedicationPlanType.AS_NEEDED },
            {
                plan_type: medication_plan_schedule_contract_1.MedicationPlanType.INTERVAL,
                frequency_count: 8,
                frequency_unit: medication_plan_schedule_contract_1.MedicationIntervalUnit.HOUR,
            },
            {
                plan_type: medication_plan_schedule_contract_1.MedicationPlanType.MULTIPLE_TIMES_DAILY,
                time_of_day: ['08:00', '14:00', '20:00'],
            },
            {
                plan_type: medication_plan_schedule_contract_1.MedicationPlanType.SPECIFIC_DAYS,
                specific_days: ['Mon', 'Wed'],
                time_of_day: ['08:00'],
            },
            {
                plan_type: medication_plan_schedule_contract_1.MedicationPlanType.CYCLIC,
                cycle_on_days: 7,
                cycle_off_days: 21,
                time_of_day: ['08:00'],
            },
        ];
        schedules.forEach((schedule) => expect(() => (0, medication_plan_schedule_contract_1.validateMedicationSchedule)(schedule)).not.toThrow());
    });
    it('rejects incomplete schedules', () => {
        expect(() => (0, medication_plan_schedule_contract_1.validateMedicationSchedule)({
            plan_type: medication_plan_schedule_contract_1.MedicationPlanType.TWICE_DAILY,
            time_of_day: ['08:00'],
        })).toThrow(common_1.BadRequestException);
        expect(() => (0, medication_plan_schedule_contract_1.validateMedicationSchedule)({
            plan_type: medication_plan_schedule_contract_1.MedicationPlanType.INTERVAL,
        })).toThrow(common_1.BadRequestException);
        expect(() => (0, medication_plan_schedule_contract_1.validateMedicationSchedule)({
            plan_type: medication_plan_schedule_contract_1.MedicationPlanType.CYCLIC,
            cycle_on_days: 7,
            cycle_off_days: null,
            time_of_day: ['08:00'],
        })).toThrow(common_1.BadRequestException);
    });
});
