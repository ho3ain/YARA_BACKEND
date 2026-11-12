import { BadRequestException, ConflictException } from '@nestjs/common';
import { AudienceFact } from '../enums/audience-fact.enum';
import { ContentSegmentService } from './content-segment.service';
import { asRepo, repoStub } from '../spec-fixtures';

/**
 * The segment foundation: a reusable audience, defined once, that content and
 * campaigns inherit.
 *
 * A segment is the one place where an audience is *authored* rather than merely
 * referenced, so the checks here are the ones that keep the shared engine
 * honest: the rule must be valid before it is stored, the stored snapshot must be
 * an aggregate, and a segment that content still points at cannot be deleted out
 * from under it — a silently dangling `segment_id` would mean an article that
 * used to be targeted and is now untargeted, with nobody noticing.
 */
const MEDICATION_ID = '11111111-1111-4111-8111-111111111111';
const estimate = {
  estimated_count: 12,
  breakdown_by_role: [
    { role: 'patient', count: 10 },
    { role: 'caregiver', count: 2 },
  ],
  warnings: [],
  evaluated_at: '2026-09-06T12:00:00.000Z',
  population_size: 40,
  facts_used: [AudienceFact.MEDICATION, AudienceFact.AGE],
};

function make(
  params: {
    segment?: Record<string, unknown> | null;
    articles?: number;
    campaigns?: number;
  } = {},
) {
  const segments = repoStub({
    findOne: jest.fn(async (query: { where: Record<string, unknown> }) =>
      'slug' in query.where
        ? null
        : params.segment === undefined
          ? segmentFixture()
          : params.segment,
    ),
    count: jest.fn(async () => 0),
  });
  const articles = repoStub({
    count: jest.fn(async () => params.articles ?? 0),
  });
  const campaigns = repoStub({
    count: jest.fn(async () => params.campaigns ?? 0),
  });
  // The stub captures the payload it was handed, so the assertions below read a
  // typed value instead of indexing into jest's call tuples.
  const auditPayloads: Record<string, unknown>[] = [];
  const audit = {
    log: jest.fn(async (input: { payload?: Record<string, unknown> }) => {
      auditPayloads.push(input.payload ?? {});
      return undefined;
    }),
  };
  const estimates = { estimateRule: jest.fn(async () => estimate) };
  const saved: Record<string, unknown>[] = [];
  const dataSource = {
    transaction: jest.fn(async (work: (manager: unknown) => Promise<unknown>) =>
      work({
        getRepository: () =>
          repoStub({
            save: jest.fn(async (entity: Record<string, unknown>) => {
              saved.push(entity);
              return { id: 'seg-1', ...entity };
            }),
          }),
      }),
    ),
  };

  const service = new ContentSegmentService(
    asRepo(segments),
    asRepo(articles),
    asRepo(campaigns),
    asRepo(audit),
    asRepo(estimates),
    asRepo(dataSource),
  );
  return {
    service,
    audit,
    auditPayloads,
    estimates,
    saved,
    segments,
    articles,
    campaigns,
  };
}

function segmentFixture(patch: Record<string, unknown> = {}) {
  return {
    id: 'seg-1',
    slug: 'insulin-adults',
    name: 'Adults on insulin',
    description: null,
    purpose: null,
    enabled: true,
    rule: { fact: AudienceFact.MEDICATION, value: { ids: [MEDICATION_ID] } },
    validated_at: new Date('2026-09-01'),
    last_estimate_count: null,
    last_estimate_breakdown: null,
    last_estimate_at: null,
    ...patch,
  };
}

describe('segment definition', () => {
  it('refuses a slug a mobile deeplink could not use', async () => {
    const { service } = make();
    for (const slug of ['Insulin Adults', 'ab', 'too many words', 'ünïcode']) {
      await expect(
        service.upsert({
          slug,
          name: 'x',
          rule: { fact: AudienceFact.AGE, value: { gte: 18 } },
          actor_user_id: 'admin-1',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('validates the rule before anything is written, and reports why', async () => {
    const { service, saved } = make();
    await expect(
      service.upsert({
        slug: 'broken-segment',
        name: 'Broken',
        rule: { fact: 'CITY', value: 'Tehran' },
        actor_user_id: 'admin-1',
      }),
    ).rejects.toMatchObject({
      response: { error_code: 'AUDIENCE_RULE_INVALID' },
    });
    expect(saved).toEqual([]);
  });

  it('refuses a segment that would cost the database too much to evaluate', async () => {
    const { service } = make();
    const group = (index: number) => ({
      op: 'AND',
      children: [
        { fact: AudienceFact.MEDICATION, value: { ids: [MEDICATION_ID] } },
        {
          fact: AudienceFact.CONDITION,
          value: {
            ids: [
              `2${String(index).padStart(4, '2')}-2222-4222-8222-222222222222`,
            ],
          },
        },
        { fact: AudienceFact.AGE, value: { gte: 18 + index } },
        { fact: AudienceFact.PROFILE_COMPLETION, value: { complete: true } },
      ],
    });
    await expect(
      service.upsert({
        slug: 'huge-segment',
        name: 'Huge',
        rule: {
          op: 'OR',
          children: Array.from({ length: 12 }, (_u, index) => group(index)),
        },
        actor_user_id: 'admin-1',
      }),
    ).rejects.toMatchObject({
      response: {
        error_code: 'AUDIENCE_RULE_INVALID',
        details: expect.arrayContaining([expect.stringMatching(/budget/i)]),
      },
    });
  });

  it('stores the rule plus an aggregate snapshot, and audits no reader data', async () => {
    const { service, audit, saved, auditPayloads } = make();
    const result = await service.upsert({
      slug: 'insulin-adults',
      name: 'Adults on insulin',
      rule: { fact: AudienceFact.MEDICATION, value: { ids: [MEDICATION_ID] } },
      actor_user_id: 'admin-1',
    });

    expect(result.estimate).toMatchObject({ estimated_count: 12 });
    expect(saved[0]).toMatchObject({
      slug: 'insulin-adults',
      last_estimate_count: 12,
      validated_at: expect.any(Date),
    });
    expect(saved[0].last_estimate_breakdown).toMatchObject({
      breakdown_by_role: expect.any(Array),
      population_size: 40,
    });
    // No per-member detail, in the row or in the audit entry: a segment is a
    // definition, not a distribution list.
    expect(auditPayloads[0]).toMatchObject({
      estimated_count: 12,
      query_complexity: expect.any(Number),
    });
    expect(JSON.stringify(auditPayloads)).not.toMatch(
      /phone|patient_id|user_ids/,
    );
  });

  it('refreshes the snapshot as a side effect of an explicit estimate, and says who asked', async () => {
    const { service, audit, segments } = make();
    const result = await service.estimate('seg-1', 'admin-7');
    expect(result).toMatchObject({ estimated_count: 12 });
    expect(segments.update).toHaveBeenCalledWith(
      { id: 'seg-1' },
      expect.objectContaining({ last_estimate_count: 12 }),
    );
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'estimate',
        userId: 'admin-7',
        entityId: 'seg-1',
      }),
    );
  });

  it('refuses to delete a segment that content or a campaign still points at', async () => {
    const { service } = make({ articles: 2, campaigns: 1 });
    await expect(service.remove('seg-1', 'admin-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(service.remove('seg-1', 'admin-1')).rejects.toMatchObject({
      response: {
        error_code: 'CONTENT_SEGMENT_IN_USE',
        details: { articles: 2, campaigns: 1 },
      },
    });

    const free = make();
    await expect(free.service.remove('seg-1', 'admin-1')).resolves.toEqual({
      deleted: true,
    });
    expect(free.audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'content.segment',
        action: 'delete',
      }),
    );
  });

  it('reports usage next to the estimate so an editor can see the blast radius', async () => {
    const { service, articles, campaigns } = make();
    (articles.count as jest.Mock).mockResolvedValueOnce(3);
    (campaigns.count as jest.Mock).mockResolvedValueOnce(1);
    const detail = await service.detail('seg-1');
    expect(detail).toMatchObject({
      segment: { slug: 'insulin-adults' },
      usage: { articles: 3, campaigns: 1 },
      estimate: { estimated_count: 12 },
    });
  });
});
