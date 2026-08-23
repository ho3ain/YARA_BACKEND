import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DateTime } from 'luxon';
import { Between, Repository } from 'typeorm';
import { ActivityDailyStats } from '../../../entities/activity/activity-daily-stats.entity';
import { ActivityLog } from '../../../entities/activity/activity-log.entity';
import { ActivityPlan } from '../../../entities/activity/activity-plan.entity';
import { ActivityReminderLink } from '../../../entities/activity/activity-reminder-link.entity';
import { ReminderOccurrence } from '../../../entities/reminder/reminder-occurrence.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { ActivityLogStatus } from '../enums/activity-log-status.enum';

@Injectable()
export class ActivityAggregationService {
  constructor(
    @InjectRepository(ActivityDailyStats)
    private readonly statsRepo: Repository<ActivityDailyStats>,
    @InjectRepository(ActivityPlan)
    private readonly planRepo: Repository<ActivityPlan>,
    @InjectRepository(ActivityLog)
    private readonly logRepo: Repository<ActivityLog>,
    @InjectRepository(ActivityReminderLink)
    private readonly linkRepo: Repository<ActivityReminderLink>,
    @InjectRepository(ReminderOccurrence)
    private readonly occurrenceRepo: Repository<ReminderOccurrence>,
  ) {}

  async aggregate(
    planInput: ActivityPlan | string,
    patientInput: Patient | string,
    explicitDate?: string,
  ) {
    let plan: ActivityPlan;
    let patient: Patient;
    let date: string;
    if (typeof planInput === 'string') {
      const loaded = await this.planRepo.findOne({
        where: { id: planInput },
        relations: ['patient'],
      });
      if (!loaded?.patient) return null;
      plan = loaded;
      patient = loaded.patient;
      date = patientInput as string;
    } else {
      plan = planInput;
      patient = patientInput as Patient;
      date = explicitDate as string;
    }
    const day = DateTime.fromISO(date, { zone: patient.timezone });
    const from = day.startOf('day').toUTC().toJSDate();
    const to = day.endOf('day').toUTC().toJSDate();
    const logs = await this.logRepo.find({
      where: {
        activity_plan_id: plan.id,
        patient_id: patient.patient_id,
        logged_at: Between(from, to),
      },
    });
    const link = await this.linkRepo.findOne({
      where: { activity_plan_id: plan.id },
    });
    const expectedCount = link
      ? await this.occurrenceRepo.count({
          where: { reminder_id: link.reminder_id, due_at: Between(from, to) },
        })
      : 0;
    const done = logs.filter((log) => log.status === ActivityLogStatus.DONE);
    const skipped = logs.filter(
      (log) => log.status === ActivityLogStatus.SKIPPED,
    ).length;
    const missed = logs.filter(
      (log) => log.status === ActivityLogStatus.MISSED,
    ).length;
    const total = done.reduce((sum, log) => sum + Number(log.value ?? 0), 0);
    let stats = await this.statsRepo.findOne({
      where: {
        patient_id: patient.patient_id,
        activity_plan_id: plan.id,
        date,
      },
    });
    if (!stats)
      stats = this.statsRepo.create({
        patient_id: patient.patient_id,
        activity_plan_id: plan.id,
        date,
      });
    Object.assign(stats, {
      timezone: patient.timezone,
      total_value: total,
      completion_count: done.length,
      skipped_count: skipped,
      missed_count: missed,
      expected_count: expectedCount,
      completed: done.length > 0,
    });
    return this.statsRepo.save(stats);
  }

  async rebuild(
    plan: ActivityPlan,
    patient: Patient,
    fromDate: string,
    toDate: string,
  ) {
    const results: ActivityDailyStats[] = [];
    let day = DateTime.fromISO(fromDate, { zone: patient.timezone }).startOf(
      'day',
    );
    const end = DateTime.fromISO(toDate, { zone: patient.timezone }).startOf(
      'day',
    );
    while (day <= end) {
      const date = day.toISODate();
      if (date) {
        const stats = await this.aggregate(plan, patient, date);
        if (stats) results.push(stats);
      }
      day = day.plus({ days: 1 });
    }
    return results;
  }
}
