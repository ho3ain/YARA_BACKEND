export class DepletionCalculator {
  static calculateDailyRate(doses: number, days: number): number {
    if (days <= 0) return 0;
    return doses / days;
  }

  static estimateDaysLeft(remaining: number, dailyRate: number): number {
    if (dailyRate <= 0) return Infinity;
    return remaining / dailyRate;
  }

  static estimateDepletionDate(
    remaining: number,
    dailyRate: number,
  ): Date | null {
    if (dailyRate <= 0) return null;

    const daysLeft = remaining / dailyRate;

    const ms = daysLeft * 24 * 60 * 60 * 1000;

    return new Date(Date.now() + ms);
  }
}
