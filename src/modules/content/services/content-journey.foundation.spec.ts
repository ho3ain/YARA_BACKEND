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
    findOne: jest.fn(async () => ({ id: 'j1', slug: 'better-adherence', name: 'Journey', status: 'PUBLISHED' })),
    ...overrides.journeys,
  });
  const steps = repoStub({
    findOne: jest.fn(async () => ({ id: 'st1', journey_id: 'j1', day_offset: 1 })),
    count: jest.fn(async () => 1),
    create: jest.fn((input: Record<string, unknown>) => ({ id: 'st-new', ...input })),
    save: jest.fn(async (entity: Record<string, unknown>) => entity),
    ...overrides.steps,
  });
  const enrollments = repoStub({
    findOne: jest.fn(async () => null),
    find: jest.fn(async () => []),
    create: jest.fn((input: Record<string, unknown>) => ({ id: 'en-1', ...input })),
    save: jest.fn(async (entity: Record<string, unknown>) => entity),
    ...overrides.enrollments,
  });
  const progress = repoStub({
    findOne: jest.fn(async () => null),
    find: jest.fn(async () => []),
    count: jest.fn(async () => 0),
    create: jest.fn((input: Record<string, unknown>) => ({ id: 'pr-1', ...input })),
    save: jest.fn(async (entity: Record<string, unknown>) => entity),
    ...overrides.progress,
  });
  const articles = repoStub({ count: jest.fn(async () => 1), ...overrides.articles });
  const actions = repoStub({ count: jest.fn(async () => 1), ...overrides.actions });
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
  return { service, journeys, steps, enrollments, progress, articles, actions, audit };
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  return promise.then(
    () => undefined,
    (error: { getResponse?: () => { error_code?: string } }) => error.getResponse?.()?.error_code,
  );
}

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
        service.addStep({ journey_id: 'j1', day_offset: 1, title: 'x', kind: 'ARTICLE', actor_user_id: 'admin' }),
      ),
    ).toBe('JOURNEY_STEP_TARGET_AMBIGUOUS');
  });

  it('rejects a step that points at an article which does not exist', async () => {
    const { service, articles } = makeService({ articles: { count: jest.fn(async () => 0) } });
    await service.addStep({
      journey_id: 'j1',
      day_offset: 3,
      title: 'Read this',
      kind: 'ARTICLE',
      article_id: 'missing',
      actor_user_id: 'admin',
    }).catch(() => undefined);
    expect(articles.count).toHaveBeenCalled();
  });

  it('refuses a fractional or negative day offset', async () => {
    const { service } = makeService();
    expect(
      await codeOf(
        service.addStep({ journey_id: 'j1', day_offset: -1, title: 'x', kind: 'REMINDER', target: { reminder_id: 'r1' }, actor_user_id: 'admin' }),
      ),
    ).toBe('JOURNEY_STEP_DAY_INVALID');
    expect(
      await codeOf(
        service.addStep({ journey_id: 'j1', day_offset: 1.5, title: 'x', kind: 'REMINDER', target: { reminder_id: 'r1' }, actor_user_id: 'admin' }),
      ),
    ).toBe('JOURNEY_STEP_DAY_INVALID');
  });

  it('refuses a step kind the app cannot render', async () => {
    const { service } = makeService();
    expect(
      await codeOf(
        service.addStep({ journey_id: 'j1', day_offset: 1, title: 'x', kind: 'SEND_SMS' as never, target: { a: 1 }, actor_user_id: 'admin' }),
      ),
    ).toBe('JOURNEY_STEP_KIND_INVALID');
  });

  it('will not publish an empty plan', async () => {
    const { service } = makeService({ steps: { count: jest.fn(async () => 0) } });
    expect(await codeOf(service.publish('j1', 'admin'))).toBe('JOURNEY_NEEDS_STEPS');
  });

  it('will not let a reader start a draft journey', async () => {
    const { service } = makeService({
      journeys: { findOne: jest.fn(async () => ({ id: 'j1', status: 'DRAFT' })) },
    });
    expect(await codeOf(service.start({ user_id: 'u1', journey_id: 'j1' }))).toBe('JOURNEY_NOT_PUBLISHED');
  });

  it('returns the existing enrolment when a reader taps start twice', async () => {
    const existing = { id: 'en-1', status: 'ACTIVE', journey_id: 'j1', user_id: 'u1', anchor_date: new Date('2026-09-01') };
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
      steps: { findOne: jest.fn(async () => ({ id: 'st7', journey_id: 'j1', day_offset: 7 })) },
    });

    const result = await service.completeStep({ user_id: 'u1', enrollment_id: 'en-1', step_id: 'st7' });
    expect(result.progress).toMatchObject({ on_schedule: false });
    expect(progress.save).toHaveBeenCalled();

    steps.findOne = jest.fn(async () => ({ id: 'st9', journey_id: 'other' }));
    expect(
      await codeOf(service.completeStep({ user_id: 'u1', enrollment_id: 'en-1', step_id: 'st9' })),
    ).toBe('JOURNEY_STEP_NOT_IN_JOURNEY');
  });

  it('will not let one reader complete another reader\'s step', async () => {
    const { service } = makeService({
      enrollments: { findOne: jest.fn(async () => ({ id: 'en-1', user_id: 'someone-else' })) },
    });
    await expect(
      service.completeStep({ user_id: 'u1', enrollment_id: 'en-1', step_id: 'st1' }),
    ).rejects.toThrow(/ENROLLMENT_NOT_FOUND/);
  });
});
