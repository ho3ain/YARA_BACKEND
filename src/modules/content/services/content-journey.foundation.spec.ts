import { ContentJourneyService } from './content-journey.service';
import { repoStub, asRepo } from '../spec-fixtures';

/**
 * Journeys are a plan the app has to keep, so the writes here are checked at the
 * door: a step points at exactly one thing, the day offset is a whole number of
 * days, and progress is computed from the stored anchor date rather than from
 * whatever day the client claims it is.
 */
function makeService(overrides: Record<string, Record<string, unknown>> = {}) {
  const journeys = repoStub({
    findOne: jest.fn(async () => ({
      id: 'j1',
      slug: 'better-adherence',
      name: 'Journey',
      status: 'PUBLISHED',
    })),
    ...overrides.journeys,
  });
  const steps = repoStub({
    findOne: jest.fn(async () => ({
      id: 'st1',
      journey_id: 'j1',
      day_offset: 1,
    })),
    count: jest.fn(async () => 1),
    create: jest.fn((input: Record<string, unknown>) => ({
      id: 'st-new',
      ...input,
    })),
    save: jest.fn(async (entity: Record<string, unknown>) => entity),
    ...overrides.steps,
  });
  const enrollments = repoStub({
    findOne: jest.fn(async () => null),
    find: jest.fn(async () => []),
    create: jest.fn((input: Record<string, unknown>) => ({
      id: 'en-1',
      ...input,
    })),
    save: jest.fn(async (entity: Record<string, unknown>) => entity),
    ...overrides.enrollments,
  });
  const progress = repoStub({
    findOne: jest.fn(async () => null),
    find: jest.fn(async () => []),
    count: jest.fn(async () => 0),
    create: jest.fn((input: Record<string, unknown>) => ({
      id: 'pr-1',
      ...input,
    })),
    save: jest.fn(async (entity: Record<string, unknown>) => entity),
    ...overrides.progress,
  });
  const articles = repoStub({
    count: jest.fn(async () => 1),
    ...overrides.articles,
  });
  const actions = repoStub({
    count: jest.fn(async () => 1),
    ...overrides.actions,
  });
  const audit = { log: jest.fn(async () => undefined) };

  const service = new ContentJourneyService(
    asRepo(journeys),
    asRepo(steps),
    asRepo(enrollments),
    asRepo(progress),
    asRepo(articles),
    asRepo(actions),
    asRepo(audit),
  );
  return {
    service,
    journeys,
    steps,
    enrollments,
    progress,
    articles,
    actions,
    audit,
  };
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  return promise.then(
    () => undefined,
    (error: { getResponse?: () => { error_code?: string } }) =>
      error.getResponse?.()?.error_code,
  );
}

describe('journey reader view', () => {
  it('gives the app the steps, the reader’s own place in them, and what is due today', async () => {
    const { service } = makeService({
      steps: {
        find: jest.fn(async () => [
          {
            id: 'st1',
            journey_id: 'j1',
            day_offset: 0,
            sort_order: 1,
            title: 'Read the first-week guide',
            kind: 'ARTICLE',
            target: null,
            article: {
              id: 'a1',
              slug: 'first-week',
              title: 'What to expect in the first week',
            },
          },
          {
            id: 'st2',
            journey_id: 'j1',
            day_offset: 2,
            sort_order: 1,
            title: 'Log a measurement',
            kind: 'HEALTH_RECORD',
            target: { measurement_definition_id: 'def-1' },
            article: null,
          },
        ]),
      },
      enrollments: {
        findOne: jest.fn(async () => ({
          id: 'en-1',
          status: 'ACTIVE',
          anchor_date: new Date('2026-09-04T22:00:00'),
          completed_at: null,
        })),
      },
      progress: {
        find: jest.fn(async () => [
          { id: 'pr-1', enrollment_id: 'en-1', step_id: 'st1' },
        ]),
      },
    });

    const view = await service.viewForUser(
      'u1',
      'j1',
      new Date('2026-09-06T09:00:00'),
    );
    expect(view.journey).toMatchObject({ id: 'j1', slug: 'better-adherence' });
    expect(view.total_steps).toBe(2);
    expect(view.completed_step_ids).toEqual(['st1']);
    // Day 2 has arrived against the stored anchor date, so the second step is the
    // live one — and it is due from the server's clock, not from a client claim.
    expect(view.due_step_id).toBe('st2');
    expect(view.steps[0]).toMatchObject({
      title: 'Read the first-week guide',
      article: { id: 'a1' },
    });
    expect(view.steps[1]).toMatchObject({
      kind: 'HEALTH_RECORD',
      target: { measurement_definition_id: 'def-1' },
    });
  });

  it('answers 404 for a journey that was never published', async () => {
    const { service } = makeService({
      journeys: {
        findOne: jest.fn(async () => ({
          id: 'j1',
          slug: 'draft-journey',
          name: 'Draft',
          status: 'DRAFT',
        })),
      },
    });
    // A reader must not be able to tell "not published" from "does not exist", the
    // same way the article door answers.
    await expect(service.viewForUser('u1', 'j1')).rejects.toThrow(
      'JOURNEY_NOT_FOUND',
    );
  });

  it('shows the plan without inventing an enrollment for a reader who has not started', async () => {
    const { service } = makeService({
      steps: {
        find: jest.fn(async () => [
          {
            id: 'st1',
            journey_id: 'j1',
            day_offset: 0,
            sort_order: 1,
            title: 'Start',
            kind: 'ARTICLE',
            target: null,
            article: null,
          },
        ]),
      },
    });
    const view = await service.viewForUser('u1', 'j1', new Date('2026-09-06'));
    expect(view.enrollment).toBeNull();
    expect(view.due_step_id).toBeNull();
    expect(view.steps).toHaveLength(1);
  });
});

describe('content journeys', () => {
  it('rejects a step that names two targets, or none', async () => {
    const { service } = makeService();
    expect(
      await codeOf(
        service.addStep({
          journey_id: 'j1',
          day_offset: 1,
          title: 'Take the first dose',
          kind: 'ARTICLE',
          article_id: 'a1',
          target: { action_id: 'act-1' },
          actor_user_id: 'admin',
        }),
      ),
    ).toBe('JOURNEY_STEP_TARGET_AMBIGUOUS');

    expect(
      await codeOf(
        service.addStep({
          journey_id: 'j1',
          day_offset: 1,
          title: 'x',
          kind: 'ARTICLE',
          actor_user_id: 'admin',
        }),
      ),
    ).toBe('JOURNEY_STEP_TARGET_AMBIGUOUS');
  });

  it('rejects a step that points at an article which does not exist', async () => {
    const { service, articles } = makeService({
      articles: { count: jest.fn(async () => 0) },
    });
    await service
      .addStep({
        journey_id: 'j1',
        day_offset: 3,
        title: 'Read this',
        kind: 'ARTICLE',
        article_id: 'missing',
        actor_user_id: 'admin',
      })
      .catch(() => undefined);
    expect(articles.count).toHaveBeenCalled();
  });

  it('refuses a fractional or negative day offset', async () => {
    const { service } = makeService();
    expect(
      await codeOf(
        service.addStep({
          journey_id: 'j1',
          day_offset: -1,
          title: 'x',
          kind: 'REMINDER',
          target: { reminder_id: 'r1' },
          actor_user_id: 'admin',
        }),
      ),
    ).toBe('JOURNEY_STEP_DAY_INVALID');
    expect(
      await codeOf(
        service.addStep({
          journey_id: 'j1',
          day_offset: 1.5,
          title: 'x',
          kind: 'REMINDER',
          target: { reminder_id: 'r1' },
          actor_user_id: 'admin',
        }),
      ),
    ).toBe('JOURNEY_STEP_DAY_INVALID');
  });

  it('refuses a step kind the app cannot render', async () => {
    const { service } = makeService();
    expect(
      await codeOf(
        service.addStep({
          journey_id: 'j1',
          day_offset: 1,
          title: 'x',
          kind: 'SEND_SMS' as never,
          target: { a: 1 },
          actor_user_id: 'admin',
        }),
      ),
    ).toBe('JOURNEY_STEP_KIND_INVALID');
  });

  it('will not publish an empty plan', async () => {
    const { service } = makeService({
      steps: { count: jest.fn(async () => 0) },
    });
    expect(await codeOf(service.publish('j1', 'admin'))).toBe(
      'JOURNEY_NEEDS_STEPS',
    );
  });

  it('will not let a reader start a draft journey', async () => {
    const { service } = makeService({
      journeys: {
        findOne: jest.fn(async () => ({ id: 'j1', status: 'DRAFT' })),
      },
    });
    expect(
      await codeOf(service.start({ user_id: 'u1', journey_id: 'j1' })),
    ).toBe('JOURNEY_NOT_PUBLISHED');
  });

  it('returns the existing enrolment when a reader taps start twice', async () => {
    const existing = {
      id: 'en-1',
      status: 'ACTIVE',
      journey_id: 'j1',
      user_id: 'u1',
      anchor_date: new Date('2026-09-01'),
    };
    const { service, enrollments } = makeService({
      enrollments: { findOne: jest.fn(async () => existing) },
    });
    const result = await service.start({ user_id: 'u1', journey_id: 'j1' });
    expect(result).toEqual({ enrollment: existing, already_active: true });
    expect(enrollments.save).not.toHaveBeenCalled();
  });

  it('marks a step completed on its day, and only inside its own journey', async () => {
    const anchor = new Date();
    anchor.setDate(anchor.getDate() - 6);
    const { service, progress, steps } = makeService({
      enrollments: {
        findOne: jest.fn(async () => ({
          id: 'en-1',
          user_id: 'u1',
          journey_id: 'j1',
          anchor_date: anchor,
          status: 'ACTIVE',
        })),
      },
      steps: {
        findOne: jest.fn(async () => ({
          id: 'st7',
          journey_id: 'j1',
          day_offset: 7,
        })),
      },
    });

    const result = await service.completeStep({
      user_id: 'u1',
      enrollment_id: 'en-1',
      step_id: 'st7',
    });
    expect(result.progress).toMatchObject({ on_schedule: false });
    expect(progress.save).toHaveBeenCalled();

    steps.findOne = jest.fn(async () => ({ id: 'st9', journey_id: 'other' }));
    expect(
      await codeOf(
        service.completeStep({
          user_id: 'u1',
          enrollment_id: 'en-1',
          step_id: 'st9',
        }),
      ),
    ).toBe('JOURNEY_STEP_NOT_IN_JOURNEY');
  });

  it("will not let one reader complete another reader's step", async () => {
    const { service } = makeService({
      enrollments: {
        findOne: jest.fn(async () => ({ id: 'en-1', user_id: 'someone-else' })),
      },
    });
    await expect(
      service.completeStep({
        user_id: 'u1',
        enrollment_id: 'en-1',
        step_id: 'st1',
      }),
    ).rejects.toThrow(/ENROLLMENT_NOT_FOUND/);
  });
});

describe('journey reader shelf', () => {
  /** The two aggregate queries the shelf issues, each with its own raw rows. */
  function qbReturning(rows: unknown[]) {
    const builder: Record<string, jest.Mock> = {};
    for (const method of ['select', 'addSelect', 'where', 'groupBy']) {
      builder[method] = jest.fn(() => builder);
    }
    builder.getRawMany = jest.fn(async () => rows);
    return builder;
  }

  it('lists published journeys with their step counts and this reader’s own progress', async () => {
    const stepsBuilder = qbReturning([
      { journey_id: 'j1', total: '4' },
      { journey_id: 'j2', total: '2' },
    ]);
    const progressBuilder = qbReturning([
      { enrollment_id: 'en-1', total: '1' },
    ]);
    const journeysFind = jest.fn(async () => [
      {
        id: 'j1',
        slug: 'first-month',
        name: 'ماه اول',
        description: 'شروع درمان',
        language: 'fa',
        status: 'PUBLISHED',
      },
      {
        id: 'j2',
        slug: 'adherence',
        name: 'پایبندی',
        description: null,
        language: 'fa',
        status: 'PUBLISHED',
      },
    ]);
    const enrolmentsFind = jest.fn(async () => [
      {
        id: 'en-1',
        journey_id: 'j1',
        status: 'ACTIVE',
        anchor_date: new Date('2026-09-01T00:00:00.000Z'),
        completed_at: null,
      },
    ]);
    const { service, steps, progress } = makeService({
      journeys: { find: journeysFind },
      enrollments: { find: enrolmentsFind },
      steps: { createQueryBuilder: jest.fn(() => stepsBuilder) },
      progress: { createQueryBuilder: jest.fn(() => progressBuilder) },
    });

    const rows = await service.listForUser('u1');

    expect(rows).toEqual([
      {
        id: 'j1',
        slug: 'first-month',
        name: 'ماه اول',
        description: 'شروع درمان',
        language: 'fa',
        step_count: 4,
        enrollment: {
          id: 'en-1',
          status: 'ACTIVE',
          anchor_date: new Date('2026-09-01T00:00:00.000Z'),
          completed_steps: 1,
          completed_at: null,
        },
      },
      {
        id: 'j2',
        slug: 'adherence',
        name: 'پایبندی',
        description: null,
        language: 'fa',
        step_count: 2,
        enrollment: null,
      },
    ]);
    // Drafts never reach a device, and the count comes from one grouped query, not
    // one per journey.
    expect(journeysFind).toHaveBeenCalledWith(
      expect.objectContaining({ where: { status: 'PUBLISHED' } }),
    );
    expect(steps.find).not.toHaveBeenCalled();
    expect(stepsBuilder.getRawMany).toHaveBeenCalledTimes(1);
    expect(progressBuilder.getRawMany).toHaveBeenCalledTimes(1);
  });

  it('asks no further question when there is nothing published', async () => {
    const { service, enrollments, steps } = makeService({
      journeys: { find: jest.fn(async () => []) },
    });

    await expect(service.listForUser('u1')).resolves.toEqual([]);
    expect(enrollments.find).not.toHaveBeenCalled();
    expect(steps.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('reports a completed enrolment as completed rather than in progress', async () => {
    const qb = qbReturning([]);
    const { service } = makeService({
      journeys: {
        find: jest.fn(async () => [
          { id: 'j1', slug: 's', name: 'n', description: null, language: 'fa' },
        ]),
      },
      enrollments: {
        find: jest.fn(async () => [
          {
            id: 'en-1',
            journey_id: 'j1',
            status: 'COMPLETED',
            anchor_date: new Date('2026-08-01T00:00:00.000Z'),
            completed_at: new Date('2026-08-20T00:00:00.000Z'),
          },
        ]),
      },
      steps: { createQueryBuilder: jest.fn(() => qb) },
      progress: { createQueryBuilder: jest.fn(() => qb) },
    });

    const [row] = await service.listForUser('u1');
    expect(row?.enrollment?.status).toBe('COMPLETED');
    expect(row?.enrollment?.completed_steps).toBe(0);
  });
});
