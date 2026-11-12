import {
  ContentCampaignPlacement,
  ContentCampaignStatus,
} from '../enums/content-campaign.enum';
import { ContentInteractionKind } from '../enums/content-interaction.enum';
import { ContentActionKind } from '../enums/content-slot.enum';
import { AudienceFact } from '../enums/audience-fact.enum';
import { ContentCampaignService } from './content-campaign.service';
import { ContentCampaignReaderService } from './content-campaign-reader.service';
import { asRepo, repoStub } from '../spec-fixtures';

/**
 * The campaign foundation, tested as a state machine and as a decision — never
 * as a delivery report, because it does not deliver anything.
 *
 * What these tests pin down:
 *  - a campaign cannot be created or edited into a live state; only the status
 *    transition can do that, and only through the activation gate;
 *  - the gate blocks the things a reader would feel (no reviewed audience,
 *    unpublished content, a closed window, a product CTA that was never checked
 *    against stock) and says which one it was;
 *  - the sweep obeys the same gate as the panel, so a schedule cannot smuggle an
 *    unreviewed campaign out at 03:00;
 *  - the reader-facing query is fail-closed: an article exclusion beats a
 *    campaign, a lost audience hides the campaign rather than showing it to
 *    everyone, and the per-user cap comes from recorded impressions.
 */
const estimate = {
  estimated_count: 5,
  breakdown_by_role: [{ role: 'patient', count: 5 }],
  warnings: [],
  evaluated_at: '2026-09-06T12:00:00.000Z',
  population_size: 10,
  facts_used: [AudienceFact.AGE],
};

const includeRule = {
  id: 'r1',
  effect: 'INCLUDE' as const,
  reason: null,
  priority: 50,
  enabled: true,
  rule: { fact: AudienceFact.AGE, value: { gte: 18 } },
  origin: 'CAMPAIGN' as const,
};

function campaignFixture(patch: Record<string, unknown> = {}) {
  return {
    id: 'c1',
    slug: 'autumn-adherence',
    name: 'Autumn adherence push',
    description: null,
    objective: 'help readers keep their autumn routine',
    status: ContentCampaignStatus.DRAFT,
    placement: ContentCampaignPlacement.HOME_TOP,
    channel: 'IN_APP',
    article_id: null,
    // `find` is always issued with these relations loaded, so a fixture without
    // them would not resemble a row the service can actually serve.
    article: null,
    segment_id: null,
    segment: null,
    cta_action_id: null,
    cta_action: null,
    start_at: null,
    end_at: null,
    timezone: 'Asia/Tehran',
    impression_cap_per_user_daily: 1,
    revision: 1,
    activated_at: null,
    activated_by_user_id: null,
    scheduled_by_user_id: null,
    ...patch,
  };
}

interface Harness {
  service: ContentCampaignService;
  reader: ContentCampaignReaderService;
  campaign: ReturnType<typeof campaignFixture>;
  audit: { log: jest.Mock };
  interactions: Record<string, jest.Mock>;
  eligibility: { evaluate: jest.Mock };
  audience: Record<string, jest.Mock>;
}

function make(
  params: {
    campaign?: Record<string, unknown> | null;
    noExisting?: boolean;
    article?: Record<string, unknown> | null;
    action?: Record<string, unknown> | null;
    audience?: unknown[];
    articleAudience?: Array<Record<string, unknown>>;
    dismissed?: string[];
    impressions?: Record<string, number>;
  } = {},
): Harness {
  const campaign = campaignFixture(
    params.campaign === null ? {} : (params.campaign ?? {}),
  );

  const campaigns = repoStub({
    // `noExisting` models "nothing with that slug yet", which is what a create
    // sees; every other lookup still finds the fixture campaign.
    findOne: jest.fn(
      async (query: { where?: { slug?: string; id?: string } }) =>
        params.noExisting && query?.where?.slug ? null : campaign,
    ),
    find: jest.fn(async () => [campaign]),
    findAndCount: jest.fn(async () => [[campaign], 1]),
    exist: jest.fn(async () => true),
  });
  const articles = repoStub({
    findOne: jest.fn(async () =>
      params.article === null
        ? null
        : (params.article ?? {
            id: 'a1',
            slug: 'insulin-autumn',
            title: 'Insulin in autumn',
            summary: 'What changes when the weather turns.',
            cover_url: null,
            content_type: 'GUIDE',
            reading_minutes: 4,
            status: 'PUBLISHED',
            published_at: new Date('2026-01-01'),
          }),
    ),
    exist: jest.fn(async () => true),
  });
  const actions = repoStub({
    findOne: jest.fn(async () =>
      params.action === null
        ? null
        : (params.action ?? {
            id: 'act1',
            kind: ContentActionKind.REMINDER,
            enabled: true,
          }),
    ),
  });
  const segments = repoStub({
    findOne: jest.fn(async () => null),
    exist: jest.fn(async () => true),
  });

  const audience = {
    listForSubject: jest.fn(async () => []),
    // Batch reads, exactly as the reader path issues them: one query per page,
    // never one per campaign.
    listForSubjects: jest.fn(
      async (_subjectType: string, ids: string[]) =>
        new Map(ids.map((id) => [id, params.audience ?? [includeRule]])),
    ),
    articleRulesFor: jest.fn(async (articleId: string) =>
      (params.articleAudience ?? []).map((rule) => ({
        ...rule,
        subject_id: articleId,
      })),
    ),
    effectiveForCampaign: jest.fn(async () => params.audience ?? [includeRule]),
    effectiveForArticle: jest.fn(async () => params.articleAudience ?? []),
  };
  const interactions = {
    record: jest.fn(async (input: { kind: ContentInteractionKind }) => ({
      id: 'i1',
      kind: input.kind,
      count: 1,
      deduplicated: false,
    })),
    dismissedCampaignIds: jest.fn(async () => new Set(params.dismissed ?? [])),
    campaignImpressionsToday: jest.fn(
      async () => new Map(Object.entries(params.impressions ?? {})),
    ),
    summaryForCampaign: jest.fn(async () => ({
      campaign_id: 'c1',
      impressions_total: 4,
      impressions_readers: 3,
      clicks: 1,
      dismissals: 0,
      click_through_readers: 1,
      by_surface: [{ surface: 'FEED', impressions: 4 }],
      evaluated_at: '2026-09-06T12:00:00.000Z',
    })),
  };
  const estimates = {
    estimateRule: jest.fn(async () => estimate),
    estimateForRuleRow: jest.fn(async () => estimate),
  };
  // A stub that returned a constant would pass no matter what rules the service
  // handed it, so this one reads its own input: a rule set carrying an exclusion
  // that matches is not eligible. That is the only way these tests can notice a
  // service that quietly stopped consulting the article's own rules.
  const eligibility = {
    evaluate: jest.fn(
      (
        _subject: unknown,
        rules: Array<{ effect?: string; id?: string; reason?: string | null }>,
      ) => {
        const blocking = (rules ?? []).filter(
          (entry) => entry.effect === 'EXCLUDE',
        );
        return blocking.length
          ? {
              eligible: false,
              matched_rule_ids: [],
              excluded_by: blocking.map((entry) => ({
                rule_id: entry.id,
                reason: entry.reason,
              })),
              reason_codes: [],
            }
          : {
              eligible: true,
              matched_rule_ids: ['r1'],
              excluded_by: [],
              reason_codes: [],
            };
      },
    ),
  };
  const subjects = {
    build: jest.fn(async () => ({ content: { article_id: null } })),
  };
  const slots = {
    resolveActionForReader: jest.fn(() => ({
      slot_id: 'campaign_cta',
      position: 'END',
      kind: ContentActionKind.REMINDER,
      title: 'Set a reminder',
      description: null,
      target: { time: '08:00' },
      fallback_used: false,
      fallback_reason: null,
    })),
  };
  const audit = { log: jest.fn(async () => undefined) };
  const dataSource = {
    transaction: jest.fn(
      async (
        work: (manager: { getRepository: () => unknown }) => Promise<unknown>,
      ) =>
        work({
          getRepository: () => (params.campaign?.id ? campaigns : campaigns),
        }),
    ),
  };

  const service = new ContentCampaignService(
    asRepo(campaigns),
    asRepo(articles),
    asRepo(actions),
    asRepo(segments),
    asRepo(audience),
    asRepo(interactions),
    asRepo(estimates),
    asRepo(audit),
    asRepo(dataSource),
  );
  const reader = new ContentCampaignReaderService(
    asRepo(campaigns),
    asRepo(audience),
    asRepo(eligibility),
    asRepo(subjects),
    asRepo(slots),
    asRepo(interactions),
  );
  // The reader path calls into the admin service for the same gate the panel uses.
  (
    reader as unknown as { campaignsService: ContentCampaignService }
  ).campaignsService = service;

  return {
    service,
    reader,
    campaign,
    audit,
    interactions,
    eligibility,
    audience,
  };
}

describe('campaign lifecycle', () => {
  it('refuses a status in the create and update payloads instead of ignoring it', async () => {
    const { service, audit } = make();
    await expect(
      service.create({
        slug: 'new-campaign',
        name: 'New',
        placement: ContentCampaignPlacement.HOME_CARD,
        status: ContentCampaignStatus.ACTIVE,
        actor_user_id: 'admin-1',
      }),
    ).rejects.toMatchObject({
      response: { error_code: 'CAMPAIGN_STATUS_ON_CREATE_FORBIDDEN' },
    });

    await expect(
      service.update('c1', {
        status: ContentCampaignStatus.ACTIVE,
        actor_user_id: 'admin-1',
      }),
    ).rejects.toMatchObject({
      response: { error_code: 'CAMPAIGN_STATUS_IMMUTABLE_VIA_UPDATE' },
    });
    // Nothing was written and nothing was audited: a refused request is not a
    // half-applied one.
    expect(audit.log).not.toHaveBeenCalled();
  });

  it('creates a DRAFT with the audience left to the audience endpoints', async () => {
    const { service, audit } = make({ noExisting: true });
    const created = await service.create({
      slug: 'Autumn-Adherence',
      name: 'Autumn adherence push',
      placement: ContentCampaignPlacement.HOME_TOP,
      actor_user_id: 'admin-1',
    });
    expect(created).toMatchObject({
      slug: 'autumn-adherence',
      status: ContentCampaignStatus.DRAFT,
    });
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'content.campaign',
        action: 'create',
      }),
    );
  });

  it('refuses a channel it cannot honour rather than pretending to send', async () => {
    const { service } = make();
    await expect(
      service.create({
        slug: 'sms-blast',
        name: 'SMS',
        placement: ContentCampaignPlacement.HOME_TOP,
        channel: 'SMS',
        actor_user_id: 'admin-1',
      } as never),
    ).rejects.toMatchObject({
      response: { error_code: 'CAMPAIGN_CHANNEL_INVALID' },
    });
  });

  it('moves only along permitted transitions, and never out of a terminal state', async () => {
    const { service } = make();
    await expect(
      service.changeStatus('c1', ContentCampaignStatus.ACTIVE, 'admin-1'),
    ).rejects.toMatchObject({
      response: { error_code: 'CAMPAIGN_TRANSITION_FORBIDDEN' },
    });

    const finished = make({
      campaign: { status: ContentCampaignStatus.COMPLETED },
    });
    await expect(
      finished.service.changeStatus(
        'c1',
        ContentCampaignStatus.ACTIVE,
        'admin-1',
      ),
    ).rejects.toMatchObject({
      response: { error_code: 'CAMPAIGN_TRANSITION_FORBIDDEN' },
    });
    await expect(
      finished.service.update('c1', {
        name: 'rewrite history',
        actor_user_id: 'admin-1',
      }),
    ).rejects.toMatchObject({
      response: { error_code: 'CAMPAIGN_TERMINAL_READONLY' },
    });
  });

  it('refuses to activate a campaign that carries no content at all', async () => {
    // The gap this closes: the content check only looked at the article behind
    // `article_id`, never at whether there was one, so a campaign with nothing to
    // show passed the gate and was served as a card that opens nowhere.
    const empty = make({
      campaign: {
        status: ContentCampaignStatus.DRAFT,
        article_id: null,
        article: null,
        objective: 'help readers find their dose',
        start_at: new Date('2026-09-01'),
        end_at: new Date('2026-09-30'),
      },
      audience: [{ effect: 'INCLUDE' }],
    });
    await expect(
      empty.service.changeStatus(
        'c1',
        ContentCampaignStatus.READY,
        'admin-1',
        null,
        new Date('2026-09-06'),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        error_code: 'CAMPAIGN_ACTIVATION_BLOCKED',
        details: expect.arrayContaining(['CAMPAIGN_CONTENT_MISSING']),
      }),
    });
  });

  it('blocks activation on each thing a reader would feel, and names it', async () => {
    const noAudience = make({
      campaign: { status: ContentCampaignStatus.READY },
      audience: [],
    });
    await expect(
      noAudience.service.changeStatus(
        'c1',
        ContentCampaignStatus.ACTIVE,
        'admin-1',
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        error_code: 'CAMPAIGN_ACTIVATION_BLOCKED',
        details: expect.arrayContaining(['CAMPAIGN_AUDIENCE_UNDEFINED']),
      }),
    });

    const unpublished = make({
      campaign: { status: ContentCampaignStatus.READY, article_id: 'a1' },
      article: { id: 'a1', status: 'DRAFT', published_at: null },
    });
    await expect(
      unpublished.service.changeStatus(
        'c1',
        ContentCampaignStatus.ACTIVE,
        'admin-1',
      ),
    ).rejects.toMatchObject({
      response: {
        details: expect.arrayContaining(['CAMPAIGN_CONTENT_UNPUBLISHED']),
      },
    });

    const expired = make({
      campaign: {
        status: ContentCampaignStatus.READY,
        start_at: new Date('2020-01-01'),
        end_at: new Date('2020-02-01'),
      },
    });
    await expect(
      expired.service.changeStatus(
        'c1',
        ContentCampaignStatus.ACTIVE,
        'admin-1',
        null,
        new Date('2026-09-06'),
      ),
    ).rejects.toMatchObject({
      response: {
        details: expect.arrayContaining(['CAMPAIGN_WINDOW_EXPIRED']),
      },
    });

    // A product CTA on a campaign would be a click that skipped the stock check.
    const productCta = make({
      campaign: { status: ContentCampaignStatus.READY, cta_action_id: 'act-p' },
      action: {
        id: 'act-p',
        kind: ContentActionKind.PRODUCT,
        enabled: true,
        target: {},
      },
    });
    await expect(
      productCta.service.changeStatus(
        'c1',
        ContentCampaignStatus.ACTIVE,
        'admin-1',
      ),
    ).rejects.toMatchObject({
      response: {
        details: expect.arrayContaining(['CAMPAIGN_PRODUCT_CTA_NOT_SUPPORTED']),
      },
    });
  });

  it('activates through the gate, stamps who did it, and audits the move', async () => {
    const { service, audit } = make({
      campaign: {
        status: ContentCampaignStatus.SCHEDULED,
        start_at: new Date('2026-09-01'),
        article_id: 'a1',
      },
    });
    const saved = await service.changeStatus(
      'c1',
      ContentCampaignStatus.ACTIVE,
      'admin-1',
      'go',
      new Date('2026-09-06'),
    );
    expect(saved).toMatchObject({
      status: ContentCampaignStatus.ACTIVE,
      activated_by_user_id: 'admin-1',
    });
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'status:ACTIVE', userId: 'admin-1' }),
    );
  });

  it('refuses a schedule whose window the gate can already see is unusable', async () => {
    const { service } = make({
      campaign: { status: ContentCampaignStatus.READY, start_at: null },
    });
    await expect(
      service.changeStatus('c1', ContentCampaignStatus.SCHEDULED, 'admin-1'),
    ).rejects.toMatchObject({
      response: {
        error_code: 'CAMPAIGN_ACTIVATION_BLOCKED',
        // Readiness is checked on the way *into* READY and SCHEDULED too, not only
        // on activation: a campaign that is scheduled while unreviewable would
        // simply sit in the queue and fail at go-time, which is a worse surprise
        // for the person who scheduled it.
        details: expect.arrayContaining(['CAMPAIGN_WINDOW_MISSING']),
      },
    });

    // Writing a window is free — an admin saves work in progress — but no status
    // that could reach a reader accepts it, so the half-written plan stays a plan.
    const past = make({
      campaign: {
        // READY, because that is the only state a schedule can be written from;
        // a DRAFT campaign that jumps straight to SCHEDULED is refused by the
        // state machine itself, which the next test covers.
        status: ContentCampaignStatus.READY,
        start_at: new Date('2026-01-01'),
        end_at: new Date('2026-02-01'),
      },
    });
    await expect(
      past.service.schedule('c1', {
        start_at: '2026-01-01T00:00:00Z',
        end_at: '2026-02-01T00:00:00Z',
        actor_user_id: 'admin-1',
      }),
    ).resolves.toMatchObject({ start_at: new Date('2026-01-01') });
    await expect(
      past.service.changeStatus(
        'c1',
        ContentCampaignStatus.SCHEDULED,
        'admin-1',
        null,
        new Date('2026-09-06T12:00:00Z'),
      ),
    ).rejects.toMatchObject({
      response: {
        details: expect.arrayContaining(['CAMPAIGN_WINDOW_EXPIRED']),
      },
    });

    const inverted = make({
      campaign: { status: ContentCampaignStatus.READY },
    });
    await expect(
      inverted.service.schedule('c1', {
        start_at: '2026-09-10T00:00:00Z',
        end_at: '2026-09-09T00:00:00Z',
        actor_user_id: 'admin-1',
      }),
    ).rejects.toMatchObject({
      response: { error_code: 'CAMPAIGN_WINDOW_INVALID' },
    });
  });

  it('will not let a DRAFT campaign skip the review step', async () => {
    const { service } = make({
      campaign: { status: ContentCampaignStatus.DRAFT },
    });
    await expect(
      service.changeStatus('c1', ContentCampaignStatus.SCHEDULED, 'admin-1'),
    ).rejects.toMatchObject({
      response: {
        error_code: 'CAMPAIGN_TRANSITION_FORBIDDEN',
        details: {
          allowed: [
            ContentCampaignStatus.READY,
            ContentCampaignStatus.CANCELED,
          ],
        },
      },
    });
  });

  it('refuses to move a window into the future while readers can still see it', async () => {
    const { service } = make({
      campaign: {
        status: ContentCampaignStatus.ACTIVE,
        start_at: new Date('2026-09-01'),
      },
    });
    await expect(
      service.schedule('c1', {
        start_at: '2027-01-01T00:00:00Z',
        actor_user_id: 'admin-1',
      }),
    ).rejects.toMatchObject({
      response: { error_code: 'CAMPAIGN_WINDOW_LOCKED_WHILE_ACTIVE' },
    });
  });
});

describe('campaign activation sweep', () => {
  it('activates what is due, closes what expired, and reports what the gate refused', async () => {
    const published = {
      id: 'a1',
      status: 'PUBLISHED',
      published_at: new Date('2026-09-01'),
    };
    const blocked = campaignFixture({
      id: 'c2',
      slug: 'unreviewed',
      status: ContentCampaignStatus.SCHEDULED,
      start_at: new Date('2026-09-01'),
      audience_missing: true,
      // The article is here on purpose: this campaign is the "no audience" case, and
      // nothing else should be on its blocker list.
      article_id: 'a1',
      article: published,
    });
    const due = campaignFixture({
      id: 'c1',
      status: ContentCampaignStatus.SCHEDULED,
      start_at: new Date('2026-09-01'),
      scheduled_by_user_id: 'admin-1',
      article_id: 'a1',
      article: published,
    });
    const closed = campaignFixture({
      id: 'c3',
      slug: 'summer',
      status: ContentCampaignStatus.ACTIVE,
      end_at: new Date('2026-09-01'),
      activated_by_user_id: 'admin-2',
    });

    const byId = new Map([due, blocked, closed].map((row) => [row.id, row]));
    const campaigns = repoStub({
      find: jest.fn(async () => [due, blocked, closed]),
      findOne: jest.fn(
        async (query: { where: { id: string } }) =>
          byId.get(query.where.id) ?? null,
      ),
    });
    const saved: string[] = [];
    const dataSource = {
      transaction: jest.fn(
        async (work: (manager: unknown) => Promise<unknown>) =>
          work({
            getRepository: () =>
              repoStub({
                save: jest.fn(async (entity: Record<string, unknown>) => {
                  saved.push(String(entity.status));
                  return entity;
                }),
              }),
          }),
      ),
    };
    const service = new ContentCampaignService(
      asRepo(campaigns),
      asRepo(repoStub({ exist: jest.fn(async () => true) })),
      asRepo(repoStub()),
      asRepo(repoStub()),
      asRepo({
        // The second campaign has lost its audience: the sweep must not push it out.
        effectiveForCampaign: jest.fn(async (campaign: { id: string }) =>
          campaign.id === 'c2' ? [] : [includeRule],
        ),
        listForSubject: jest.fn(async () => []),
      }),
      asRepo(repoStub()),
      asRepo({
        estimateRule: jest.fn(async () => estimate),
        estimateForRuleRow: jest.fn(async () => estimate),
      }),
      asRepo({ log: jest.fn(async () => undefined) }),
      asRepo(dataSource),
    );

    const result = await service.runActivationSweep(
      new Date('2026-09-06T12:00:00Z'),
    );
    expect(result.activated).toEqual(['c1']);
    expect(result.completed).toEqual(['c3']);
    expect(result.skipped).toEqual([
      {
        campaign_id: 'c2',
        slug: 'unreviewed',
        blockers: [
          'CAMPAIGN_AUDIENCE_UNDEFINED',
          'CAMPAIGN_AUDIENCE_INCLUDE_MISSING',
        ],
      },
    ]);
    expect(saved).toEqual([
      ContentCampaignStatus.ACTIVE,
      ContentCampaignStatus.COMPLETED,
    ]);
  });
});

describe('campaign reader surface', () => {
  it('serves an eligible reader the campaign with the resolved CTA and no delivery claim', async () => {
    const article = {
      id: 'a1',
      slug: 'insulin-autumn',
      title: 'Insulin in autumn',
      summary: 'What changes when the weather turns.',
      cover_url: null,
      content_type: 'GUIDE',
      reading_minutes: 4,
    };
    const cta_action = {
      id: 'act1',
      kind: ContentActionKind.REMINDER,
      title: 'Set a reminder',
      description: null,
      target: { time: '08:00' },
      enabled: true,
    };
    const { reader } = make({
      campaign: {
        status: ContentCampaignStatus.ACTIVE,
        article_id: 'a1',
        article,
        cta_action_id: 'act1',
        cta_action,
        activated_at: new Date('2026-09-01'),
      },
    });
    const page = await reader.forReader({
      user_id: 'u1',
      now: new Date('2026-09-06T12:00:00Z'),
    });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      campaign_id: 'c1',
      placement: ContentCampaignPlacement.HOME_TOP,
      matched_rule_ids: ['r1'],
      content: { article_id: 'a1', slug: 'insulin-autumn' },
      cta: { kind: ContentActionKind.REMINDER, slot_id: 'campaign_cta' },
    });
    // The contract says what was *observed*, never what was "sent".
    expect(page.items[0]).not.toHaveProperty('sent');
    expect(page.items[0]).not.toHaveProperty('recipients');
    expect(Object.keys(page.items[0].metadata).sort()).toEqual(
      [
        'activated_at',
        'ends_at',
        'impression_cap_per_user_daily',
        'impressions_today',
      ].sort(),
    );
  });

  it('hides a campaign whose own article excludes this reader', async () => {
    const { reader, eligibility } = make({
      campaign: {
        status: ContentCampaignStatus.ACTIVE,
        article_id: 'a1',
        article: {
          id: 'a1',
          slug: 'insulin-autumn',
          title: 'x',
          summary: null,
          content_type: 'GUIDE',
        },
      },
      articleAudience: [
        {
          id: 'art-excl',
          effect: 'EXCLUDE',
          reason: 'not for this reader',
          priority: 10,
          enabled: true,
          rule: {},
          origin: 'ARTICLE',
        },
      ],
    });
    const page = await reader.forReader({ user_id: 'u1' });
    expect(page.items).toEqual([]);
    expect(page.candidate_count).toBe(1);
    // An article-level exclusion is consulted through the same engine, not a copy.
    expect(eligibility.evaluate).toHaveBeenCalledTimes(2);
  });

  it('fails closed when the audience of a live campaign is deleted', async () => {
    const { reader } = make({
      campaign: { status: ContentCampaignStatus.ACTIVE },
      audience: [],
    });
    const page = await reader.forReader({ user_id: 'u1' });
    expect(page.items).toEqual([]);
  });

  it('respects a dismissal and the per-user daily cap', async () => {
    const dismissed = make({
      campaign: { status: ContentCampaignStatus.ACTIVE },
      dismissed: ['c1'],
    });
    await expect(
      dismissed.reader.forReader({ user_id: 'u1' }),
    ).resolves.toMatchObject({ items: [] });

    const capped = make({
      campaign: {
        status: ContentCampaignStatus.ACTIVE,
        impression_cap_per_user_daily: 2,
      },
      impressions: { c1: 2 },
    });
    await expect(
      capped.reader.forReader({ user_id: 'u1' }),
    ).resolves.toMatchObject({ items: [] });

    // Cap of 0 means "no per-user limit", not "never show it".
    const uncapped = make({
      campaign: {
        status: ContentCampaignStatus.ACTIVE,
        impression_cap_per_user_daily: 0,
      },
      impressions: { c1: 40 },
    });
    await expect(
      uncapped.reader.forReader({ user_id: 'u1' }),
    ).resolves.toMatchObject({
      items: [expect.objectContaining({ campaign_id: 'c1' })],
    });
  });

  it('records only the three facts it can honestly observe, through the shared interaction path', async () => {
    const { reader, interactions } = make();
    await expect(
      reader.recordInteraction('c1', ContentInteractionKind.SAVE, 'u1', 'FEED'),
    ).rejects.toMatchObject({
      response: { error_code: 'CAMPAIGN_INTERACTION_KIND_INVALID' },
    });
    expect(interactions.record).not.toHaveBeenCalled();

    const recorded = await reader.recordInteraction(
      'c1',
      ContentInteractionKind.CAMPAIGN_CLICK,
      'u1',
      'HOME',
    );
    expect(recorded).toMatchObject({ recorded: true });
    expect(interactions.record).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: ContentInteractionKind.CAMPAIGN_CLICK,
        campaign_id: 'c1',
        user_id: 'u1',
      }),
    );
  });

  it('previews for another reader as a verdict, never as a list of people', async () => {
    const { reader } = make({
      campaign: { status: ContentCampaignStatus.ACTIVE },
    });
    const verdict = await reader.previewForUser('c1', 'u9');
    expect(verdict).toMatchObject({
      campaign_id: 'c1',
      visible: true,
      matched_rule_ids: ['r1'],
    });
    expect(verdict).not.toHaveProperty('users');
    expect(verdict).not.toHaveProperty('patient_ids');

    const paused = make({ campaign: { status: ContentCampaignStatus.PAUSED } });
    await expect(
      paused.reader.previewForUser('c1', 'u9'),
    ).resolves.toMatchObject({
      visible: false,
      blockers: ['STATUS_PAUSED'],
    });
  });
});

describe('campaign telemetry reporting', () => {
  it('reports counted interactions and the audience estimate, with no invented delivery number', async () => {
    const { service } = make({
      campaign: { status: ContentCampaignStatus.ACTIVE },
    });
    const report = await service.analytics('c1');
    expect(report.telemetry).toMatchObject({ impressions_total: 4, clicks: 1 });
    expect(report.audience.combined).toMatchObject({ estimated_count: 5 });
    expect(report).not.toHaveProperty('delivered');
    expect(report.telemetry).not.toHaveProperty('phone_numbers');
    expect(report.window.timezone).toBe('Asia/Tehran');
  });
});
