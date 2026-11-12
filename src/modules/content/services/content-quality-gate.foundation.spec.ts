import {
  ContentQualityGateService,
  type QualityGateInput,
} from './content-quality-gate.service';
import { ContentActionKind } from '../enums/content-slot.enum';
import { MAX_ACTIVE_SLOTS_PER_ARTICLE } from '../enums/content-slot.enum';
import type { ContentArticle } from '../entities/content-article.entity';

/**
 * The gate that stands between an article and a reader.
 *
 * The split between blocking and warning is the whole design: what blocks is what
 * would mislead a reader or offer something the app cannot honour (missing fields,
 * no source, an unresolved mandatory product, more than the allowed placements, an
 * unreviewed medication claim). What only warns is what makes an article better
 * (cover, journey, CTA, reading time) — because a warning that blocks gets filled
 * with junk just to pass, and the reader is left holding filler.
 */
const service = new ContentQualityGateService();

const LONG_BODY = `An article body has to say something. ${'It explains the plan and what to expect. '.repeat(4)}`;

function articleFixture(patch: Record<string, unknown> = {}): ContentArticle {
  return {
    id: 'a1',
    title: 'What to expect in the first two weeks',
    summary:
      'A short explanation of the first fortnight of treatment and what to log.',
    body: LONG_BODY,
    language: 'fa',
    author_user_id: 'u1',
    main_topic_id: 't1',
    status: 'APPROVED',
    safety_reviewed_at: new Date('2026-09-01'),
    ...patch,
  } as unknown as ContentArticle;
}

function input(patch: Partial<QualityGateInput> = {}): QualityGateInput {
  const base: QualityGateInput = {
    article: articleFixture(),
    links: {
      topic_ids: ['t1'],
      tag_ids: [],
      condition_ids: ['cond-1'],
      medication_ids: [],
      symptom_ids: [],
      health_goal_ids: [],
      treatment_stage_ids: [],
      journey_ids: [],
    },
    sources: [
      { title: 'A guideline', url: 'https://example.org' },
    ] as QualityGateInput['sources'],
    slots: [],
    products: [],
    audience: null,
    eligible_product_ids: [],
  };
  return { ...base, ...patch };
}

describe('content publish quality gate', () => {
  it('passes an article that carries what a reader needs to trust it', () => {
    const result = service.evaluate(input());
    expect(result.blocking).toEqual([]);
    expect(result.can_publish).toBe(true);
  });

  it.each([
    ['title', () => articleFixture({ title: '   ' }), 'TITLE_REQUIRED'],
    ['summary', () => articleFixture({ summary: 'short' }), 'SUMMARY_REQUIRED'],
    [
      'body',
      () => articleFixture({ body: 'too short to inform anyone' }),
      'BODY_REQUIRED',
    ],
    ['language', () => articleFixture({ language: '' }), 'LANGUAGE_REQUIRED'],
    [
      'author',
      () => articleFixture({ author_user_id: null }),
      'AUTHOR_REQUIRED',
    ],
  ])(
    'blocks publishing when %s is missing or too thin',
    (_field, build, code) => {
      const result = service.evaluate(input({ article: build() }));
      expect(result.can_publish).toBe(false);
      expect(result.blocking).toContain(code);
    },
  );

  it('blocks when the article is classified under nothing', () => {
    const result = service.evaluate(
      input({
        article: articleFixture({ main_topic_id: null }),
        links: { ...input().links, topic_ids: [] },
      }),
    );
    expect(result.blocking).toContain('MAIN_TOPIC_REQUIRED');
  });

  it('blocks an article with no source, and one whose source has no title', () => {
    expect(service.evaluate(input({ sources: [] })).blocking).toContain(
      'SOURCE_REQUIRED',
    );
    const untitled = service.evaluate(
      input({
        sources: [
          { title: '', url: 'https://example.org' },
        ] as QualityGateInput['sources'],
      }),
    );
    expect(untitled.blocking).toContain('SOURCE_TITLE_REQUIRED');
  });

  it('blocks an article that gives no health context at all', () => {
    const result = service.evaluate(
      input({
        links: {
          ...input().links,
          condition_ids: [],
          medication_ids: [],
          symptom_ids: [],
        },
      }),
    );
    expect(result.blocking).toContain('HEALTH_CONTEXT_REQUIRED');
  });

  it('blocks an article about a medication that no one reviewed', () => {
    const gated = input({
      article: articleFixture({ safety_reviewed_at: null }),
      links: { ...input().links, medication_ids: ['med-1'] },
    });
    expect(service.evaluate(gated).blocking).toContain(
      'SAFETY_REVIEW_REQUIRED',
    );
    expect(service.evaluate(gated).can_publish).toBe(false);

    const reviewed = input({
      links: gated.links,
      article: articleFixture({ safety_reviewed_at: new Date() }),
    });
    expect(service.evaluate(reviewed).blocking).toEqual([]);
  });

  it('warns about the recommended fields instead of blocking them', () => {
    const bare = service.evaluate(
      input({
        links: {
          ...input().links,
          health_goal_ids: [],
          treatment_stage_ids: [],
          journey_ids: [],
        },
      }),
    );
    expect(bare.can_publish).toBe(true);
    expect(bare.warnings).toEqual(
      expect.arrayContaining([
        'HEALTH_GOAL_RECOMMENDED',
        'TREATMENT_STAGE_RECOMMENDED',
        'JOURNEY_RECOMMENDED',
      ]),
    );

    // Filling them in clears the warnings — which is what makes the warning a
    // thing an editor acts on rather than noise they learn to ignore.
    const complete = service.evaluate(
      input({
        links: {
          ...input().links,
          health_goal_ids: ['g1'],
          treatment_stage_ids: ['s1'],
          journey_ids: ['j1'],
        },
        slots: [
          {
            id: 's1',
            enabled: true,
            required: false,
            action_kind: ContentActionKind.JOURNEY,
            fallback_action_id: null,
          },
        ],
        products: [
          {
            id: 'p1',
            slot_id: 's1',
            enabled: true,
          } as unknown as QualityGateInput['products'][number],
        ],
        article: articleFixture({
          cover_url: 'https://cdn/yara/cover.jpg',
          reading_minutes: 4,
          // The two phase-2 recommended checks: what the article was written for,
          // and when it is worth showing. Declaring them clears the warnings.
          behavior_context: ['ADHERENCE_STRUGGLING'],
        }),
      }),
    );
    expect(
      complete.warnings.filter((warning) => /RECOMMENDED/.test(warning)),
    ).toEqual([]);
  });

  it('reports a quality score and the per-check verdict, not only a yes/no', () => {
    const perfect = service.evaluate(input());
    expect(perfect.can_publish).toBe(true);
    expect(perfect.required_passed).toBe(perfect.required_total);
    expect(perfect.score).toBeGreaterThan(50);
    expect(perfect.score).toBeLessThanOrEqual(100);
    expect(
      perfect.checks.find((check) => check.id === 'BODY_REQUIRED'),
    ).toMatchObject({
      kind: 'REQUIRED',
      passed: true,
    });

    const broken = service.evaluate(
      input({
        article: articleFixture({ body: 'too short to be an article' }),
      }),
    );
    expect(broken.can_publish).toBe(false);
    expect(broken.blocking).toContain('BODY_REQUIRED');
    expect(broken.required_passed).toBeLessThan(broken.required_total);
    expect(broken.score).toBeLessThan(perfect.score);
    // The same fact, three ways: the id is in `blocking`, its check is failed, and
    // the score went down. Nothing can report a publishable article with a
    // blocking check still open.
    expect(
      broken.checks
        .filter((check) => check.kind === 'REQUIRED' && !check.passed)
        .map((check) => check.id),
    ).toEqual(broken.blocking);
  });

  it('enforces the configured slot ceiling rather than a constant', () => {
    const slots = [1, 2, 3, 4].map((index) => ({
      id: `s${index}`,
      enabled: true,
      required: false,
      action_kind: ContentActionKind.ACTION,
      fallback_action_id: null,
    }));

    // Three is the default, so four enabled slots are one too many.
    const atDefault = service.evaluate(input({ slots }));
    expect(atDefault.blocking).toContain('SLOT_LIMIT_3');

    // The day the product allows five, the gate follows the configuration — the
    // limit is data the backend enforces, not a number welded into the code.
    const atFive = service.evaluate(input({ slots, max_active_slots: 5 }));
    expect(atFive.blocking).not.toContain('SLOT_LIMIT_3');
    expect(atFive.blocking).not.toContain('SLOT_LIMIT_5');
    expect(atFive.can_publish).toBe(true);
  });

  it('warns when an article has no behavioural or seasonal context at all', () => {
    const result = service.evaluate(
      input({
        article: articleFixture({
          behavior_context: null,
          seasonal_from: null,
          seasonal_to: null,
        }),
      }),
    );
    expect(result.warnings.join('\n')).toContain(
      'BEHAVIOR_CONTEXT_RECOMMENDED',
    );
    expect(result.warnings.join('\n')).toContain(
      'TEMPORAL_CONTEXT_RECOMMENDED',
    );
    expect(result.can_publish).toBe(true);

    // A seasonal window alone is enough to answer "when does this matter" — the
    // warning is about an article nobody thought about timing for, not about a
    // missing field on its own.
    const seasonal = service.evaluate(
      input({
        article: articleFixture({
          behavior_context: null,
          seasonal_from: new Date('2026-10-01'),
        }),
      }),
    );
    expect(seasonal.warnings.join('\n')).not.toContain(
      'TEMPORAL_CONTEXT_RECOMMENDED',
    );
  });

  it('blocks more placements than the platform allows in an article', () => {
    const slots = Array.from(
      { length: MAX_ACTIVE_SLOTS_PER_ARTICLE + 1 },
      (_unused, index) => ({
        id: `s${index}`,
        enabled: true,
        required: false,
        action_kind: ContentActionKind.ACTION,
        fallback_action_id: null,
      }),
    );
    const result = service.evaluate(input({ slots }));
    expect(result.blocking).toContain(
      `SLOT_LIMIT_${MAX_ACTIVE_SLOTS_PER_ARTICLE}`,
    );
  });

  it('blocks a required product slot that has nothing eligible behind it', () => {
    const withSlot = input({
      slots: [
        {
          id: 's1',
          enabled: true,
          required: true,
          action_kind: ContentActionKind.PRODUCT,
          fallback_action_id: null,
        },
      ],
    });
    const result = service.evaluate(withSlot);
    expect(result.can_publish).toBe(false);
    expect(result.blocking).toContain('REQUIRED_SLOT_HAS_NO_TARGET:s1');

    const stocked = service.evaluate({
      ...withSlot,
      products: [
        {
          id: 'p1',
          slot_id: 's1',
          article_id: 'a1',
          medication_id: 'm1',
          enabled: true,
        } as unknown as QualityGateInput['products'][number],
      ],
      eligible_product_ids: ['p1'],
    });
    expect(stocked.can_publish).toBe(true);
  });

  it('warns when the audience would reach nobody instead of blocking', () => {
    const result = service.evaluate(
      input({ audience: { estimated_count: 0 } }),
    );
    expect(result.can_publish).toBe(true);
    expect(
      result.warnings.some((warning) => warning.startsWith('AUDIENCE_EMPTY')),
    ).toBe(true);
  });
});
