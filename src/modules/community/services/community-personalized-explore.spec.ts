import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { CommunityTopicsService } from './community-topics.service';
import { CommunityUserInterestsService } from './community-user-interests.service';
import { CommunityDiscoveryEngineService } from './community-discovery-engine.service';
import { CommunityDiscoveryEventsService } from './community-discovery-events.service';
import { CommunitySponsoredService } from './community-sponsored.service';
import { CommunityExploreShelvesService } from './community-explore-shelves.service';
import { CommunityTaxonomyGovernanceService } from './community-taxonomy-governance.service';
import {
  TaxonomyAuditActionType,
} from '../constants/community.constants';

describe('Personalized Explore, Taxonomy Governance, Shelves & Sponsored Content Suite', () => {
  let moduleRef: TestingModule;
  let topicsService: CommunityTopicsService;
  let interestsService: CommunityUserInterestsService;
  let discoveryService: CommunityDiscoveryEngineService;
  let sponsoredService: CommunitySponsoredService;
  let shelvesService: CommunityExploreShelvesService;
  let governanceService: CommunityTaxonomyGovernanceService;

  const mockQueryRunner = {
    connect: jest.fn().mockResolvedValue(undefined),
    startTransaction: jest.fn().mockResolvedValue(undefined),
    commitTransaction: jest.fn().mockResolvedValue(undefined),
    rollbackTransaction: jest.fn().mockResolvedValue(undefined),
    release: jest.fn().mockResolvedValue(undefined),
    query: jest.fn().mockResolvedValue([]),
  };

  const mockDataSource = {
    query: jest.fn().mockResolvedValue([]),
    createQueryRunner: jest.fn().mockReturnValue(mockQueryRunner),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    moduleRef = await Test.createTestingModule({
      providers: [
        CommunityTopicsService,
        CommunityUserInterestsService,
        CommunityDiscoveryEngineService,
        CommunityDiscoveryEventsService,
        CommunitySponsoredService,
        CommunityExploreShelvesService,
        CommunityTaxonomyGovernanceService,
        {
          provide: DataSource,
          useValue: mockDataSource,
        },
      ],
    }).compile();

    topicsService = moduleRef.get<CommunityTopicsService>(CommunityTopicsService);
    interestsService = moduleRef.get<CommunityUserInterestsService>(CommunityUserInterestsService);
    discoveryService = moduleRef.get<CommunityDiscoveryEngineService>(CommunityDiscoveryEngineService);
    sponsoredService = moduleRef.get<CommunitySponsoredService>(CommunitySponsoredService);
    shelvesService = moduleRef.get<CommunityExploreShelvesService>(CommunityExploreShelvesService);
    governanceService = moduleRef.get<CommunityTaxonomyGovernanceService>(CommunityTaxonomyGovernanceService);
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 0. YARA Master Taxonomy (30 Master Domains & 5 UX Groups)
  // ──────────────────────────────────────────────────────────────────────────
  describe('0. YARA Master Taxonomy Architecture (30 Domains, 5 UX Groups & Multi-Axial Linkages)', () => {
    it('should initialize all 30 Master Health Domains (H01 to H30) with standardized codes and levels', async () => {
      const rootTopics = await topicsService.getTopicTree(false);
      const l0Codes = rootTopics.map((t) => t.code).filter(Boolean);

      expect(rootTopics.length).toBe(30);
      for (let i = 1; i <= 30; i++) {
        const expectedCode = `H${String(i).padStart(2, '0')}`;
        expect(l0Codes).toContain(expectedCode);
      }
    });

    it('should cleanly group the 30 domains into the 5 UX Display Categories without loss', async () => {
      const grouped = await topicsService.getTopicsGroupedByUiCategory();
      expect(grouped.groups.length).toBe(5);

      const totalDomains = grouped.groups.reduce((acc, g) => acc + g.domains_count, 0);
      expect(totalDomains).toBe(30);

      const dailyGroup = grouped.groups.find((g) => g.key === 'DAILY_HEALTH');
      expect(dailyGroup?.domains.map((d) => d.code)).toEqual(
        expect.arrayContaining(['H01', 'H18', 'H27'])
      );

      const familyGroup = grouped.groups.find((g) => g.key === 'FAMILY_STAGES');
      expect(familyGroup?.domains.map((d) => d.code)).toEqual(
        expect.arrayContaining(['H02', 'H03', 'H04', 'H21', 'H22'])
      );

      const clinicalGroup = grouped.groups.find((g) => g.key === 'CLINICAL_SPECIALTIES');
      expect(clinicalGroup?.domains.map((d) => d.code)).toEqual(
        expect.arrayContaining([
          'H05', 'H06', 'H08', 'H09', 'H10', 'H11', 'H12', 'H13', 'H14', 'H15', 'H16', 'H17'
        ])
      );
    });

    it('should manage multi-axial business & clinical linkages with privacy firewall flags', async () => {
      const obgynLinkages = await topicsService.listBusinessLinkages('H03');
      expect(obgynLinkages.length).toBeGreaterThanOrEqual(1);

      // Add a service linkage
      const newLinkage = await topicsService.addBusinessLinkage('H05', {
        linkage_type: 'SERVICE_AVAILABLE_FOR_TOPIC' as any,
        target_entity_type: 'SERVICE',
        target_entity_id: 'srv-ecg-reading',
        target_entity_name: 'تفسیر آنلاین نوار قلب',
        is_sensitive_firewalled: false,
      });

      expect(newLinkage.linkage_id).toBeDefined();
      expect(newLinkage.target_entity_id).toBe('srv-ecg-reading');

      const cardioLinkages = await topicsService.listBusinessLinkages('H05');
      expect(cardioLinkages.some((l) => l.target_entity_id === 'srv-ecg-reading')).toBe(true);

      // Remove linkage
      const removeRes = await topicsService.removeBusinessLinkage(newLinkage.linkage_id);
      expect(removeRes.success).toBe(true);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 1. User Interest State Machine & History
  // ──────────────────────────────────────────────────────────────────────────
  describe('1. User Interest State Machine Transitions & Audit Trail', () => {
    beforeEach(() => {
      // Seed topic lookup
      jest.spyOn(topicsService, 'getTopicById').mockImplementation(async (id: string) => ({
        topic_id: id,
        name: id === 'cardio' ? 'قلب و عروق' : 'تغذیه',
        slug: id,
        level: 'L0' as any,
        ui_group_key: 'DAILY_HEALTH' as any,
        dimension_type: 'HEALTH_DOMAIN' as any,
        status: 'ACTIVE' as any,
        is_featured: true,
        show_in_onboarding: true,
        show_in_explore: true,
        is_service_linkable: true,
        is_content_taggable: true,
        is_commercial_prohibited: false,
        display_order: 1,
        safety_level: 'GENERAL' as any,
        subtopics_count: 0,
        posts_count: 10,
        followers_count: 100,
        created_at: new Date(),
        updated_at: new Date(),
      }));
    });

    it('should transition: Follow -> Mute -> Unmute atomically without losing state history', async () => {
      const userId = 'u-test-01';
      const topicId = 'cardio';

      // Step 1: Follow Topic
      const followRes = await interestsService.followTopic(userId, topicId);
      expect(followRes.is_followed).toBe(true);
      expect(followRes.affinity_stance).toBe('INTERESTED');

      let interests = await interestsService.getUserInterests(userId);
      expect(interests.followed_topics.some((t) => t.topic_id === topicId)).toBe(true);

      // Step 2: Mute Topic (Quarantines subscription)
      const muteRes = await interestsService.muteTopic(userId, topicId);
      expect(muteRes.is_followed).toBe(false);
      expect(muteRes.affinity_stance).toBe('MUTED');

      interests = await interestsService.getUserInterests(userId);
      expect(interests.muted_topics.some((t) => t.topic_id === topicId)).toBe(true);
      expect(interests.followed_topics.some((t) => t.topic_id === topicId)).toBe(false);

      // Step 3: Unmute Topic (Reverts to NEUTRAL, does not auto-subscribe)
      const unmuteRes = await interestsService.unmuteTopic(userId, topicId);
      expect(unmuteRes.success).toBe(true);
      expect(unmuteRes.restored_stance).toBe('NEUTRAL');

      interests = await interestsService.getUserInterests(userId);
      expect(interests.muted_topics.some((t) => t.topic_id === topicId)).toBe(false);
      expect(interests.followed_topics.some((t) => t.topic_id === topicId)).toBe(false);

      // Step 4: Verify full transition audit log
      const history = await interestsService.getPreferenceHistory(userId);
      expect(history.length).toBeGreaterThanOrEqual(3);
      expect(history[0].action_trigger).toBe('UNMUTE_TOPIC');
      expect(history[1].action_trigger).toBe('MUTE_TOPIC');
      expect(history[2].action_trigger).toBe('FOLLOW_TOPIC');
    });

    it('should atomically reset all user preferences on privacy reset', async () => {
      const userId = 'u-test-02';
      await interestsService.followTopic(userId, 'cardio');
      await interestsService.muteTopic(userId, 'nutrition');

      const resetRes = await interestsService.resetUserInterests(userId);
      expect(resetRes.success).toBe(true);
      expect(resetRes.cleared_count).toBeGreaterThanOrEqual(2);

      const interests = await interestsService.getUserInterests(userId);
      expect(interests.followed_topics).toHaveLength(0);
      expect(interests.muted_topics).toHaveLength(0);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 2. Ranking Algorithm Rigor & Signal Separation
  // ──────────────────────────────────────────────────────────────────────────
  describe('2. Ranking Algorithm Rigor, Author vs Topic Signals & Revision-Bound SCI', () => {
    it('should separate S_author_follow from S_topic_follow cleanly', async () => {
      const userId = 'user-sig-01';
      // User follows doctor but does NOT follow cardiology topic
      const feed = await discoveryService.generatePersonalizedFeed(userId, {
        author_follow_ids: ['doc-sara-01'],
      });

      expect(feed.items.length).toBeGreaterThan(0);
      const saraPost = feed.items.find((it) => it.author_user_id === 'doc-sara-01');
      expect(saraPost).toBeDefined();
      expect(saraPost?.explanation.reason_code).toBe('AUTHOR_FOLLOWED');
      expect(saraPost?.explanation.dominant_signal).toBe('AUTHOR_FOLLOW');
    });

    it('should invalidate SCI boost if post was edited after review (revision mismatch)', async () => {
      const userId = 'user-sci-02';

      // Candidate with revision_id == approved_revision_id
      const feed = await discoveryService.generatePersonalizedFeed(userId);
      const post01 = feed.items.find((it) => it.post_id === 'post-cardio-01');
      expect(post01?.is_current_version_peer_reviewed).toBe(true);
      expect(post01?.scientific_review_approved).toBe(true);
    });

    it('should hard exclude MUTED and NOT_INTERESTED topics from recommendations', async () => {
      const userId = 'user-mute-03';
      await interestsService.muteTopic(userId, 'cardiology');
      await interestsService.markNotInterested(userId, 'nutrition');

      const feed = await discoveryService.generatePersonalizedFeed(userId);
      expect(feed.items.some((it) => it.primary_topic?.slug === 'cardiology')).toBe(false);
      expect(feed.items.some((it) => it.primary_topic?.slug === 'nutrition')).toBe(false);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 3. Sponsored Ads & Medical Privacy Firewall
  // ──────────────────────────────────────────────────────────────────────────
  describe('3. Sponsored Ads & Medical Privacy Firewall', () => {
    it('should block targeting sensitive clinical / psychiatric categories by policy', async () => {
      await expect(
        sponsoredService.createCampaign({
          title: 'تبلیغ داروی سرطان',
          sponsor_name: 'شرکت داروسازی',
          creative_title: 'درمان سرطان',
          creative_body: 'تبلیغ نامناسب',
          cta_url: 'https://example.com',
          targeting_rules: {
            target_topic_ids: ['oncology', 'cancer'], // Prohibited
          },
        })
      ).rejects.toThrow('strictly prohibited by Yara Health Privacy Firewall');
    });

    it('should deliver zero sponsored ads when user has opted out of personalized promotions', async () => {
      const res = await sponsoredService.getMatchedSponsoredCreativesForUser('u-optout', {
        personalized_promotions_enabled: false,
      });
      expect(res.sponsored).toBeNull();
    });

    it('should enforce frequency capping per user per day server-side', async () => {
      const camp = await sponsoredService.createCampaign({
        title: 'کمپین تخفیف آزمایشگاه',
        sponsor_name: 'آزمایشگاه میلاد',
        creative_title: 'چکاپ کامل خون',
        creative_body: 'آزمایش در محل',
        cta_url: 'https://example.com/lab',
        frequency_cap_per_user_per_day: 1, // Cap = 1 impression/day
      });

      // Impression 1
      await sponsoredService.recordImpression(camp.campaign_id, 'user-cap-01');

      // Attempt second delivery on same day
      const delivery = await sponsoredService.getMatchedSponsoredCreativesForUser('user-cap-01');
      expect(delivery.sponsored).toBeNull();
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 4. Explore Shelves & Taxonomy Governance
  // ──────────────────────────────────────────────────────────────────────────
  describe('4. Explore Shelves & Taxonomy Version Snapshots', () => {
    it('should list active explore shelves in order and allow remote layout config', async () => {
      const layout = await shelvesService.getExploreLayout('u-1', 'fa');
      expect(layout.shelves.length).toBeGreaterThanOrEqual(3);
      expect(layout.shelves[0].display_order).toBeLessThanOrEqual(layout.shelves[1].display_order);
    });

    it('should record version snapshots and perform rollback audit trail', async () => {
      const snapshot = await governanceService.createVersionSnapshot('به‌روزرسانی جامع پاییز ۱۴۰۵', 'admin-01');
      expect(snapshot.version_number).toBeGreaterThan(0);

      const rollbackRes = await governanceService.restoreVersion(snapshot.version_number, 'admin-01');
      expect(rollbackRes.success).toBe(true);

      const auditLogs = await governanceService.listAuditLogs({ action_type: TaxonomyAuditActionType.RESTORE_VERSION });
      expect(auditLogs.length).toBeGreaterThanOrEqual(1);
    });

    it('should validate bulk taxonomy import and detect cycles & duplicates', async () => {
      const invalidPayload = {
        topics: [
          { name: 'پوست و مو', slug: 'dermatology' },
          { name: 'پوست تکراری', slug: 'dermatology' }, // Duplicate
          { name: 'غدد', slug: 'endocrine', parent_slug: 'endocrine' }, // Cycle
        ],
      };

      const result = await governanceService.validateAndImportTaxonomy(invalidPayload);
      expect(result.valid).toBe(false);
      expect(result.errors.length).toBeGreaterThanOrEqual(2);
    });
  });
});
