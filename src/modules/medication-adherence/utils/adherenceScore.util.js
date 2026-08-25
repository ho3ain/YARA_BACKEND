"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AdherenceScoreUtil = void 0;
const adherence_status_enum_1 = require("../enums/adherence-status.enum");
class AdherenceScoreUtil {
    static calculateScore(taken, missed, late) {
        const total = taken + missed + late;
        if (total === 0) {
            return 100;
        }
        /**
         * Late به اندازه نصف Taken ارزش دارد.
         */
        const weightedTaken = taken + late * 0.5;
        return Math.round((weightedTaken / total) * 100);
    }
    static calculateCurrentStreak(records) {
        let streak = 0;
        const sortedRecords = [...records].sort((a, b) => b.expected_at.getTime() - a.expected_at.getTime());
        for (const record of sortedRecords) {
            if (record.status === adherence_status_enum_1.AdherenceStatus.TAKEN ||
                record.status === adherence_status_enum_1.AdherenceStatus.LATE) {
                streak++;
                continue;
            }
            if (record.status === adherence_status_enum_1.AdherenceStatus.MISSED) {
                break;
            }
        }
        return streak;
    }
}
exports.AdherenceScoreUtil = AdherenceScoreUtil;
