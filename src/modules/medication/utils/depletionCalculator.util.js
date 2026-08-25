"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DepletionCalculator = void 0;
class DepletionCalculator {
    static calculateDailyRate(doses, days) {
        if (days <= 0)
            return 0;
        return doses / days;
    }
    static estimateDaysLeft(remaining, dailyRate) {
        if (dailyRate <= 0)
            return Infinity;
        return remaining / dailyRate;
    }
    static estimateDepletionDate(remaining, dailyRate) {
        if (dailyRate <= 0)
            return null;
        const daysLeft = remaining / dailyRate;
        const ms = daysLeft * 24 * 60 * 60 * 1000;
        return new Date(Date.now() + ms);
    }
}
exports.DepletionCalculator = DepletionCalculator;
