"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MedicationIntervalUnit = exports.MedicationPlanType = void 0;
exports.normalizeMedicationPlanType = normalizeMedicationPlanType;
exports.normalizeMedicationIntervalUnit = normalizeMedicationIntervalUnit;
exports.validateMedicationSchedule = validateMedicationSchedule;
const common_1 = require("@nestjs/common");
var MedicationPlanType;
(function (MedicationPlanType) {
    MedicationPlanType["ONCE_DAILY"] = "once_daily";
    MedicationPlanType["TWICE_DAILY"] = "twice_daily";
    MedicationPlanType["AS_NEEDED"] = "as_needed";
    MedicationPlanType["INTERVAL"] = "interval";
    MedicationPlanType["MULTIPLE_TIMES_DAILY"] = "multiple_times_daily";
    MedicationPlanType["SPECIFIC_DAYS"] = "specific_days";
    MedicationPlanType["CYCLIC"] = "cyclic";
})(MedicationPlanType || (exports.MedicationPlanType = MedicationPlanType = {}));
var MedicationIntervalUnit;
(function (MedicationIntervalUnit) {
    MedicationIntervalUnit["HOUR"] = "hour";
    MedicationIntervalUnit["DAY"] = "day";
    MedicationIntervalUnit["MONTH"] = "month";
})(MedicationIntervalUnit || (exports.MedicationIntervalUnit = MedicationIntervalUnit = {}));
const legacyPlanTypeMap = {
    daily: MedicationPlanType.MULTIPLE_TIMES_DAILY,
    weekly: MedicationPlanType.SPECIFIC_DAYS,
    default: MedicationPlanType.AS_NEEDED,
};
function normalizeMedicationPlanType(value) {
    if (typeof value !== 'string')
        return null;
    const normalized = value.trim().toLowerCase();
    return (legacyPlanTypeMap[normalized] ??
        (Object.values(MedicationPlanType).includes(normalized)
            ? normalized
            : null));
}
function normalizeMedicationIntervalUnit(value) {
    if (typeof value !== 'string')
        return null;
    const normalized = value.trim().toLowerCase();
    return Object.values(MedicationIntervalUnit).includes(normalized)
        ? normalized
        : null;
}
function validateMedicationSchedule(schedule) {
    const times = schedule.time_of_day ?? [];
    const days = schedule.specific_days ?? [];
    switch (schedule.plan_type) {
        case MedicationPlanType.ONCE_DAILY:
            if (times.length !== 1) {
                throw new common_1.BadRequestException('once_daily requires exactly one time');
            }
            return;
        case MedicationPlanType.TWICE_DAILY:
            if (times.length !== 2) {
                throw new common_1.BadRequestException('twice_daily requires exactly two times');
            }
            return;
        case MedicationPlanType.MULTIPLE_TIMES_DAILY:
            if (times.length < 1) {
                throw new common_1.BadRequestException('multiple_times_daily requires at least one time');
            }
            return;
        case MedicationPlanType.SPECIFIC_DAYS:
            if (days.length < 1 || times.length < 1) {
                throw new common_1.BadRequestException('specific_days requires days and at least one time');
            }
            return;
        case MedicationPlanType.INTERVAL:
            if (!schedule.frequency_count ||
                schedule.frequency_count < 1 ||
                !schedule.frequency_unit) {
                throw new common_1.BadRequestException('interval requires positive frequency_count and frequency_unit');
            }
            return;
        case MedicationPlanType.CYCLIC:
            if (!schedule.cycle_on_days ||
                schedule.cycle_on_days < 1 ||
                !schedule.cycle_off_days ||
                schedule.cycle_off_days < 1 ||
                times.length < 1) {
                throw new common_1.BadRequestException('cyclic requires positive on/off days and at least one time');
            }
            return;
        case MedicationPlanType.AS_NEEDED:
            return;
    }
}
