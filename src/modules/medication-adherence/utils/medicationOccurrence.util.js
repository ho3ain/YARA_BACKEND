"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateMedicationOccurrences = generateMedicationOccurrences;
const luxon_1 = require("luxon");
const medication_plan_schedule_contract_1 = require("../../medication/contracts/medication-plan-schedule.contract");
const weekdayMap = {
    mon: 1,
    tue: 2,
    wed: 3,
    thu: 4,
    fri: 5,
    sat: 6,
    sun: 7,
};
function startOfDate(value, timezone) {
    const isoDate = luxon_1.DateTime.fromJSDate(new Date(value), {
        zone: 'utc',
    }).toISODate();
    if (!isoDate)
        throw new Error('Invalid medication plan start date');
    return luxon_1.DateTime.fromISO(isoDate, { zone: timezone }).startOf('day');
}
function applyTime(day, value) {
    const [hour, minute = '0', second = '0'] = value.split(':');
    return day.set({
        hour: Number(hour),
        minute: Number(minute),
        second: Number(second),
        millisecond: 0,
    });
}
function inRange(value, from, to) {
    return (value.toMillis() >= from.toMillis() && value.toMillis() <= to.toMillis());
}
/** Pure, deterministic schedule expansion used by recoverable reconciliation. */
function generateMedicationOccurrences(plan, from, to, timezone) {
    const planType = (0, medication_plan_schedule_contract_1.normalizeMedicationPlanType)(plan.plan_type);
    if (!planType || planType === medication_plan_schedule_contract_1.MedicationPlanType.AS_NEEDED)
        return [];
    const rangeFrom = luxon_1.DateTime.fromJSDate(from).setZone(timezone);
    const rangeTo = luxon_1.DateTime.fromJSDate(to).setZone(timezone);
    const planStart = startOfDate(plan.start_date, timezone);
    const planEnd = plan.end_date
        ? startOfDate(plan.end_date, timezone).endOf('day')
        : rangeTo;
    const effectiveFrom = rangeFrom.toMillis() > planStart.toMillis() ? rangeFrom : planStart;
    const effectiveTo = rangeTo.toMillis() < planEnd.toMillis() ? rangeTo : planEnd;
    if (effectiveFrom.toMillis() > effectiveTo.toMillis())
        return [];
    const times = plan.time_of_day?.length ? plan.time_of_day : ['00:00:00'];
    const results = [];
    if (planType === medication_plan_schedule_contract_1.MedicationPlanType.INTERVAL) {
        const count = plan.frequency_count ?? 0;
        const unit = plan.frequency_unit;
        if (count < 1 || !unit)
            return [];
        let cursor = applyTime(planStart, times[0]);
        let iterations = 0;
        while (cursor.toMillis() <= effectiveTo.toMillis() &&
            iterations < 100000) {
            if (inRange(cursor, effectiveFrom, effectiveTo)) {
                results.push(cursor.toUTC().toJSDate());
            }
            cursor =
                unit === medication_plan_schedule_contract_1.MedicationIntervalUnit.HOUR
                    ? cursor.plus({ hours: count })
                    : unit === medication_plan_schedule_contract_1.MedicationIntervalUnit.DAY
                        ? cursor.plus({ days: count })
                        : cursor.plus({ months: count });
            iterations++;
        }
        return results;
    }
    let day = effectiveFrom.startOf('day');
    const specificWeekdays = new Set((plan.specific_days ?? [])
        .map((value) => weekdayMap[value.slice(0, 3).toLowerCase()])
        .filter((value) => value !== undefined));
    while (day.toMillis() <= effectiveTo.toMillis()) {
        let activeDay = true;
        if (planType === medication_plan_schedule_contract_1.MedicationPlanType.SPECIFIC_DAYS) {
            activeDay = specificWeekdays.has(day.weekday);
        }
        if (planType === medication_plan_schedule_contract_1.MedicationPlanType.CYCLIC) {
            const onDays = plan.cycle_on_days ?? 0;
            const offDays = plan.cycle_off_days ?? 0;
            const cycleLength = onDays + offDays;
            const elapsedDays = Math.floor(day.diff(planStart, 'days').days);
            activeDay =
                cycleLength > 0 &&
                    ((elapsedDays % cycleLength) + cycleLength) % cycleLength < onDays;
        }
        if (activeDay) {
            for (const time of times) {
                const occurrence = applyTime(day, time);
                if (inRange(occurrence, effectiveFrom, effectiveTo)) {
                    results.push(occurrence.toUTC().toJSDate());
                }
            }
        }
        day = day.plus({ days: 1 });
    }
    return results.sort((a, b) => a.getTime() - b.getTime());
}
