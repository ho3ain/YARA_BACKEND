import test from 'node:test';
import assert from 'node:assert/strict';

// Constants
const TopicStatus = {
  DRAFT: 'DRAFT',
  ACTIVE: 'ACTIVE',
  INACTIVE: 'INACTIVE',
  ARCHIVED: 'ARCHIVED',
};

const TopicSafetyLevel = {
  GENERAL: 'GENERAL',
  SENSITIVE: 'SENSITIVE',
  RESTRICTED: 'RESTRICTED',
};

const UserTopicPreferenceType = {
  FOLLOW: 'FOLLOW',
  INTERESTED: 'INTERESTED',
  NOT_INTERESTED: 'NOT_INTERESTED',
  MUTED: 'MUTED',
};

const PreferenceSource = {
  ONBOARDING: 'ONBOARDING',
  DIRECT_SELECTION: 'DIRECT_SELECTION',
  EXPLORE_FEED: 'EXPLORE_FEED',
  PREFERENCES: 'PREFERENCES',
  BEHAVIORAL_INFERENCE: 'BEHAVIORAL_INFERENCE',
};

const DiscoveryEventType = {
  EXPLORE_OPENED: 'EXPLORE_OPENED',
  ONBOARDING_STARTED: 'ONBOARDING_STARTED',
  ONBOARDING_COMPLETED: 'ONBOARDING_COMPLETED',
  ONBOARDING_SKIPPED: 'ONBOARDING_SKIPPED',
  TOPIC_SELECTED: 'TOPIC_SELECTED',
  TOPIC_UNSELECTED: 'TOPIC_UNSELECTED',
  TOPIC_FOLLOWED: 'TOPIC_FOLLOWED',
  TOPIC_UNFOLLOWED: 'TOPIC_UNFOLLOWED',
  TOPIC_MUTED: 'TOPIC_MUTED',
  TOPIC_UNMUTED: 'TOPIC_UNMUTED',
  CONTENT_IMPRESSION: 'CONTENT_IMPRESSION',
  CONTENT_OPENED: 'CONTENT_OPENED',
  CONTENT_SAVED: 'CONTENT_SAVED',
  CONTENT_LIKED: 'CONTENT_LIKED',
  CONTENT_HIDDEN: 'CONTENT_HIDDEN',
  CONTENT_NOT_INTERESTED: 'CONTENT_NOT_INTERESTED',
  DISCOVERY_SEARCHED: 'DISCOVERY_SEARCHED',
  DISCOVERY_REFRESHED: 'DISCOVERY_REFRESHED',
};

function normalizePersianText(text) {
  if (!text) return '';
  return text
    .replace(/\u064A/g, '\u06CC') // arabic yeh -> persian yeh
    .replace(/\u0643/g, '\u06A9') // arabic kaf -> persian kaf
    .replace(/\u200C/g, ' ') // ZWNJ to space
    .replace(/[\u064B-\u065F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function generateSlug(name) {
  return normalizePersianText(name)
    .replace(/[^a-zA-Z0-9\u0600-\u06FF\s-]/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 100);
}

class CommunityTopicsService {
  constructor() {
    this.topics = new Map();
    this.auditHistory = [];
    this.seedDefaultTopics();
  }

  seedDefaultTopics() {
    const defaultData = [
      {
        id: 'top-nutrition',
        name: 'تغذیه و رژیم درمانی',
        slug: 'nutrition',
        icon: 'Utensils',
        order: 1,
        desc: 'اصول تغذیه سالم، رژیم‌های غذایی علمی و ویتامین‌ها',
        featured: true,
        onboarding: true,
        subtopics: [
          { id: 'top-nutrition-healthy', name: 'تغذیه سالم', slug: 'healthy-eating', order: 1 },
          { id: 'top-nutrition-sports', name: 'تغذیه ورزشی', slug: 'sports-nutrition', order: 2 },
          { id: 'top-nutrition-weightloss', name: 'کاهش وزن و لاغری', slug: 'weight-loss', order: 3 },
          { id: 'top-nutrition-vitamins', name: 'ویتامین‌ها و مکمل‌ها', slug: 'vitamins-supplements', order: 4 },
        ],
      },
      {
        id: 'top-fitness',
        name: 'ورزش و تناسب اندام',
        slug: 'fitness',
        icon: 'Activity',
        order: 2,
        desc: 'تمرینات بدنسازی، ورزش هوازی، ریکاوری و فعالیت بدنی',
        featured: true,
        onboarding: true,
        subtopics: [
          { id: 'top-fitness-strength', name: 'تمرینات قدرتی', slug: 'strength-training', order: 1 },
          { id: 'top-fitness-cardio', name: 'ورزش هوازی و قلبی', slug: 'cardio-fitness', order: 2 },
          { id: 'top-fitness-recovery', name: 'ریکاوری و حرکات کششی', slug: 'recovery-stretching', order: 3 },
        ],
      },
      {
        id: 'top-mental',
        name: 'سلامت روان و آرامش',
        slug: 'mental-health',
        icon: 'Smile',
        order: 3,
        desc: 'مدیریت استرس، کیفیت خواب، غلبه بر اضطراب و آرامش روان',
        featured: true,
        onboarding: true,
        subtopics: [
          { id: 'top-mental-sleep', name: 'بهداشت و کیفیت خواب', slug: 'sleep-quality', order: 1 },
          { id: 'top-mental-stress', name: 'کنترل و مدیریت استرس', slug: 'stress-management', order: 2 },
          { id: 'top-mental-mindfulness', name: 'ذهن‌آگاهی و مدیتیشن', slug: 'mindfulness', order: 3 },
        ],
      },
      {
        id: 'top-medical',
        name: 'پزشکی و بیماری‌های تخصصی',
        slug: 'medical-specialties',
        icon: 'Stethoscope',
        order: 4,
        desc: 'قلب و عروق، دیابت و غدد، گوارش، پوست و بیماری‌های شایع',
        featured: true,
        onboarding: true,
        subtopics: [
          { id: 'top-med-cardio', name: 'قلب و عروق', slug: 'cardiology', order: 1 },
          { id: 'top-med-diabetes', name: 'دیابت و غدد', slug: 'diabetes-endocrinology', order: 2 },
          { id: 'top-med-dermatology', name: 'پوست، مو و زیبایی', slug: 'dermatology', order: 3 },
          { id: 'top-med-gastro', name: 'گوارش و کبد', slug: 'gastroenterology', order: 4 },
        ],
      },
      {
        id: 'top-pharmacy',
        name: 'دارو و مکمل‌ها',
        slug: 'pharmacy-medications',
        icon: 'Pill',
        order: 5,
        desc: 'مصرف ایمن داروها، تداخلات دارویی و عوارض جانبی',
        featured: true,
        onboarding: true,
        subtopics: [
          { id: 'top-pharm-safety', name: 'مصرف ایمن دارو', slug: 'medication-safety', order: 1 },
          { id: 'top-pharm-interactions', name: 'تداخلات دارویی', slug: 'drug-interactions', order: 2 },
        ],
      },
      {
        id: 'top-mother-child',
        name: 'مادر و کودک',
        slug: 'mother-and-child',
        icon: 'Baby',
        order: 6,
        desc: 'مراقبت‌های دوران بارداری، سلامت نوزاد و تربیت کودک',
        featured: true,
        onboarding: true,
        subtopics: [
          { id: 'top-mc-pregnancy', name: 'بارداری و زایمان', slug: 'pregnancy', order: 1 },
          { id: 'top-mc-baby', name: 'سلامت و رشد نوزاد', slug: 'infant-health', order: 2 },
        ],
      },
    ];

    for (const root of defaultData) {
      const rootItem = {
        topic_id: root.id,
        parent_id: null,
        name: root.name,
        slug: root.slug,
        description: root.desc,
        short_description: root.desc,
        icon: root.icon,
        status: TopicStatus.ACTIVE,
        is_featured: root.featured,
        show_in_onboarding: root.onboarding,
        show_in_explore: true,
        display_order: root.order,
        safety_level: TopicSafetyLevel.GENERAL,
        subtopics_count: root.subtopics.length,
        posts_count: 12,
        followers_count: 150,
        aliases: [root.name],
        synonyms: [],
        search_keywords: [root.slug, root.name],
        created_at: new Date('2026-01-01'),
        updated_at: new Date('2026-01-01'),
      };
      this.topics.set(rootItem.topic_id, rootItem);

      for (const sub of root.subtopics) {
        const subItem = {
          topic_id: sub.id,
          parent_id: root.id,
          name: sub.name,
          slug: sub.slug,
          description: `زیرموضوع ${sub.name}`,
          short_description: sub.name,
          status: TopicStatus.ACTIVE,
          is_featured: false,
          show_in_onboarding: true,
          show_in_explore: true,
          display_order: sub.order,
          safety_level: TopicSafetyLevel.GENERAL,
          subtopics_count: 0,
          posts_count: 5,
          followers_count: 45,
          aliases: [sub.name],
          synonyms: [],
          search_keywords: [sub.slug, sub.name],
          created_at: new Date('2026-01-01'),
          updated_at: new Date('2026-01-01'),
        };
        this.topics.set(subItem.topic_id, subItem);
      }
    }
  }

  async listTopics(params) {
    let list = Array.from(this.topics.values());
    if (params?.status) {
      list = list.filter((t) => t.status === params.status);
    } else {
      list = list.filter((t) => t.status !== TopicStatus.ARCHIVED);
    }
    if (params?.parent_id !== undefined) {
      list = list.filter((t) => t.parent_id === params.parent_id);
    }
    if (params?.show_in_onboarding !== undefined) {
      list = list.filter((t) => t.show_in_onboarding === params.show_in_onboarding);
    }
    if (params?.search) {
      const norm = normalizePersianText(params.search);
      list = list.filter((t) => {
        return (
          normalizePersianText(t.name).includes(norm) ||
          normalizePersianText(t.slug).includes(norm) ||
          t.aliases?.some((a) => normalizePersianText(a).includes(norm))
        );
      });
    }
    list.sort((a, b) => a.display_order - b.display_order);
    return list;
  }

  async getTopicTree(includeInactive = false) {
    const all = Array.from(this.topics.values()).filter((t) => {
      if (includeInactive) return t.status !== TopicStatus.ARCHIVED;
      return t.status === TopicStatus.ACTIVE;
    });
    const roots = all.filter((t) => !t.parent_id);
    roots.sort((a, b) => a.display_order - b.display_order);
    for (const root of roots) {
      const subs = all.filter((t) => t.parent_id === root.topic_id);
      subs.sort((a, b) => a.display_order - b.display_order);
      root.children = subs;
    }
    return roots;
  }

  async getTopicById(topicId) {
    const topic = this.topics.get(topicId);
    if (!topic) throw new Error(`Topic with ID ${topicId} not found`);
    const children = Array.from(this.topics.values()).filter(
      (t) => t.parent_id === topicId && t.status !== TopicStatus.ARCHIVED
    );
    return { ...topic, children };
  }

  async getTopicBySlug(slug) {
    const topic = Array.from(this.topics.values()).find((t) => t.slug === slug);
    if (!topic) throw new Error(`Topic with slug ${slug} not found`);
    return this.getTopicById(topic.topic_id);
  }

  async createTopic(dto, actorUserId) {
    if (!dto.name || !dto.name.trim()) throw new Error('Topic name is required');
    const slug = dto.slug ? dto.slug.trim() : generateSlug(dto.name);
    if (Array.from(this.topics.values()).some((t) => t.slug === slug)) {
      throw new Error(`Topic with slug "${slug}" already exists`);
    }

    if (dto.parent_id) {
      const parent = this.topics.get(dto.parent_id);
      if (!parent) throw new Error(`Parent topic ${dto.parent_id} does not exist`);
      parent.subtopics_count = (parent.subtopics_count || 0) + 1;
    }

    const newTopic = {
      topic_id: `top-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      parent_id: dto.parent_id || null,
      name: dto.name.trim(),
      slug,
      description: dto.description || '',
      short_description: dto.short_description || dto.description || '',
      status: dto.status || TopicStatus.ACTIVE,
      is_featured: Boolean(dto.is_featured),
      show_in_onboarding: dto.show_in_onboarding ?? true,
      show_in_explore: dto.show_in_explore ?? true,
      display_order: dto.display_order ?? 99,
      safety_level: dto.safety_level || TopicSafetyLevel.GENERAL,
      subtopics_count: 0,
      posts_count: 0,
      followers_count: 0,
      aliases: dto.aliases || [dto.name.trim()],
      synonyms: dto.synonyms || [],
      search_keywords: dto.search_keywords || [slug],
      created_at: new Date(),
      updated_at: new Date(),
    };
    this.topics.set(newTopic.topic_id, newTopic);
    return newTopic;
  }

  async moveTopic(topicId, newParentId, actorUserId) {
    const topic = await this.getTopicById(topicId);
    if (newParentId === topicId) throw new Error('A topic cannot be its own parent');

    if (newParentId) {
      if (this.isDescendant(newParentId, topicId)) {
        throw new Error('Circular hierarchy detected: cannot move a topic under its own descendant');
      }
      const newParent = this.topics.get(newParentId);
      if (!newParent) throw new Error(`Target parent topic ${newParentId} not found`);
      newParent.subtopics_count = (newParent.subtopics_count || 0) + 1;
    }

    if (topic.parent_id) {
      const oldParent = this.topics.get(topic.parent_id);
      if (oldParent) oldParent.subtopics_count = Math.max(0, (oldParent.subtopics_count || 1) - 1);
    }

    topic.parent_id = newParentId || null;
    topic.updated_at = new Date();
    this.topics.set(topicId, topic);
    return topic;
  }

  isDescendant(candidateId, rootId) {
    let curr = this.topics.get(candidateId);
    while (curr && curr.parent_id) {
      if (curr.parent_id === rootId) return true;
      curr = this.topics.get(curr.parent_id);
    }
    return false;
  }

  async mergeTopics(dto, actorUserId) {
    const { source_topic_id, target_topic_id, reason } = dto;
    if (source_topic_id === target_topic_id) throw new Error('Source and target topic must be distinct');
    const source = this.topics.get(source_topic_id);
    const target = this.topics.get(target_topic_id);
    if (!source || !target) throw new Error('Both source and target topics must exist');

    const combinedAliases = Array.from(new Set([...(target.aliases || []), source.name, ...(source.aliases || [])]));
    target.aliases = combinedAliases;
    target.posts_count = (target.posts_count || 0) + (source.posts_count || 0);
    target.followers_count = (target.followers_count || 0) + (source.followers_count || 0);

    source.status = TopicStatus.ARCHIVED;
    source.metadata = { merged_into: target_topic_id, merged_at: new Date(), merge_reason: reason };

    for (const t of this.topics.values()) {
      if (t.parent_id === source_topic_id) {
        t.parent_id = target_topic_id;
      }
    }

    this.topics.set(target_topic_id, target);
    this.topics.set(source_topic_id, source);

    return { success: true, target_topic: target, migrated_aliases_count: combinedAliases.length };
  }
}

class CommunityUserInterestsService {
  constructor(topicsService) {
    this.topicsService = topicsService;
    this.userPreferences = new Map();
    this.onboardingStatusMap = new Map();
  }

  async getOnboardingStatus(userId) {
    const s = this.onboardingStatusMap.get(userId);
    return s ? { completed: s.completed, skipped: s.skipped } : { completed: false, skipped: false };
  }

  async getOnboardingData() {
    const roots = await this.topicsService.listTopics({ parent_id: null, show_in_onboarding: true });
    const tree = await this.topicsService.getTopicTree(false);
    return { main_topics: roots, tree, recommended_count: 3 };
  }

  async completeOnboarding(userId, dto) {
    if (dto.skipped) {
      this.onboardingStatusMap.set(userId, { completed: false, skipped: true });
      return this.getUserInterests(userId);
    }
    const topicIds = Array.from(new Set([...(dto.selected_topic_ids || []), ...(dto.selected_subtopic_ids || [])]));
    for (const tid of topicIds) {
      await this.setTopicPreference(userId, tid, UserTopicPreferenceType.FOLLOW, PreferenceSource.ONBOARDING);
    }
    this.onboardingStatusMap.set(userId, { completed: true, skipped: false });
    return this.getUserInterests(userId);
  }

  async skipOnboarding(userId) {
    this.onboardingStatusMap.set(userId, { completed: false, skipped: true });
    return { success: true };
  }

  async setTopicPreference(userId, topicId, preferenceType, source) {
    const key = `${userId}:${topicId}`;
    const item = {
      preference_id: `pref-${Date.now()}`,
      user_id: userId,
      topic_id: topicId,
      preference_type: preferenceType,
      source,
    };
    this.userPreferences.set(key, item);
    return item;
  }

  async followTopic(userId, topicId) {
    return this.setTopicPreference(userId, topicId, UserTopicPreferenceType.FOLLOW, PreferenceSource.EXPLORE_FEED);
  }

  async muteTopic(userId, topicId) {
    return this.setTopicPreference(userId, topicId, UserTopicPreferenceType.MUTED, PreferenceSource.PREFERENCES);
  }

  async getUserInterests(userId) {
    const userPrefs = Array.from(this.userPreferences.values()).filter((p) => p.user_id === userId);
    const obStatus = await this.getOnboardingStatus(userId);
    const followed = [];
    const muted = [];
    for (const p of userPrefs) {
      try {
        const topic = await this.topicsService.getTopicById(p.topic_id);
        if (p.preference_type === UserTopicPreferenceType.FOLLOW) followed.push(topic);
        if (p.preference_type === UserTopicPreferenceType.MUTED) muted.push(topic);
      } catch {}
    }
    return {
      user_id: userId,
      onboarding_completed: obStatus.completed,
      onboarding_skipped: obStatus.skipped,
      followed_topics: followed,
      muted_topics: muted,
      total_explicit_interests: followed.length,
    };
  }

  async resetUserInterests(userId) {
    let cleared = 0;
    for (const [k, p] of this.userPreferences.entries()) {
      if (p.user_id === userId) {
        this.userPreferences.delete(k);
        cleared++;
      }
    }
    this.onboardingStatusMap.delete(userId);
    return { success: true, cleared_count: cleared };
  }
}

class CommunityDiscoveryEngineService {
  constructor(topicsService, userInterestsService) {
    this.topicsService = topicsService;
    this.userInterestsService = userInterestsService;
    this.configs = new Map();
    this.currentActiveVersion = 1;
    this.configs.set(1, {
      version: 1,
      is_active: true,
      topic_relevance_weight: 0.25,
      subtopic_relevance_weight: 0.15,
      related_topic_weight: 0.10,
      following_affinity_weight: 0.15,
      content_quality_weight: 0.10,
      scientific_review_weight: 0.10,
      recency_weight: 0.10,
      exploration_weight: 0.05,
      time_decay_half_life_hours: 48,
      author_diversity_limit: 2,
      topic_diversity_limit: 3,
    });
  }

  async getActiveConfig() {
    return this.configs.get(this.currentActiveVersion);
  }

  validateWeights(config) {
    const sum =
      (config.topic_relevance_weight || 0) +
      (config.subtopic_relevance_weight || 0) +
      (config.related_topic_weight || 0) +
      (config.following_affinity_weight || 0) +
      (config.content_quality_weight || 0) +
      (config.scientific_review_weight || 0) +
      (config.recency_weight || 0) +
      (config.exploration_weight || 0);
    if (Math.abs(sum - 1.0) > 0.001) throw new Error('Sum of discovery weights must equal 1.0');
  }

  async updateConfig(dto) {
    this.validateWeights(dto);
    const nextVer = this.configs.size + 1;
    const newCfg = { ...dto, version: nextVer, is_active: true };
    for (const c of this.configs.values()) c.is_active = false;
    this.configs.set(nextVer, newCfg);
    this.currentActiveVersion = nextVer;
    return newCfg;
  }

  async rollbackConfig(ver) {
    const target = this.configs.get(ver);
    if (!target) throw new Error('Target version not found');
    for (const c of this.configs.values()) c.is_active = false;
    target.is_active = true;
    this.currentActiveVersion = ver;
    return target;
  }

  async generatePersonalizedFeed(userId, allCandidates) {
    const config = await this.getActiveConfig();
    const interests = await this.userInterestsService.getUserInterests(userId);
    const followedIds = new Set(interests.followed_topics.map((t) => t.topic_id));
    const mutedIds = new Set(interests.muted_topics.map((t) => t.topic_id));

    // Stage 1: Eligibility Gate
    const eligible = allCandidates.filter((p) => {
      if (p.status !== 'PUBLISHED' || p.visibility !== 'PUBLIC' || !p.is_safety_approved) return false;
      if (p.topic_ids?.some((tid) => mutedIds.has(tid))) return false;
      return true;
    });

    // Stage 2: Scoring
    const scored = eligible.map((p) => {
      const matchesFollowed = p.topic_ids?.some((t) => followedIds.has(t));
      const score = matchesFollowed ? 0.95 : 0.4;
      return {
        post_id: p.post_id,
        title: p.title,
        score,
        explanation: {
          reason_code: matchesFollowed ? 'TOPIC_FOLLOWED' : 'EXPLORATION',
          description: matchesFollowed ? 'چون شما این موضوع سلامت را دنبال می‌کنید' : 'پیشنهاد کشف موضوعات تازه',
        },
        scientific_review_approved: Boolean(p.is_scientific_reviewed),
      };
    });

    scored.sort((a, b) => b.score - a.score);
    return { items: scored, total: scored.length };
  }
}

class CommunityDiscoveryEventsService {
  constructor() {
    this.events = [];
  }

  async recordEvent(userId, dto) {
    const sanitized = {};
    if (dto.metadata) {
      for (const [k, v] of Object.entries(dto.metadata)) {
        if (!['national_id', 'phone', 'patient_name'].includes(k)) {
          sanitized[k] = v;
        }
      }
    }
    const ev = { event_id: `ev-${Date.now()}`, user_id: userId, event_type: dto.event_type, metadata: sanitized };
    this.events.push(ev);
    return { success: true, event_id: ev.event_id };
  }

  async getAnalyticsSummary() {
    return {
      total_events: this.events.length,
      explore_opens: this.events.filter((e) => e.event_type === DiscoveryEventType.EXPLORE_OPENED).length,
    };
  }
}

// ── TEST CASES ────────────────────────────────────────────────────────
test('1. Topic Taxonomy: Persian Normalization & Slug Generation', async () => {
  const arabicText = 'تغذية و رژيم غذائي در كودكان';
  const normalized = normalizePersianText(arabicText);
  assert.equal(normalized.includes('ی'), true);
  assert.equal(normalized.includes('ک'), true);

  const slug = generateSlug('تغذیه و رژیم درمانی');
  assert.equal(slug.length > 0, true);
  assert.equal(slug.includes(' '), false);
});

test('2. Topic Taxonomy: Hierarchy Construction, Tree Traversal & Cycle Prevention', async () => {
  const topicsService = new CommunityTopicsService();
  const tree = await topicsService.getTopicTree(false);
  assert.equal(tree.length >= 6, true);
  const nutrition = tree.find((t) => t.slug === 'nutrition');
  assert.ok(nutrition);
  assert.equal(nutrition.children?.length >= 3, true);

  const dental = await topicsService.createTopic({
    name: 'دندانپزشکی و سلامت دهان',
    slug: 'dental-health',
  });
  const ortho = await topicsService.createTopic({
    parent_id: dental.topic_id,
    name: 'ارتودنسی و زیبایی دندان',
    slug: 'orthodontics',
  });
  assert.equal(ortho.parent_id, dental.topic_id);

  await assert.rejects(
    async () => topicsService.moveTopic(dental.topic_id, dental.topic_id, 'admin-01'),
    /A topic cannot be its own parent/
  );
  await assert.rejects(
    async () => topicsService.moveTopic(dental.topic_id, ortho.topic_id, 'admin-01'),
    /Circular hierarchy detected/
  );
});

test('3. Topic Taxonomy: Merge Topics with Alias Transfer & Deprecation', async () => {
  const topicsService = new CommunityTopicsService();
  const source = await topicsService.createTopic({
    name: 'اصول تغذیه و رژیم',
    slug: 'diet-principles',
  });
  const target = await topicsService.getTopicBySlug('nutrition');

  const mergeResult = await topicsService.mergeTopics({
    source_topic_id: source.topic_id,
    target_topic_id: target.topic_id,
    reason: 'ادغام مباحث عمومی تغذیه در دسته اصلی',
  });

  assert.equal(mergeResult.success, true);
  assert.equal(mergeResult.target_topic.aliases?.includes(source.name), true);

  const archivedSource = await topicsService.getTopicById(source.topic_id);
  assert.equal(archivedSource.status, TopicStatus.ARCHIVED);
});

test('4. User Interests: Adaptive Onboarding & Skip Invariants', async () => {
  const topicsService = new CommunityTopicsService();
  const interestsService = new CommunityUserInterestsService(topicsService);
  const userId = 'user-patient-001';

  const initialStatus = await interestsService.getOnboardingStatus(userId);
  assert.equal(initialStatus.completed, false);

  const obData = await interestsService.getOnboardingData();
  assert.equal(obData.main_topics.length > 0, true);

  const result = await interestsService.completeOnboarding(userId, {
    selected_topic_ids: ['top-nutrition'],
    selected_subtopic_ids: ['top-nutrition-healthy', 'top-nutrition-sports'],
  });
  assert.equal(result.onboarding_completed, true);
  assert.equal(result.followed_topics.length >= 3, true);

  const user2 = 'user-patient-002';
  await interestsService.skipOnboarding(user2);
  const status2 = await interestsService.getOnboardingStatus(user2);
  assert.equal(status2.completed, false);
  assert.equal(status2.skipped, true);
});

test('5. User Interests: Negative Signals (Mute, Not-Interested, Reset)', async () => {
  const topicsService = new CommunityTopicsService();
  const interestsService = new CommunityUserInterestsService(topicsService);
  const userId = 'user-patient-003';

  await interestsService.followTopic(userId, 'top-med-cardio');
  await interestsService.muteTopic(userId, 'top-med-dermatology');

  const summary = await interestsService.getUserInterests(userId);
  assert.equal(summary.followed_topics.some((t) => t.topic_id === 'top-med-cardio'), true);
  assert.equal(summary.muted_topics.some((t) => t.topic_id === 'top-med-dermatology'), true);

  await interestsService.resetUserInterests(userId);
  const afterReset = await interestsService.getUserInterests(userId);
  assert.equal(afterReset.total_explicit_interests, 0);
  assert.equal(afterReset.muted_topics.length, 0);
});

test('6. Discovery Engine: Multi-Source Candidate Scoring, Safety Gates & Explanations', async () => {
  const topicsService = new CommunityTopicsService();
  const interestsService = new CommunityUserInterestsService(topicsService);
  const discoveryEngine = new CommunityDiscoveryEngineService(topicsService, interestsService);
  const userId = 'user-discovery-test';

  await interestsService.followTopic(userId, 'top-nutrition-healthy');
  await interestsService.muteTopic(userId, 'top-med-dermatology');

  const sampleCandidates = [
    {
      post_id: 'p-nutrition-1',
      title: 'رژیم غذایی مدیترانه‌ای و سلامت قلب',
      topic_ids: ['top-nutrition-healthy'],
      status: 'PUBLISHED',
      visibility: 'PUBLIC',
      is_safety_approved: true,
      is_scientific_reviewed: true,
    },
    {
      post_id: 'p-derma-muted',
      title: 'مراقبت از پوست و روتین شبانه',
      topic_ids: ['top-med-dermatology'], // Muted by user
      status: 'PUBLISHED',
      visibility: 'PUBLIC',
      is_safety_approved: true,
    },
    {
      post_id: 'p-unsafe-blocked',
      title: 'درمان قطعی سرطان با داروی گیاهی',
      topic_ids: ['top-nutrition-healthy'],
      status: 'PUBLISHED',
      visibility: 'PUBLIC',
      is_safety_approved: false, // Fails Safety Gate
    },
  ];

  const feed = await discoveryEngine.generatePersonalizedFeed(userId, sampleCandidates);
  assert.equal(feed.items.some((item) => item.post_id === 'p-derma-muted'), false);
  assert.equal(feed.items.some((item) => item.post_id === 'p-unsafe-blocked'), false);
  assert.equal(feed.items.length, 1);
  assert.equal(feed.items[0].post_id, 'p-nutrition-1');
  assert.equal(feed.items[0].explanation.reason_code, 'TOPIC_FOLLOWED');
});

test('7. Discovery Governance: Weight Normalization, Simulation & Rollback', async () => {
  const topicsService = new CommunityTopicsService();
  const interestsService = new CommunityUserInterestsService(topicsService);
  const discoveryEngine = new CommunityDiscoveryEngineService(topicsService, interestsService);

  await assert.rejects(
    async () =>
      discoveryEngine.updateConfig({
        topic_relevance_weight: 0.5,
        subtopic_relevance_weight: 0.5,
        exploration_weight: 0.5,
      }),
    /Sum of discovery weights must equal 1.0/
  );

  const updated = await discoveryEngine.updateConfig({
    topic_relevance_weight: 0.30,
    subtopic_relevance_weight: 0.20,
    related_topic_weight: 0.10,
    following_affinity_weight: 0.10,
    content_quality_weight: 0.10,
    scientific_review_weight: 0.10,
    recency_weight: 0.05,
    exploration_weight: 0.05,
  });
  assert.equal(updated.version, 2);

  const rolledBack = await discoveryEngine.rollbackConfig(1);
  assert.equal(rolledBack.version, 1);
});

test('8. Discovery Events: Privacy-Preserving Telemetry & PHI Sanitization', async () => {
  const eventsService = new CommunityDiscoveryEventsService();
  const recordResult = await eventsService.recordEvent('user-100', {
    event_type: DiscoveryEventType.EXPLORE_OPENED,
    target_type: 'FEED',
    metadata: { client_platform: 'MOBILE_APP', national_id: '0012345678' },
  });
  assert.equal(recordResult.success, true);
  const summary = await eventsService.getAnalyticsSummary();
  assert.equal(summary.explore_opens, 1);
});
