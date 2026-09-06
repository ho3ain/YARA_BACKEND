import { BadRequestException, NotFoundException } from '@nestjs/common';

import { ContentSlotService } from './content-slot.service';
import { ContentActionKind, ContentSlotPosition, MAX_ACTIVE_SLOTS_PER_ARTICLE } from '../enums/content-slot.enum';
import { repoStub, asRepo } from '../spec-fixtures';

/**
 * Slots are the only place content can point at something the app has to honour,
 * so the checks here are the ones that keep the promise real:
 *
 *  - at most three placements per article (a fourth would be an ad page);
 *  - an action's target must exist in the table that owns it, per kind — a
 *    `PRODUCT` action naming a medication id that isn't in the catalogue is
 *    rejected at write time, not discovered by a reader tapping it;
 *  - a fallback has to be a kind that can actually stand in.
 */
function makeService(overrides: Record<string, Record<string, unknown>> = {}) {
  const article = { id: 'a1', title: 't', status: 'DRAFT' };
  const action = {
    id: 'act-1',
    code: 'take-medication',
    kind: ContentActionKind.PRODUCT,
    title: 'Talk to the pharmacy',
    target: { medication_id: 'med-1' },
    enabled: true,
  };
  const fallback = { id: 'act-2', kind: ContentActionKind.PROFILE, enabled: true };

  const slots = repoStub({
    count: jest.fn(async () => 0),
    find: jest.fn(async () => []),
    findOne: jest.fn(async () => null),
    ...overrides.slots,
  });
  const actions = repoStub({
    findOne: jest.fn(async ({ where }: { where: { id?: string } }) =>
      where?.id === fallback.id ? fallback : action,
    ),
    ...overrides.actions,
  });
  const articles = repoStub({ findOne: jest.fn(async () => article), ...overrides.articles });
  const medications = repoStub({
    findOne: jest.fn(async () => ({ medication_id: 'med-1', name: 'Metformin' })),
    count: jest.fn(async () => 1),
    find: jest.fn(async () => [{ medication_id: 'med-1' }]),
    ...overrides.medications,
  });
  const journeys = repoStub(overrides.journeys ?? {});
  const definitions = repoStub(overrides.definitions ?? {});
  const products = repoStub(overrides.products ?? {});
  const productEligibility = {
    eligibilityFor: jest.fn(async (rows: Array<{ id: string }>) => new Map(rows.map((row) => [row.id, { eligible: true }]))),
    assertMedicationsExist: jest.fn(async () => []),
    ...overrides.productEligibility,
  };
  const audit = { log: jest.fn(async () => undefined) };

  const service = new ContentSlotService(
    asRepo(slots),
    asRepo(actions),
    asRepo(articles),
    asRepo(medications),
    asRepo(journeys),
    asRepo(definitions),
    asRepo(products),
    asRepo(productEligibility),
    asRepo(audit),
  );
  return { service, slots, actions, articles, medications, audit, action, fallback };
}

function errorCodeOf(rejection: unknown): string | undefined {
  const response = (rejection as { getResponse?: () => unknown })?.getResponse?.();
  return typeof response === 'object' && response && 'error_code' in (response as Record<string, unknown>)
    ? ((response as Record<string, unknown>).error_code as string)
    : undefined;
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  const error = await promise.then(
    () => undefined,
    (thrown) => thrown,
  );
  return errorCodeOf(error);
}

describe('content action slots', () => {
  it('refuses a fourth enabled placement, however the request is phrased', async () => {
    const { service } = makeService({
      slots: {
        count: jest.fn(async () => MAX_ACTIVE_SLOTS_PER_ARTICLE),
        find: jest.fn(async () =>
          Array.from({ length: MAX_ACTIVE_SLOTS_PER_ARTICLE }, (_unused, index) => ({ id: `s${index}`, enabled: true })),
        ),
      },
    });

    await expect(
      service.upsert({
        article_id: 'a1',
        action_id: 'act-1',
        position: ContentSlotPosition.END,
        actor_user_id: 'admin-1',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('refuses to place an action the platform has no renderer for', async () => {
    const { service, actions } = makeService({
      actions: {
        findOne: jest.fn(async () => ({ id: 'act-1', kind: 'SEND_PUSH', enabled: true })),
      },
    });
    await expect(
      service.upsert({ article_id: 'a1', action_id: 'act-1', position: ContentSlotPosition.END, actor_user_id: 'a' }),
    ).rejects.toThrow(/unknown kind/);
    expect(actions.findOne).toHaveBeenCalled();
  });

  it('rejects a product action whose medication id is not in the catalogue', async () => {
    const { service } = makeService({
      medications: {
        findOne: jest.fn(async () => null),
        count: jest.fn(async () => 0),
      },
      actions: {
        findOne: jest.fn(async () => ({
          id: 'act-1',
          kind: ContentActionKind.PRODUCT,
          target: { medication_id: '00000000-0000-4000-8000-000000000000' },
          enabled: true,
        })),
      },
    });

    await expect(
      service.upsert({ article_id: 'a1', action_id: 'act-1', position: ContentSlotPosition.END, actor_user_id: 'a' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects a fallback kind that cannot stand in for an offer', async () => {
    const { service } = makeService({
      actions: {
        findOne: jest.fn(async ({ where }: { where: { id?: string } }) =>
          where?.id === 'act-bad'
            ? { id: 'act-bad', kind: ContentActionKind.PRODUCT, enabled: true, target: {} }
            : { id: 'act-1', kind: ContentActionKind.PRODUCT, target: { medication_id: 'med-1' }, enabled: true },
        ),
      },
    });

    const code = await codeOf(
      service.upsert({
        article_id: 'a1',
        action_id: 'act-1',
        position: ContentSlotPosition.END,
        fallback_action_id: 'act-bad',
        actor_user_id: 'a',
      }),
    );
    expect(code).toBe('FALLBACK_KIND_INVALID');
  });

  it('refuses a placement for an article that does not exist', async () => {
    const { service } = makeService({ articles: { findOne: jest.fn(async () => null) } });
    await expect(
      service.upsert({ article_id: 'nope', action_id: 'act-1', position: ContentSlotPosition.END, actor_user_id: 'a' }),
    ).rejects.toThrow(NotFoundException);
  });

  it('rejects a display condition that is not a valid rule tree', async () => {
    const { service } = makeService();
    const code = await codeOf(
      service.upsert({
        article_id: 'a1',
        action_id: 'act-1',
        position: ContentSlotPosition.END,
        display_condition: { op: 'AND', children: [{ fact: 'CITY', value: { values: ['Tehran'] } }] },
        actor_user_id: 'a',
      }),
    );
    expect(code).toBe('SLOT_CONDITION_INVALID');
  });
});
