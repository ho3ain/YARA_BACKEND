import { DateTime } from 'luxon';
import { MedicationPlan } from '../../../entities/medication/medication-plan.entity';
import {
  MedicationIntervalUnit,
  MedicationPlanType,
  normalizeMedicationPlanType,
} from '../../medication/contracts/medication-plan-schedule.contract';

const weekdayMap: Record<string, number> = {
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
  sun: 7,
};

function startOfDate(value: Date, timezone: string): DateTime {
  const isoDate = DateTime.fromJSDate(new Date(value), {
    zone: 'utc',
  }).toISODate();
  if (!isoDate) throw new Error('Invalid medication plan start date');
  return DateTime.fromISO(isoDate, { zone: timezone }).startOf('day');
}

function applyTime(day: DateTime, value: string): DateTime {
  const [hour, minute = '0', second = '0'] = value.split(':');
  return day.set({
    hour: Number(hour),
    minute: Number(minute),
    second: Number(second),
    millisecond: 0,
  });
}

function inRange(value: DateTime, from: DateTime, to: DateTime): boolean {
  return (
    value.toMillis() >= from.toMillis() && value.toMillis() <= to.toMillis()
  );
}

/** Pure, deterministic schedule expansion used by recoverable reconciliation. */
export function generateMedicationOccurrences(
  plan: MedicationPlan,
  from: Date,
  to: Date,
  timezone: string,
): Date[] {
  const planType = normalizeMedicationPlanType(plan.plan_type);
  if (!planType || planType === MedicationPlanType.AS_NEEDED) return [];

  const rangeFrom = DateTime.fromJSDate(from).setZone(timezone);
  const rangeTo = DateTime.fromJSDate(to).setZone(timezone);
  const planStart = startOfDate(plan.start_date, timezone);
  const planEnd = plan.end_date
    ? startOfDate(plan.end_date, timezone).endOf('day')
    : rangeTo;
  const effectiveFrom =
    rangeFrom.toMillis() > planStart.toMillis() ? rangeFrom : planStart;
  const effectiveTo =
    rangeTo.toMillis() < planEnd.toMillis() ? rangeTo : planEnd;
  if (effectiveFrom.toMillis() > effectiveTo.toMillis()) return [];

  const times = plan.time_of_day?.length ? plan.time_of_day : ['00:00:00'];
  const results: Date[] = [];

  if (planType === MedicationPlanType.INTERVAL) {
    const count = plan.frequency_count ?? 0;
    const unit = plan.frequency_unit;
    if (count < 1 || !unit) return [];
    let cursor = applyTime(planStart, times[0]);
    let iterations = 0;
    while (
      cursor.toMillis() <= effectiveTo.toMillis() &&
      iterations < 100_000
    ) {
      if (inRange(cursor, effectiveFrom, effectiveTo)) {
        results.push(cursor.toUTC().toJSDate());
      }
      cursor =
        unit === MedicationIntervalUnit.HOUR
          ? cursor.plus({ hours: count })
          : unit === MedicationIntervalUnit.DAY
            ? cursor.plus({ days: count })
            : cursor.plus({ months: count });
      iterations++;
    }
    return results;
  }

  let day = effectiveFrom.startOf('day');
  const specificWeekdays = new Set(
    (plan.specific_days ?? [])
      .map((value) => weekdayMap[value.slice(0, 3).toLowerCase()])
      .filter((value): value is number => value !== undefined),
  );
  while (day.toMillis() <= effectiveTo.toMillis()) {
    let activeDay = true;
    if (planType === MedicationPlanType.SPECIFIC_DAYS) {
      activeDay = specificWeekdays.has(day.weekday);
    }
    if (planType === MedicationPlanType.CYCLIC) {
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
