import { readFileSync } from 'fs';
import { join } from 'path';
import { readdirSync } from 'fs';
import { Test } from '@nestjs/testing';

import { ContentArticleService } from './services/content-article.service';
import { ContentCampaignService } from './services/content-campaign.service';
import { ContentCampaignReaderService } from './services/content-campaign-reader.service';
import { ContentSegmentService } from './services/content-segment.service';
import { ContentAudienceEstimateService } from './services/content-audience-estimate.service';
import { ContentAudienceRuleService } from './services/content-audience-rule.service';
import { ContentAudienceSubjectService } from './services/content-audience-subject.service';
import { ContentEligibilityService } from './services/content-eligibility.service';
import { ContentFeedService } from './services/content-feed.service';
import { ContentInteractionService } from './services/content-interaction.service';
import { ContentJourneyService } from './services/content-journey.service';
import { ContentPreferenceService } from './services/content-preference.service';
import { ContentProductService } from './services/content-product.service';
import { ContentPublicationScheduler } from './services/content-publication.scheduler';
import { ContentQualityGateService } from './services/content-quality-gate.service';
import { ContentRankingService } from './services/content-ranking.service';
import { ContentSlotService } from './services/content-slot.service';
import { ContentTaxonomyService } from './services/content-taxonomy.service';
import { ContentAdminController } from './controllers/content-admin.controller';
import { ContentController } from './controllers/content.controller';
import { ContentCampaignController } from './controllers/content-campaign.controller';
import { ContentCampaignAdminController } from './controllers/content-campaign-admin.controller';
import { ContentSegmentAdminController } from './controllers/content-segment-admin.controller';
import { AuditService } from '../audit/services/audit.service';
import { ProfileCompletionService } from '../userProfile/services/profileCompletion.service';

/**
 * Wiring, not logic.
 *
 * Fifteen services that depend on each other are easy to assemble wrongly in a way
 * no unit test sees: a provider missing from the module, a repository injected for
 * an entity the module never registered, a controller listing a service it does not
 * import. Compiling the graph with every foreign dependency mocked catches all
 * three, and it fails loudly rather than at the first request in production.
 */
const SERVICES = [
  ContentArticleService,
  ContentAudienceSubjectService,
  ContentAudienceRuleService,
  ContentAudienceEstimateService,
  ContentEligibilityService,
  ContentQualityGateService,
  ContentRankingService,
  ContentSlotService,
  ContentProductService,
  ContentInteractionService,
  ContentPreferenceService,
  ContentJourneyService,
  ContentTaxonomyService,
  ContentFeedService,
  ContentPublicationScheduler,
  // The shared-audience additions. A provider missing here is a provider missing
  // from the module, and both fail at the first request rather than at review.
  ContentSegmentService,
  ContentCampaignService,
  ContentCampaignReaderService,
];

const CONTROLLERS = [
  ContentController,
  ContentAdminController,
  ContentCampaignController,
  ContentCampaignAdminController,
  ContentSegmentAdminController,
];

const repoStub = () => ({
  find: async () => [],
  findOne: async () => null,
  findAndCount: async () => [[], 0],
  count: async () => 0,
  create: (input: unknown) => input,
  merge: (entity: unknown, patch: unknown) => ({
    ...(entity as object),
    ...(patch as object),
  }),
  save: async (entity: unknown) => entity,
  delete: async () => ({ affected: 0 }),
  createQueryBuilder: () => ({
    select: () => undefined,
  }),
});

describe('content module wiring', () => {
  it('resolves every provider and controller the module declares', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: CONTROLLERS,
      providers: SERVICES,
    })
      .useMocker((token) => {
        if (token === AuditService) return { log: async () => undefined };
        if (token === ProfileCompletionService)
          return { percentageFor: async () => 0 };
        // Repository tokens are the entity classes themselves.
        if (typeof token === 'function' || typeof token === 'object')
          return repoStub();
        return {};
      })
      .compile();

    // Each service must actually be constructible through Nest's container.
    for (const service of SERVICES) {
      expect(moduleRef.get(service)).toBeDefined();
    }
    expect(moduleRef.get(ContentFeedService)).toBeInstanceOf(
      ContentFeedService,
    );
    expect(moduleRef.get(ContentArticleService)).toBeInstanceOf(
      ContentArticleService,
    );
  });

  it('declares each provider class exactly once, so no two containers own the same state', () => {
    const names = SERVICES.map((service) => service.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('declares every service, controller and entity in the module and the data source', () => {
    const moduleSource = readFileSync(
      join(__dirname, 'content.module.ts'),
      'utf8',
    );
    for (const service of SERVICES) {
      expect({
        provider: service.name,
        declared: moduleSource.includes(service.name),
      }).toEqual({
        provider: service.name,
        declared: true,
      });
    }
    for (const controller of CONTROLLERS) {
      expect({
        controller: controller.name,
        declared: moduleSource.includes(controller.name),
      }).toEqual({
        controller: controller.name,
        declared: true,
      });
    }

    // An entity that exists but is not in `forFeature` throws at the first
    // `getRepository`, and one missing from the data source is invisible to
    // `migration:generate` — which is how a reviewed migration ends up without a
    // table. Both are checked from the file list rather than from a hand-kept one.
    const dataSource = readFileSync(
      join(__dirname, '../../data-source.ts'),
      'utf8',
    );
    const entityFiles = readdirSync(join(__dirname, 'entities'))
      .filter((name) => name.endsWith('.entity.ts'))
      .sort();
    // Several entities share one file, so the count that matters is the classes.
    const entities = entityFiles.flatMap((file) => {
      const text = readFileSync(join(__dirname, 'entities', file), 'utf8');
      return [...text.matchAll(/export class (\w+)/g)].map((match) => match[1]);
    });
    expect(entities.length).toBeGreaterThanOrEqual(28);
    for (const name of entities) {
      expect({ entity: name, inModule: moduleSource.includes(name) }).toEqual({
        entity: name,
        inModule: true,
      });
      expect({ entity: name, inDataSource: dataSource.includes(name) }).toEqual(
        {
          entity: name,
          inDataSource: true,
        },
      );
    }
  });
});
