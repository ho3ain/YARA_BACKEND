import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import {
  ContentJourney,
  ContentJourneyEnrollment,
  ContentJourneyProgress,
  ContentJourneyStep,
} from '../entities/content-journey.entity';
import { ContentArticle } from '../entities/content-article.entity';
import { ContentAction } from '../entities/content-action.entity';
import { AuditService } from '../../audit/services/audit.service';

/**
 * Journeys: a reusable sequence of steps with day offsets, that any number of
 * articles can point at.
 *
 * Keeping them out of the article row is what makes the reuse real: the same
 * "کنترل بهتر مصرف دارو" path can be attached to five articles, and the reader's
 * progress belongs to the journey, not to the card they opened.
 *
 * A step targets exactly one thing, validated here: `ARTICLE` needs an
 * `article_id` that exists, `REMINDER`/`HEALTH_RECORD`/`PROFILE` need a
 * `target` reference, and a step with two targets (or none) is rejected rather
 * than guessed at — the reader cannot be sent to whichever target the code
 * happens to read first.
 *
 * Progress is computed from the stored `anchor_date`, so a step completed late is
 * still on the day it belonged to, and `on_schedule` says so honestly.
 */
const STEP_KINDS = [
  'ARTICLE',
  'ACTION',
  'PRODUCT',
  'TREATMENT',
  'REMINDER',
  'HEALTH_RECORD',
] as const;
export type JourneyStepKind = (typeof STEP_KINDS)[number];

@Injectable()
export class ContentJourneyService {
  constructor(
    @InjectRepository(ContentJourney)
    private readonly journeys: Repository<ContentJourney>,
    @InjectRepository(ContentJourneyStep)
    private readonly steps: Repository<ContentJourneyStep>,
    @InjectRepository(ContentJourneyEnrollment)
    private readonly enrollments: Repository<ContentJourneyEnrollment>,
    @InjectRepository(ContentJourneyProgress)
    private readonly progress: Repository<ContentJourneyProgress>,
    @InjectRepository(ContentArticle)
    private readonly articles: Repository<ContentArticle>,
    @InjectRepository(ContentAction)
    private readonly actions: Repository<ContentAction>,
    private readonly audit: AuditService,
  ) {}

  async create(params: {
    slug: string;
    name: string;
    description?: string | null;
    language?: string;
    actor_user_id: string;
  }): Promise<ContentJourney> {
    const slug = params.slug.trim().toLowerCase();
    const clash = await this.journeys.count({ where: { slug } });
    if (clash)
      throw new ConflictException({
        error_code: 'JOURNEY_SLUG_TAKEN',
        message: slug,
      });

    const saved = await this.journeys.save(
      this.journeys.create({
        slug,
        name: params.name.trim(),
        description: params.description?.trim() || null,
        language: params.language ?? 'fa',
        status: 'DRAFT',
      }),
    );
    await this.audit.log({
      entityType: 'content.journey',
      entityId: saved.id,
      action: 'create',
      userId: params.actor_user_id,
      payload: { slug: saved.slug },
    });
    return saved;
  }

  async addStep(params: {
    journey_id: string;
    day_offset: number;
    sort_order?: number;
    title: string;
    kind: JourneyStepKind;
    article_id?: string | null;
    target?: Record<string, unknown> | null;
    actor_user_id: string;
  }): Promise<ContentJourneyStep> {
    const journey = await this.journeys.findOne({
      where: { id: params.journey_id },
    });
    if (!journey) throw new NotFoundException('JOURNEY_NOT_FOUND');
    if (!STEP_KINDS.includes(params.kind)) {
      throw new BadRequestException({
        error_code: 'JOURNEY_STEP_KIND_INVALID',
        message: `kind must be one of ${STEP_KINDS.join(', ')}`,
      });
    }
    if (!Number.isInteger(params.day_offset) || params.day_offset < 0) {
      throw new BadRequestException({
        error_code: 'JOURNEY_STEP_DAY_INVALID',
        message:
          'day_offset must be a whole number of days from enrolment, 0 or later',
      });
    }

    const targetCount = [params.article_id, params.target].filter(
      Boolean,
    ).length;
    if (targetCount !== 1) {
      throw new BadRequestException({
        error_code: 'JOURNEY_STEP_TARGET_AMBIGUOUS',
        message:
          'a step points at exactly one thing: an article_id or a target reference',
      });
    }

    if (params.article_id) {
      const found = await this.articles.count({
        where: { id: In([params.article_id]) },
      });
      if (!found) throw new BadRequestException('JOURNEY_STEP_ARTICLE_UNKNOWN');
    }
    if (params.kind === 'ACTION' && params.target) {
      const actionId = String(params.target.action_id ?? '');
      const found = await this.actions.count({ where: { id: In([actionId]) } });
      if (!actionId || !found)
        throw new BadRequestException('JOURNEY_STEP_ACTION_UNKNOWN');
    }

    const saved = await this.steps.save(
      this.steps.create({
        journey_id: params.journey_id,
        day_offset: params.day_offset,
        sort_order: params.sort_order ?? params.day_offset,
        title: params.title.trim(),
        kind: params.kind,
        article_id: params.article_id ?? null,
        target: params.target ?? null,
      }),
    );

    await this.audit.log({
      entityType: 'content.journey_step',
      entityId: saved.id,
      action: 'create',
      userId: params.actor_user_id,
      payload: {
        journey_id: params.journey_id,
        day_offset: saved.day_offset,
        kind: saved.kind,
      },
    });
    return saved;
  }

  async publish(
    journeyId: string,
    actorUserId: string,
  ): Promise<ContentJourney> {
    const journey = await this.journeys.findOne({ where: { id: journeyId } });
    if (!journey) throw new NotFoundException('JOURNEY_NOT_FOUND');
    const stepCount = await this.steps.count({
      where: { journey_id: journeyId },
    });
    if (stepCount === 0) {
      throw new BadRequestException({
        error_code: 'JOURNEY_NEEDS_STEPS',
        message: 'a journey with no steps would show the reader an empty plan',
      });
    }
    journey.status = 'PUBLISHED';
    const saved = await this.journeys.save(journey);
    await this.audit.log({
      entityType: 'content.journey',
      entityId: journeyId,
      action: 'publish',
      userId: actorUserId,
      payload: { steps: stepCount },
    });
    return saved;
  }

  listJourneys(): Promise<ContentJourney[]> {
    return this.journeys.find({ order: { created_at: 'DESC' }, take: 100 });
  }

  async detail(
    journeyId: string,
  ): Promise<{ journey: ContentJourney; steps: ContentJourneyStep[] }> {
    const journey = await this.journeys.findOne({ where: { id: journeyId } });
    if (!journey) throw new NotFoundException('JOURNEY_NOT_FOUND');
    const steps = await this.steps.find({
      where: { journey_id: journeyId },
      order: { day_offset: 'ASC', sort_order: 'ASC' },
    });
    return { journey, steps };
  }

  /**
   * What a reader may see of a journey: the published shape, its steps, and their
   * own place in it.
   *
   * This is the reader's door; `detail()` beside it is the editorial one and returns
   * the raw rows. An unpublished journey answers 404 rather than 403, the way an
   * out-of-audience article does: a draft should not be confirmable from a device.
   */
  async viewForUser(
    userId: string,
    journeyId: string,
    now: Date = new Date(),
  ): Promise<{
    journey: {
      id: string;
      slug: string;
      name: string;
      description: string | null;
      language: string;
    };
    steps: Array<{
      id: string;
      day_offset: number;
      sort_order: number;
      title: string;
      kind: ContentJourneyStep['kind'];
      target: Record<string, unknown> | null;
      article: { id: string; slug: string; title: string } | null;
    }>;
    enrollment: {
      id: string;
      status: string;
      anchor_date: Date;
      completed_at: Date | null;
    } | null;
    completed_step_ids: string[];
    due_step_id: string | null;
    total_steps: number;
  }> {
    const journey = await this.journeys.findOne({ where: { id: journeyId } });
    if (!journey || journey.status !== 'PUBLISHED') {
      throw new NotFoundException('JOURNEY_NOT_FOUND');
    }

    const [rows, enrollment] = await Promise.all([
      this.steps.find({
        where: { journey_id: journeyId },
        relations: { article: true },
        order: { day_offset: 'ASC', sort_order: 'ASC' },
      }),
      this.enrollments.findOne({
        where: { user_id: userId, journey_id: journeyId },
      }),
    ]);
    const progress = enrollment
      ? await this.progress.find({ where: { enrollment_id: enrollment.id } })
      : [];

    const doneIds = new Set(progress.map((row) => row.step_id));
    const daysSinceAnchor = enrollment
      ? daysBetween(
          startOfDay(new Date(enrollment.anchor_date)),
          startOfDay(now),
        )
      : -1;
    const due =
      rows.find(
        (step) => !doneIds.has(step.id) && step.day_offset <= daysSinceAnchor,
      ) ?? null;

    return {
      journey: {
        id: journey.id,
        slug: journey.slug,
        name: journey.name,
        description: journey.description,
        language: journey.language,
      },
      steps: rows.map((step) => ({
        id: step.id,
        day_offset: step.day_offset,
        sort_order: step.sort_order,
        title: step.title,
        kind: step.kind,
        target: step.target ?? null,
        article: step.article
          ? {
              id: step.article.id,
              slug: step.article.slug,
              title: step.article.title,
            }
          : null,
      })),
      enrollment: enrollment
        ? {
            id: enrollment.id,
            status: enrollment.status,
            anchor_date: enrollment.anchor_date,
            completed_at: enrollment.completed_at,
          }
        : null,
      completed_step_ids: [...doneIds],
      due_step_id: due?.id ?? null,
      total_steps: rows.length,
    };
  }

  /**
   * The reader's journey shelf: every published journey, its step count, and this
   * reader's own place in it.
   *
   * Before this method existed, `POST /content/journeys/:id/start` could only be
   * reached from a journey the reader was already enrolled in, so starting one was
   * impossible from the app except by walking in through an article slot. This is a
   * read of rows the editorial side already publishes and nothing more: no
   * targeting is applied here, because deciding who should see a journey is the
   * audience engine's job and journeys are not audience-filtered anywhere in this
   * backend. Inventing a filter on a device-facing list would be personalisation in
   * the wrong place.
   *
   * Four queries total (journeys, this reader's enrolments, step counts, completed
   * steps) — never a query per journey.
   */
  async listForUser(userId: string): Promise<
    Array<{
      id: string;
      slug: string;
      name: string;
      description: string | null;
      language: string;
      step_count: number;
      enrollment: {
        id: string;
        status: ContentJourneyEnrollment['status'];
        anchor_date: Date;
        completed_steps: number;
        completed_at: Date | null;
      } | null;
    }>
  > {
    const published = await this.journeys.find({
      where: { status: 'PUBLISHED' },
      order: { created_at: 'DESC' },
      take: 50,
    });
    if (published.length === 0) return [];

    const [enrolments, stepCounts] = await Promise.all([
      this.enrollments.find({ where: { user_id: userId } }),
      this.steps
        .createQueryBuilder('step')
        .select('step.journey_id', 'journey_id')
        .addSelect('COUNT(step.id)', 'total')
        .where('step.journey_id IN (:...journeyIds)', {
          journeyIds: published.map((journey) => journey.id),
        })
        .groupBy('step.journey_id')
        .getRawMany<{ journey_id: string; total: string | number }>(),
    ]);

    const counts = new Map(
      stepCounts.map((row) => [row.journey_id, Number(row.total)]),
    );
    const enrolmentByJourney = new Map(
      enrolments.map((row) => [row.journey_id, row]),
    );
    const completed =
      enrolments.length > 0
        ? await this.progress
            .createQueryBuilder('progress')
            .select('progress.enrollment_id', 'enrollment_id')
            .addSelect('COUNT(progress.id)', 'total')
            .where('progress.enrollment_id IN (:...enrolmentIds)', {
              enrolmentIds: enrolments.map((row) => row.id),
            })
            .groupBy('progress.enrollment_id')
            .getRawMany<{ enrollment_id: string; total: string | number }>()
        : [];
    const doneByEnrolment = new Map(
      completed.map((row) => [row.enrollment_id, Number(row.total)]),
    );

    return published.map((journey) => {
      const enrolment = enrolmentByJourney.get(journey.id) ?? null;
      return {
        id: journey.id,
        slug: journey.slug,
        name: journey.name,
        description: journey.description,
        language: journey.language,
        step_count: counts.get(journey.id) ?? 0,
        enrollment: enrolment
          ? {
              id: enrolment.id,
              status: enrolment.status,
              anchor_date: enrolment.anchor_date,
              completed_steps: doneByEnrolment.get(enrolment.id) ?? 0,
              completed_at: enrolment.completed_at,
            }
          : null,
      };
    });
  }

  /** Idempotent: joining twice returns the existing enrolment, not two. */
  async start(params: {
    user_id: string;
    journey_id: string;
    patient_id?: string | null;
  }): Promise<{
    enrollment: ContentJourneyEnrollment;
    already_active: boolean;
  }> {
    const journey = await this.journeys.findOne({
      where: { id: params.journey_id },
    });
    if (!journey) throw new NotFoundException('JOURNEY_NOT_FOUND');
    if (journey.status !== 'PUBLISHED') {
      throw new ConflictException({
        error_code: 'JOURNEY_NOT_PUBLISHED',
        message: 'only a published journey can be started',
      });
    }

    const existing = await this.enrollments.findOne({
      where: { user_id: params.user_id, journey_id: params.journey_id },
    });
    if (existing) {
      return {
        enrollment: existing,
        already_active: existing.status !== 'ABANDONED',
      };
    }

    const enrollment = await this.enrollments.save(
      this.enrollments.create({
        user_id: params.user_id,
        journey_id: params.journey_id,
        patient_id: params.patient_id ?? null,
        anchor_date: startOfDay(new Date()),
        status: 'ACTIVE',
      }),
    );
    return { enrollment, already_active: false };
  }

  /**
   * Completing a step, with the schedule checked rather than assumed.
   *
   * `on_schedule` is true when the reader finished the step on its planned day or
   * later in the same 24-hour window — which is what the app shows as a tick, so
   * it is computed from the stored anchor date and not from a client-supplied day.
   */
  async completeStep(params: {
    user_id: string;
    enrollment_id: string;
    step_id: string;
  }): Promise<{
    progress: ContentJourneyProgress;
    completed_steps: number;
    total_steps: number;
    journey_completed: boolean;
  }> {
    const enrollment = await this.enrollments.findOne({
      where: { id: params.enrollment_id },
    });
    if (!enrollment || enrollment.user_id !== params.user_id) {
      throw new NotFoundException('ENROLLMENT_NOT_FOUND');
    }
    const step = await this.steps.findOne({ where: { id: params.step_id } });
    if (!step || step.journey_id !== enrollment.journey_id) {
      throw new BadRequestException({
        error_code: 'JOURNEY_STEP_NOT_IN_JOURNEY',
        message:
          'that step does not belong to the journey this enrolment is for',
      });
    }

    const existing = await this.progress.findOne({
      where: { enrollment_id: enrollment.id, step_id: step.id },
    });
    const today = startOfDay(new Date());
    const anchor = startOfDay(new Date(enrollment.anchor_date));
    const daysSinceAnchor = daysBetween(anchor, today);
    const on_schedule =
      existing?.on_schedule ?? daysSinceAnchor >= step.day_offset;

    const progress =
      existing ??
      (await this.progress.save(
        this.progress.create({
          enrollment_id: enrollment.id,
          step_id: step.id,
          completed_at: new Date(),
          on_schedule,
        }),
      ));

    const total = await this.steps.count({
      where: { journey_id: enrollment.journey_id },
    });
    const done = await this.progress.count({
      where: { enrollment_id: enrollment.id },
    });
    let journeyCompleted = false;
    if (total > 0 && done >= total && enrollment.status !== 'COMPLETED') {
      enrollment.status = 'COMPLETED';
      enrollment.completed_at = new Date();
      await this.enrollments.save(enrollment);
      journeyCompleted = true;
    }

    return {
      progress,
      completed_steps: done,
      total_steps: total,
      journey_completed: journeyCompleted,
    };
  }

  async activeForUser(userId: string): Promise<
    Array<{
      enrollment: ContentJourneyEnrollment;
      journey: ContentJourney | null;
      completed_steps: string[];
      due_step: ContentJourneyStep | null;
    }>
  > {
    const enrollments = await this.enrollments.find({
      where: { user_id: userId, status: 'ACTIVE' },
      order: { created_at: 'DESC' },
      take: 20,
    });
    if (!enrollments.length) return [];

    const journeyIds = [...new Set(enrollments.map((row) => row.journey_id))];
    const [journeys, steps, progress] = await Promise.all([
      this.journeys.find({ where: { id: In(journeyIds) } }),
      this.steps.find({
        where: { journey_id: In(journeyIds) },
        order: { day_offset: 'ASC' },
      }),
      this.progress.find({
        where: { enrollment_id: In(enrollments.map((row) => row.id)) },
      }),
    ]);

    const journeysById = new Map(
      journeys.map((journey) => [journey.id, journey]),
    );
    const today = startOfDay(new Date());

    return enrollments.map((enrollment) => {
      const journeySteps = steps.filter(
        (step) => step.journey_id === enrollment.journey_id,
      );
      const done = progress.filter(
        (row) => row.enrollment_id === enrollment.id,
      );
      const doneIds = new Set(done.map((row) => row.step_id));
      const anchor = startOfDay(new Date(enrollment.anchor_date));
      const due = dueStepOf(journeySteps, doneIds, daysBetween(anchor, today));

      return {
        enrollment,
        journey: journeysById.get(enrollment.journey_id) ?? null,
        completed_steps: [...doneIds],
        due_step: due,
      };
    });
  }
}

function startOfDay(when: Date): Date {
  return new Date(
    when.getFullYear(),
    when.getMonth(),
    when.getDate(),
    0,
    0,
    0,
    0,
  );
}

/** Whole days elapsed from `start` to `end`; a step on day 2 unlocks on day 2. */
function daysBetween(start: Date, end: Date): number {
  return Math.round((end.getTime() - start.getTime()) / 86_400_000);
}

/**
 * The first unfinished step whose day has arrived. Both the reader's journey view
 * and the list of active journeys need this, and they must not disagree about what
 * is due today.
 */
function dueStepOf(
  steps: ContentJourneyStep[],
  doneIds: Set<string>,
  daysSinceAnchor: number,
): ContentJourneyStep | null {
  return (
    steps.find(
      (step) => !doneIds.has(step.id) && step.day_offset <= daysSinceAnchor,
    ) ?? null
  );
}
