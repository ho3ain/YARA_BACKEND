import type { Repository } from 'typeorm';
import {
  CareTask,
  CareTaskConfirmationStatus,
  CareTaskPriority,
  CareTaskStatus,
  CareTaskType,
} from '../entities/care-task.entity';

/**
 * Seed data for Shared Care Tasks (تقویم مشترک مراقبت).
 * Provides rich, realistic test tasks across multiple categories, priorities,
 * and actor/assignee permutations for manual and automated QA.
 */

export interface CareTaskSeedEntry {
  id: string;
  patient_id: string;
  created_by_user_id: string;
  assigned_to_user_id: string;
  title: string;
  description: string;
  task_type: CareTaskType;
  status: CareTaskStatus;
  priority: CareTaskPriority;
  due_at: Date;
  patient_confirmation_required: boolean;
  patient_confirmation_status: CareTaskConfirmationStatus;
}

export const CANONICAL_CARE_TASK_SEEDS: CareTaskSeedEntry[] = [
  {
    id: '11111111-1111-4000-8000-000000000001',
    patient_id: '00000000-0000-4000-8000-000000000001',
    created_by_user_id: '00000000-0000-4000-8000-000000000001',
    assigned_to_user_id: '00000000-0000-4000-8000-000000000001',
    title: 'اندازه‌گیری و ثبت قند خون ناشتا',
    description: 'قبل از صبحانه با گلوکومتر دیجیتال و ثبت در پرونده',
    task_type: CareTaskType.MEASUREMENT,
    status: CareTaskStatus.PENDING,
    priority: CareTaskPriority.HIGH,
    due_at: new Date('2026-11-10T04:30:00Z'),
    patient_confirmation_required: false,
    patient_confirmation_status: CareTaskConfirmationStatus.NONE,
  },
  {
    id: '11111111-1111-4000-8000-000000000002',
    patient_id: '00000000-0000-4000-8000-000000000001',
    created_by_user_id: '00000000-0000-4000-8000-000000000002',
    assigned_to_user_id: '00000000-0000-4000-8000-000000000002',
    title: 'تهیه داروی متفورمین و سرسوزن انسولین',
    description: 'دریافت نسخه از داروخانه دکتر اکبری (خیابان مطهری)',
    task_type: CareTaskType.MEDICATION,
    status: CareTaskStatus.PENDING,
    priority: CareTaskPriority.HIGH,
    due_at: new Date('2026-11-10T08:00:00Z'),
    patient_confirmation_required: false,
    patient_confirmation_status: CareTaskConfirmationStatus.NONE,
  },
  {
    id: '11111111-1111-4000-8000-000000000003',
    patient_id: '00000000-0000-4000-8000-000000000001',
    created_by_user_id: '00000000-0000-4000-8000-000000000002',
    assigned_to_user_id: '00000000-0000-4000-8000-000000000002',
    title: 'همراهی بیمار در نوبت ویزیت متخصص قلب',
    description: 'کلینیک قلب رازی، طبقه ۳، همراه داشتن نوار قلب اخیر الزامی است',
    task_type: CareTaskType.APPOINTMENT,
    status: CareTaskStatus.PENDING,
    priority: CareTaskPriority.URGENT,
    due_at: new Date('2026-11-10T12:30:00Z'),
    patient_confirmation_required: true,
    patient_confirmation_status: CareTaskConfirmationStatus.REQUESTED,
  },
  {
    id: '11111111-1111-4000-8000-000000000004',
    patient_id: '00000000-0000-4000-8000-000000000001',
    created_by_user_id: '00000000-0000-4000-8000-000000000001',
    assigned_to_user_id: '00000000-0000-4000-8000-000000000001',
    title: 'پیاده‌روی سبک و تنفس عمیق ۳۰ دقیقه‌ای',
    description: 'در فضای باز پارک نزدیک منزل با سرعت یکنواخت',
    task_type: CareTaskType.ACTIVITY,
    status: CareTaskStatus.COMPLETED,
    priority: CareTaskPriority.NORMAL,
    due_at: new Date('2026-11-10T14:00:00Z'),
    patient_confirmation_required: false,
    patient_confirmation_status: CareTaskConfirmationStatus.NONE,
  },
  {
    id: '11111111-1111-4000-8000-000000000005',
    patient_id: '00000000-0000-4000-8000-000000000001',
    created_by_user_id: '00000000-0000-4000-8000-000000000002',
    assigned_to_user_id: '00000000-0000-4000-8000-000000000002',
    title: 'بررسی فشارسنج بازویی جدید و کالیبراسیون',
    description: 'مقایسه فشارسنج جدید با مدل استاندارد عقربه‌ای',
    task_type: CareTaskType.GENERAL,
    status: CareTaskStatus.PENDING,
    priority: CareTaskPriority.NORMAL,
    due_at: new Date('2026-11-11T09:00:00Z'),
    patient_confirmation_required: false,
    patient_confirmation_status: CareTaskConfirmationStatus.NONE,
  },
];

/**
 * Idempotently applies canonical care task seed rows to the repository.
 */
export async function applyCareTaskSeed(
  repo: Repository<CareTask>,
  seeds: CareTaskSeedEntry[] = CANONICAL_CARE_TASK_SEEDS,
): Promise<{ inserted: number; updated: number }> {
  let inserted = 0;
  let updated = 0;

  for (const entry of seeds) {
    const existing = await repo.findOne({ where: { id: entry.id } });
    if (existing) {
      await repo.update(entry.id, {
        title: entry.title,
        description: entry.description,
        task_type: entry.task_type,
        status: entry.status,
        priority: entry.priority,
        due_at: entry.due_at,
        patient_confirmation_required: entry.patient_confirmation_required,
      });
      updated++;
    } else {
      const task = repo.create(entry);
      await repo.save(task);
      inserted++;
    }
  }

  return { inserted, updated };
}
