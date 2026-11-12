import { AudienceFact } from '../enums/audience-fact.enum';
import { ContentAudienceRuleService } from './content-audience-rule.service';
import { asRepo, repoStub } from '../spec-fixtures';

/**
 * The one audience table, serving two kinds of subject.
 *
 * The engine is shared with campaigns precisely because a rule row is keyed by
 * `(subject_type, subject_id)` instead of living on the article. That has a cost:
 * a caller could point a rule at an id that does not exist, or re-home an existing
 * rule, and the audience of a live campaign would silently change. Everything
 * below is a guard against those two mistakes, plus the promise that a safety
 * exclusion always arrives with its reason.
 */
const MEDICATION_ID = '11111111-1111-4111-8111-111111111111';
const GHOST_ID = '99999999-9999-4999-8999-999999999999';
const estimate = {
  estimated_count: 7,
  breakdown_by_role: [{ role: 'patient', count: 7 }],
  warnings: [],
  evaluated_at: '2026-09-06T12:00:00.000Z',
  population_size: 20,
  facts_used: [AudienceFact.MEDICATION],
};

function make(
  params: {
    existing?: Record<string, unknown> | null;
    articleExists?: boolean;
    campaignExists?: boolean;
    knownIds?: string[];
  } = {},
) {
  const rules = repoStub({
    findOne: jest.fn(async () => params.existing ?? null),
    find: jest.fn(async () => []),
  });
  const articles = repoStub({
    exist: jest.fn(async () => params.articleExists ?? true),
  });
  const campaigns = repoStub({
    exist: jest.fn(async () => params.campaignExists ?? true),
  });
  const segments = repoStub({ findOne: jest.fn(async () => null) });
  const medicationRows = (params.knownIds ?? [MEDICATION_ID]).map((id) => ({
    medication_id: id,
  }));
  const medications = repoStub({
    find: jest.fn(async () => medicationRows),
    exist: jest.fn(async () => true),
  });
  const conditions = repoStub({ find: jest.fn(async () => []) });
  const symptoms = repoStub({ find: jest.fn(async () => []) });
  const topics = repoStub({ find: jest.fn(async () => []) });
  const journeys = repoStub({ find: jest.fn(async () => []) });
  const auditPayloads: Record<string, unknown>[] = [];
  const audit = {
    log: jest.fn(async (input: { payload?: Record<string, unknown> }) => {
      auditPayloads.push(input.payload ?? {});
      return undefined;
    }),
  };
  const estimates = { estimateRule: jest.fn(async () => estimate) };
  const txCalls: string[] = [];
  // One repository for the whole transaction, so a test can see exactly what the
  // unit of work did - a fresh double per getRepository() call would hide a
  // second write or a write that skipped the transaction.
  const managerRepo = repoStub({
    save: jest.fn(async (row: Record<string, unknown>) => ({
      id: 'rule-1',
      ...row,
    })),
  });
  const dataSource = {
    transaction: jest.fn(
      async (work: (manager: unknown) => Promise<unknown>) => {
        txCalls.push('begin');
        const result = await work({ getRepository: () => managerRepo });
        txCalls.push('commit');
        return result;
      },
    ),
  };

  const service = new ContentAudienceRuleService(
    asRepo(rules),
    asRepo(articles),
    asRepo(campaigns),
    asRepo(segments),
    asRepo(medications),
    asRepo(conditions),
    asRepo(symptoms),
    asRepo(topics),
    asRepo(journeys),
    asRepo(audit),
    asRepo(estimates),
    asRepo(dataSource),
  );
  return {
    service,
    rules,
    audit,
    auditPayloads,
    estimates,
    txCalls,
    articles,
    campaigns,
    medications,
    managerRepo,
  };
}

const ageRule = { fact: AudienceFact.AGE, value: { gte: 18 } };
const medicationRule = {
  fact: AudienceFact.MEDICATION,
  value: { ids: [MEDICATION_ID] },
};

describe('audience rule writing', () => {
  it('requires a reason for an exclusion, for a campaign exactly as for an article', async () => {
    for (const subject of [
      { subject_type: 'CONTENT_ARTICLE' as const, subject_id: 'a1' },
      { subject_type: 'CAMPAIGN' as const, subject_id: 'c1' },
    ]) {
      const { service, txCalls } = make();
      await expect(
        service.upsert({
          ...subject,
          name: 'hide',
          effect: 'EXCLUDE',
          rule: ageRule,
          actor_user_id: 'admin-1',
        } as never),
      ).rejects.toMatchObject({
        response: { error_code: 'EXCLUSION_REASON_REQUIRED' },
      });
      expect(txCalls).toEqual([]);
    }
  });

  it('refuses a subject type the engine has no data source for', async () => {
    const { service } = make();
    await expect(
      service.upsert({
        subject_type: 'PHARMACY',
        subject_id: 'p1',
        name: 'nope',
        effect: 'INCLUDE',
        rule: ageRule,
        actor_user_id: 'admin-1',
      } as never),
    ).rejects.toMatchObject({
      response: { error_code: 'AUDIENCE_SUBJECT_TYPE_INVALID' },
    });
  });

  it('refuses to attach a rule to an id that does not exist, on either subject', async () => {
    const missingArticle = make({ articleExists: false });
    await expect(
      missingArticle.service.upsert({
        subject_type: 'CONTENT_ARTICLE',
        subject_id: 'ghost',
        name: 'orphan',
        effect: 'INCLUDE',
        rule: ageRule,
        actor_user_id: 'admin-1',
      } as never),
    ).rejects.toMatchObject({
      response: { error_code: 'AUDIENCE_SUBJECT_NOT_FOUND' },
    });

    const missingCampaign = make({ campaignExists: false });
    await expect(
      missingCampaign.service.upsert({
        subject_type: 'CAMPAIGN',
        subject_id: 'ghost',
        name: 'orphan',
        effect: 'INCLUDE',
        rule: ageRule,
        actor_user_id: 'admin-1',
      } as never),
    ).rejects.toMatchObject({
      response: { error_code: 'AUDIENCE_SUBJECT_NOT_FOUND' },
    });
    // The lookup went to the table that owns the id, not to both of them.
    expect(missingCampaign.articles.exist).not.toHaveBeenCalled();
    expect(missingCampaign.campaigns.exist).toHaveBeenCalled();
  });

  it('will not re-home an existing rule to another subject', async () => {
    const { service } = make({
      existing: {
        id: 'rule-1',
        subject_type: 'CONTENT_ARTICLE',
        subject_id: 'a1',
        effect: 'EXCLUDE',
        name: 'old',
      },
    });
    await expect(
      service.upsert({
        rule_id: 'rule-1',
        subject_type: 'CAMPAIGN',
        subject_id: 'c1',
        name: 'moved',
        effect: 'INCLUDE',
        rule: ageRule,
        actor_user_id: 'admin-1',
      } as never),
    ).rejects.toMatchObject({
      response: { error_code: 'AUDIENCE_RULE_SUBJECT_MISMATCH' },
    });
  });

  it('rejects an id that is not a row in the table that owns it, naming the table', async () => {
    const { service, txCalls } = make({ knownIds: [MEDICATION_ID] });
    await expect(
      service.upsert({
        subject_type: 'CONTENT_ARTICLE',
        subject_id: 'a1',
        name: 'ghost medication',
        effect: 'INCLUDE',
        rule: { fact: AudienceFact.MEDICATION, value: { ids: [GHOST_ID] } },
        actor_user_id: 'admin-1',
      } as never),
    ).rejects.toMatchObject({
      response: {
        error_code: 'AUDIENCE_IDS_UNRESOLVED',
        details: [{ table: 'medications', ids: [GHOST_ID] }],
      },
    });
    expect(txCalls).toEqual([]);
    // ...while the same rule with a real id is accepted.
    await expect(
      service.upsert({
        subject_type: 'CONTENT_ARTICLE',
        subject_id: 'a1',
        name: 'real medication',
        effect: 'INCLUDE',
        rule: medicationRule,
        actor_user_id: 'admin-1',
      } as never),
    ).resolves.toMatchObject({
      rule: { subject_type: 'CONTENT_ARTICLE' },
      estimate: { estimated_count: 7 },
    });
  });

  it('writes the rule and its audit entry in one transaction', async () => {
    const { service, audit, auditPayloads, txCalls } = make();
    await service.upsert({
      subject_type: 'CONTENT_ARTICLE',
      subject_id: 'a1',
      name: 'Adults on insulin',
      effect: 'INCLUDE',
      rule: medicationRule,
      reason: null,
      priority: 40,
      actor_user_id: 'admin-1',
    });
    expect(txCalls).toEqual(['begin', 'commit']);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'content.audience_rule',
        entityId: 'rule-1',
        action: 'create',
        userId: 'admin-1',
        payload: expect.objectContaining({
          subject_type: 'CONTENT_ARTICLE',
          estimated_count: 7,
          query_complexity: expect.any(Number),
        }),
      }),
    );
    // The estimate is recorded, the people are not.
    expect(JSON.stringify(auditPayloads)).not.toMatch(
      /phone_number|date_of_birth|user_ids/,
    );
  });

  it('deletes through the same transaction discipline', async () => {
    const row = {
      id: 'rule-1',
      subject_type: 'CAMPAIGN',
      subject_id: 'c1',
      effect: 'EXCLUDE',
      name: 'x',
    };
    const { service, managerRepo, audit, auditPayloads, txCalls } = make();
    (service as unknown as { rules: { findOne: unknown } }).rules = asRepo(
      repoStub({ findOne: jest.fn(async () => row) }),
    );
    await expect(service.remove('rule-1', 'admin-1')).resolves.toEqual({
      deleted: true,
    });
    expect(managerRepo.remove).toHaveBeenCalledWith(row);
    expect(txCalls).toEqual(['begin', 'commit']);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delete',
        payload: expect.objectContaining({
          subject_type: 'CAMPAIGN',
          subject_id: 'c1',
          effect: 'EXCLUDE',
        }),
      }),
    );
    // The audit entry names the rule that went away, which is all a later reviewer
    // can be given: the rule body is gone by design.
    expect(JSON.stringify(auditPayloads)).not.toMatch(/"rule":/);
  });

  it('refuses to delete a rule that is not there', async () => {
    const { service } = make({ existing: null });
    await expect(service.remove('nope', 'admin-1')).rejects.toThrow(
      'AUDIENCE_RULE_NOT_FOUND',
    );
  });
});

describe('audience rule validation for the visual builder', () => {
  it('answers without throwing, and reports what the rule costs', () => {
    const { service, estimates } = make();
    const result = service.validate({
      op: 'AND',
      // AGE only takes a range, so a builder that wants "under 18" writes NOT over
      // a gte - the vocabulary is deliberately narrow and does not accept `lt`.
      children: [
        ageRule,
        { op: 'NOT', child: { fact: AudienceFact.AGE, value: { gte: 18 } } },
      ],
    });
    expect(result.valid).toBe(true);
    expect(result.metrics).toMatchObject({
      predicates: 2,
      groups: 1,
      max_depth: 3,
      budget: 100,
    });
    expect(result.metrics.complexity).toBeLessThanOrEqual(
      result.metrics.budget,
    );
    expect(result.facts_used).toEqual([AudienceFact.AGE]);
    // Validation never costs a population query.
    expect(estimates.estimateRule).not.toHaveBeenCalled();
  });

  it('surfaces a rejected dimension as an unavailable fact, not as a server error', () => {
    const { service } = make();
    const result = service.validate({ fact: 'CITY', value: 'Tehran' });
    expect(result.valid).toBe(false);
    // The answer has to say "not available yet, and here is why", because the
    // tempting mistake is to read "unknown fact" as a typo and try a synonym.
    expect(result.errors.join(' ')).toMatch(/not available yet/i);
    expect(result.errors.join(' ')).toMatch(/city or address column/i);
    expect(result.errors.join(' ')).toMatch(/taxonomy\/limits/);
  });

  it('dry-run names the ids it could not resolve, and writes nothing', async () => {
    const { service, txCalls, estimates } = make({ knownIds: [] });
    const result = await service.dryRun({
      fact: AudienceFact.MEDICATION,
      value: { ids: [GHOST_ID] },
    });
    expect(result.valid).toBe(false);
    expect(result.unresolved_ids).toEqual([
      { table: 'medications', ids: [GHOST_ID] },
    ]);
    expect(result.errors.join(' ')).toMatch(/no row for/);
    expect(txCalls).toEqual([]);
    // A dry run that could not resolve its ids does not go and count a population.
    expect(estimates.estimateRule).not.toHaveBeenCalled();
  });

  it('the admin "validate" button resolves ids and returns an aggregate estimate', async () => {
    const { service, estimates } = make();
    const result = await service.validateAgainstDatabase(medicationRule);
    expect(result).toMatchObject({
      valid: true,
      estimate: { estimated_count: 7 },
    });
    expect(result).not.toHaveProperty('estimate.user_ids');
    expect(estimates.estimateRule).toHaveBeenCalledTimes(1);

    const broken = await service.validateAgainstDatabase({
      fact: AudienceFact.AGE,
      value: {},
    });
    expect(broken).toMatchObject({ valid: false, estimate: null });
  });
});

describe('audience rule loading', () => {
  it('reads a whole page of subjects in one query and groups the rows', async () => {
    const rows = [
      {
        subject_id: 'a1',
        subject_type: 'CONTENT_ARTICLE',
        effect: 'INCLUDE',
        priority: 10,
      },
      {
        subject_id: 'a2',
        subject_type: 'CONTENT_ARTICLE',
        effect: 'EXCLUDE',
        priority: 5,
      },
      {
        subject_id: 'a1',
        subject_type: 'CONTENT_ARTICLE',
        effect: 'EXCLUDE',
        priority: 20,
      },
    ];
    const rules = repoStub({ find: jest.fn(async () => rows) });
    const { service } = make();
    (service as unknown as { rules: unknown }).rules = asRepo(rules);

    const grouped = await service.listForSubjects('CONTENT_ARTICLE', [
      'a1',
      'a2',
      'a3',
    ]);
    expect(rules.find).toHaveBeenCalledTimes(1);
    expect(
      grouped.get('a1')?.map((row: { effect: string }) => row.effect),
    ).toEqual(['INCLUDE', 'EXCLUDE']);
    expect(grouped.get('a2')).toHaveLength(1);
    expect(grouped.has('a3')).toBe(false);
  });

  it('skips the query entirely when there is nothing to load', async () => {
    const rules = repoStub({ find: jest.fn(async () => []) });
    const { service } = make();
    (service as unknown as { rules: unknown }).rules = asRepo(rules);
    const grouped = await service.listForSubjects('CAMPAIGN', []);
    expect(grouped.size).toBe(0);
    expect(rules.find).not.toHaveBeenCalled();
  });
});
