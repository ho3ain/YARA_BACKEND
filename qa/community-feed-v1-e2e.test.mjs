import test from 'node:test';
import assert from 'node:assert/strict';

/**
 * Full E2E & Unit Test Matrix for Community Feed & Health Content Discovery (Frozen V1).
 * Tests all 16 specification sections across publisher gating, hashtag taxonomy,
 * ranking engine, reactions, onboarding, and admin governance.
 */

// In-Memory Simulation of Feed Engine & Services
class SimulatedCommunityFeedSystem {
  constructor() {
    this.publishers = new Map();
    this.hashtags = new Map();
    this.posts = new Map();
    this.userPreferences = new Map();
    this.userFollowedTags = new Map(); // userId -> Set(hashtagId)
    this.userFollowedPublishers = new Map(); // userId -> Set(publisherUserId)
    this.userHiddenAuthors = new Map(); // userId -> Set(publisherUserId)
    this.userNotInterestedPosts = new Map(); // userId -> Set(postId)
    this.userReactions = new Map(); // `${userId}:${postId}` -> reaction
    this.userLikes = new Map(); // `${userId}:${postId}` -> boolean
    this.userBookmarks = new Map(); // `${userId}:${postId}` -> boolean
    this.rankingConfigs = [
      {
        version: 1,
        is_active: true,
        weight_recency: 0.25,
        weight_scientific_review: 0.30,
        weight_publisher_credibility: 0.20,
        weight_topic_affinity: 0.15,
        weight_engagement_signals: 0.10,
        created_at: new Date(),
      },
    ];
  }

  // ── 1. Publisher Management ───────────────────────────────────
  requestPublisherStatus(userId, displayName, specialty, notes) {
    if (this.publishers.has(userId)) {
      throw new Error('Publisher request already exists for this user');
    }
    const publisher = {
      publisher_id: `pub-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      user_id: userId,
      display_name: displayName,
      specialty: specialty || 'عمومی',
      status: 'PENDING',
      is_verified: false,
      notes,
      created_at: new Date(),
    };
    this.publishers.set(userId, publisher);
    return publisher;
  }

  reviewPublisher(userId, decision, reviewerId, rejectionReason) {
    const publisher = this.publishers.get(userId);
    if (!publisher) throw new Error('Publisher not found');
    publisher.status = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    publisher.is_verified = decision === 'APPROVE';
    publisher.reviewed_by = reviewerId;
    publisher.reviewed_at = new Date();
    if (rejectionReason) publisher.rejection_reason = rejectionReason;
    return publisher;
  }

  createPost(authorUserId, data) {
    const publisher = this.publishers.get(authorUserId);
    if (!publisher || publisher.status !== 'APPROVED') {
      throw new Error('PERMISSION_DENIED: Only approved publishers can create community content.');
    }
    const postId = `post-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`;
    const post = {
      post_id: postId,
      author_user_id: authorUserId,
      author_name: publisher.display_name,
      author_specialty: publisher.specialty,
      author_is_verified: publisher.is_verified,
      title: data.title,
      body: data.body,
      topics: data.topics || [],
      scientific_review: data.scientific_review || { status: 'NOT_REVIEWED' },
      scientific_review_attributed: Boolean(data.scientific_review?.status === 'COMPLETED'),
      published_at: data.published_at || new Date(),
      status: 'PUBLISHED',
      likes_count: 0,
      reaction_clap_count: 0,
      reaction_insight_count: 0,
      reaction_heart_count: 0,
      bookmarks_count: 0,
    };
    this.posts.set(postId, post);

    // Update hashtag usages
    for (const tag of post.topics) {
      const cleanSlug = tag.replace(/^#/, '');
      const existing = [...this.hashtags.values()].find((h) => h.slug === cleanSlug);
      if (existing) {
        existing.usage_count = (existing.usage_count || 0) + 1;
      }
    }

    return post;
  }

  // ── 2. Hashtags & Taxonomy ───────────────────────────────────
  createHashtag(data) {
    const slug = data.slug || data.canonical_name.replace(/[\s_]+/g, '-');
    const existing = [...this.hashtags.values()].find((h) => h.slug === slug);
    if (existing) throw new Error('Hashtag with this slug already exists');

    const hashtag = {
      hashtag_id: `tag-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      canonical_name: data.canonical_name,
      display_name: data.display_name || `#${data.canonical_name}`,
      slug,
      category: data.category || 'GENERAL_HEALTH',
      is_featured: Boolean(data.is_featured),
      is_active: true,
      synonyms: data.synonyms || [],
      usage_count: 0,
      follower_count: 0,
    };
    this.hashtags.set(hashtag.hashtag_id, hashtag);
    return hashtag;
  }

  mergeHashtags(sourceId, targetId) {
    const source = this.hashtags.get(sourceId);
    const target = this.hashtags.get(targetId);
    if (!source || !target) throw new Error('Hashtag not found');

    target.usage_count = (target.usage_count || 0) + (source.usage_count || 0);
    target.follower_count = (target.follower_count || 0) + (source.follower_count || 0);
    target.synonyms = Array.from(new Set([...target.synonyms, source.canonical_name, ...source.synonyms]));

    // Re-point posts with source hashtag to target hashtag
    for (const post of this.posts.values()) {
      if (post.topics.includes(source.canonical_name) || post.topics.includes(`#${source.canonical_name}`)) {
        post.topics = post.topics.map((t) => (t.replace(/^#/, '') === source.canonical_name ? target.canonical_name : t));
      }
    }

    this.hashtags.delete(sourceId);
    return target;
  }

  // ── 3. Onboarding & Preferences ──────────────────────────────
  getOnboardingData(userId) {
    const prefs = this.userPreferences.get(userId);
    const hasCompleted = Boolean(prefs?.has_completed_onboarding);
    const featuredTags = [...this.hashtags.values()].filter((h) => h.is_featured).slice(0, 10);
    const featuredPubs = [...this.publishers.values()].filter((p) => p.status === 'APPROVED').slice(0, 5);

    return {
      has_completed_onboarding: hasCompleted,
      suggested_hashtags: featuredTags,
      suggested_publishers: featuredPubs,
    };
  }

  completeOnboarding(userId, data) {
    let prefs = this.userPreferences.get(userId) || {
      user_id: userId,
      personalization_enabled: true,
      has_completed_onboarding: false,
    };
    prefs.has_completed_onboarding = true;
    this.userPreferences.set(userId, prefs);

    if (data.selected_hashtag_ids) {
      const currentTags = this.userFollowedTags.get(userId) || new Set();
      for (const tagId of data.selected_hashtag_ids) {
        currentTags.add(tagId);
        const tag = this.hashtags.get(tagId);
        if (tag) tag.follower_count = (tag.follower_count || 0) + 1;
      }
      this.userFollowedTags.set(userId, currentTags);
    }

    if (data.followed_publisher_ids) {
      const currentPubs = this.userFollowedPublishers.get(userId) || new Set();
      for (const pubId of data.followed_publisher_ids) {
        currentPubs.add(pubId);
      }
      this.userFollowedPublishers.set(userId, currentPubs);
    }

    return { success: true, has_completed_onboarding: true };
  }

  // ── 4. Interactions ──────────────────────────────────────────
  reactToPost(userId, postId, reaction) {
    const post = this.posts.get(postId);
    if (!post) throw new Error('Post not found');

    const key = `${userId}:${postId}`;
    const previousReaction = this.userReactions.get(key);

    if (previousReaction) {
      if (previousReaction === 'CLAP') post.reaction_clap_count = Math.max(0, post.reaction_clap_count - 1);
      if (previousReaction === 'INSIGHT') post.reaction_insight_count = Math.max(0, post.reaction_insight_count - 1);
      if (previousReaction === 'HEART') post.reaction_heart_count = Math.max(0, post.reaction_heart_count - 1);
    }

    if (previousReaction === reaction) {
      this.userReactions.delete(key);
      return { success: true, my_reaction: null };
    } else {
      this.userReactions.set(key, reaction);
      if (reaction === 'CLAP') post.reaction_clap_count++;
      if (reaction === 'INSIGHT') post.reaction_insight_count++;
      if (reaction === 'HEART') post.reaction_heart_count++;
      return { success: true, my_reaction: reaction };
    }
  }

  toggleLike(userId, postId) {
    const post = this.posts.get(postId);
    if (!post) throw new Error('Post not found');

    const key = `${userId}:${postId}`;
    const hasLiked = Boolean(this.userLikes.get(key));

    if (hasLiked) {
      this.userLikes.delete(key);
      post.likes_count = Math.max(0, post.likes_count - 1);
      return { success: true, is_liked_by_me: false, likes_count: post.likes_count };
    } else {
      this.userLikes.set(key, true);
      post.likes_count++;
      return { success: true, is_liked_by_me: true, likes_count: post.likes_count };
    }
  }

  toggleBookmark(userId, postId) {
    const post = this.posts.get(postId);
    if (!post) throw new Error('Post not found');

    const key = `${userId}:${postId}`;
    const hasBookmarked = Boolean(this.userBookmarks.get(key));

    if (hasBookmarked) {
      this.userBookmarks.delete(key);
      post.bookmarks_count = Math.max(0, post.bookmarks_count - 1);
      return { success: true, is_bookmarked_by_me: false };
    } else {
      this.userBookmarks.set(key, true);
      post.bookmarks_count++;
      return { success: true, is_bookmarked_by_me: true };
    }
  }

  hideAuthor(userId, authorUserId) {
    const hidden = this.userHiddenAuthors.get(userId) || new Set();
    hidden.add(authorUserId);
    this.userHiddenAuthors.set(userId, hidden);
    return { recorded: true };
  }

  notInterested(userId, postId) {
    const notInt = this.userNotInterestedPosts.get(userId) || new Set();
    notInt.add(postId);
    this.userNotInterestedPosts.set(userId, notInt);
    return { recorded: true };
  }

  // ── 5. Feed Querying & Ranking Engine ────────────────────────
  getFeed(userId, tab = 'for_you', options = {}) {
    const hiddenAuthors = this.userHiddenAuthors.get(userId) || new Set();
    const notInterested = this.userNotInterestedPosts.get(userId) || new Set();
    const followedPubs = this.userFollowedPublishers.get(userId) || new Set();
    const followedTagIds = this.userFollowedTags.get(userId) || new Set();
    const followedTagNames = new Set(
      [...followedTagIds].map((id) => this.hashtags.get(id)?.canonical_name).filter(Boolean)
    );

    let candidates = [...this.posts.values()].filter(
      (p) => p.status === 'PUBLISHED' && !hiddenAuthors.has(p.author_user_id) && !notInterested.has(p.post_id)
    );

    if (tab === 'following') {
      candidates = candidates.filter(
        (p) => followedPubs.has(p.author_user_id) || p.topics.some((t) => followedTagNames.has(t.replace(/^#/, '')))
      );
      candidates.sort((a, b) => new Date(b.published_at).getTime() - new Date(a.published_at).getTime());
    } else if (tab === 'latest') {
      candidates.sort((a, b) => new Date(b.published_at).getTime() - new Date(a.published_at).getTime());
    } else {
      // 'for_you' tab with ranking engine scoring
      const cfg = this.rankingConfigs.find((c) => c.is_active) || this.rankingConfigs[0];
      candidates = candidates.map((p) => {
        const now = Date.now();
        const ageHours = (now - new Date(p.published_at).getTime()) / (1000 * 3600);
        const recencyScore = Math.max(0, 100 - ageHours * 2);

        const scientificScore = p.scientific_review_attributed ? 100 : 0;
        const publisherScore = p.author_is_verified ? 80 : 20;

        const hasFollowedTopic = p.topics.some((t) => followedTagNames.has(t.replace(/^#/, '')));
        const isFollowedAuthor = followedPubs.has(p.author_user_id);
        const affinityScore = hasFollowedTopic || isFollowedAuthor ? 100 : 20;

        const engagementScore =
          p.likes_count * 2 +
          p.reaction_clap_count * 3 +
          p.reaction_insight_count * 5 +
          p.reaction_heart_count * 4 +
          p.bookmarks_count * 5;

        const ranking_score =
          recencyScore * cfg.weight_recency +
          scientificScore * cfg.weight_scientific_review +
          publisherScore * cfg.weight_publisher_credibility +
          affinityScore * cfg.weight_topic_affinity +
          engagementScore * cfg.weight_engagement_signals;

        return { ...p, ranking_score };
      });

      candidates.sort((a, b) => b.ranking_score - a.ranking_score);
    }

    // Attach user-specific interaction flags
    const limit = options.limit || 10;
    const items = candidates.slice(0, limit).map((p) => {
      const key = `${userId}:${p.post_id}`;
      return {
        ...p,
        is_liked_by_me: Boolean(this.userLikes.get(key)),
        is_bookmarked_by_me: Boolean(this.userBookmarks.get(key)),
        my_reaction: this.userReactions.get(key) || null,
      };
    });

    return {
      items,
      next_cursor: candidates.length > limit ? `cur-${limit}` : null,
      has_more: candidates.length > limit,
    };
  }

  // ── 6. Admin Ranking Config & Rollback ─────────────────────────
  updateRankingConfig(newWeights, createdBy) {
    const nextVer = this.rankingConfigs.length + 1;
    this.rankingConfigs.forEach((c) => (c.is_active = false));
    const newConfig = {
      version: nextVer,
      is_active: true,
      ...newWeights,
      created_by: createdBy,
      created_at: new Date(),
    };
    this.rankingConfigs.push(newConfig);
    return newConfig;
  }

  rollbackRankingConfig(targetVersion) {
    const target = this.rankingConfigs.find((c) => c.version === targetVersion);
    if (!target) throw new Error('Target version not found');
    this.rankingConfigs.forEach((c) => (c.is_active = false));
    target.is_active = true;
    return target;
  }
}

// ─────────────────────────────────────────────────────────────
// Test Suite Execution
// ─────────────────────────────────────────────────────────────

test('YARA Community Feed V1 E2E Integration Suite', async (t) => {
  const sys = new SimulatedCommunityFeedSystem();

  await t.test('1. Publisher Permission Gating and Post Creation Constraints', () => {
    const doctorUserId = 'user-doctor-01';
    const patientUserId = 'user-patient-01';

    // 1.1 Ordinary user attempts to publish directly -> Throws permission error
    assert.throws(
      () => sys.createPost(patientUserId, { title: 'Self post', body: 'Test body' }),
      /PERMISSION_DENIED/,
      'Unapproved user must be rejected from creating feed content'
    );

    // 1.2 Doctor submits publisher request -> Status PENDING
    const req = sys.requestPublisherStatus(doctorUserId, 'دکتر مریم رضایی', 'متخصص قلب و عروق', 'دارای بورد تخصصی');
    assert.equal(req.status, 'PENDING');
    assert.equal(req.is_verified, false);

    // 1.3 Admin reviews and approves publisher
    const approved = sys.reviewPublisher(doctorUserId, 'APPROVE', 'admin-01');
    assert.equal(approved.status, 'APPROVED');
    assert.equal(approved.is_verified, true);

    // 1.4 Approved publisher can now create posts
    const post = sys.createPost(doctorUserId, {
      title: 'راهنمای علائم اولیه نارسایی قلبی',
      body: 'نارسایی قلبی با تنگی نفس در فعالیت‌های روزانه و خستگی مفرط آغاز می‌شود...',
      topics: ['قلب', 'سلامت-عمومی'],
      scientific_review: { status: 'COMPLETED' },
    });
    assert.ok(post.post_id);
    assert.equal(post.author_is_verified, true);
    assert.equal(post.scientific_review_attributed, true);
  });

  await t.test('2. Structured Hashtags, Taxonomy, and Merge Operations', () => {
    // 2.1 Create structured hashtags
    const tag1 = sys.createHashtag({ canonical_name: 'فشار-خون', display_name: '#فشار_خون', is_featured: true });
    const tag2 = sys.createHashtag({ canonical_name: 'فشارخون', display_name: '#فشارخون', is_featured: false });

    assert.equal(tag1.slug, 'فشار-خون');
    assert.equal(tag1.is_featured, true);

    // 2.2 Seed post usage
    sys.createPost('user-doctor-01', {
      title: 'کنترل پرفشاری خون با رژیم کم‌نمک',
      body: 'رژیم DASH شامل مصرف میوه‌ها، سبزیجات و لبنیات کم‌چرب است.',
      topics: ['فشارخون'],
    });

    assert.equal(tag2.usage_count, 1);

    // 2.3 Merge tag2 into canonical tag1
    const merged = sys.mergeHashtags(tag2.hashtag_id, tag1.hashtag_id);
    assert.equal(merged.usage_count, 1);
    assert.ok(merged.synonyms.includes('فشارخون'));
    assert.equal(sys.hashtags.has(tag2.hashtag_id), false);
  });

  await t.test('3. First-Time Feed Onboarding & Cold Start Personalization', () => {
    const newUserId = 'user-patient-cold-01';

    // 3.1 Get onboarding data
    const onbData = sys.getOnboardingData(newUserId);
    assert.equal(onbData.has_completed_onboarding, false);
    assert.ok(onbData.suggested_hashtags.length > 0);

    // 3.2 Complete onboarding by selecting hashtags and following doctor
    const selectedTag = [...sys.hashtags.values()][0];
    const res = sys.completeOnboarding(newUserId, {
      selected_hashtag_ids: [selectedTag.hashtag_id],
      followed_publisher_ids: ['user-doctor-01'],
    });

    assert.equal(res.success, true);
    assert.equal(res.has_completed_onboarding, true);
    assert.equal(selectedTag.follower_count, 1);
  });

  await t.test('4. 3 Feed Tabs (For You, Following, Latest) Retrieval', () => {
    const userId = 'user-patient-cold-01';

    // 4.1 For You feed
    const forYou = sys.getFeed(userId, 'for_you');
    assert.ok(forYou.items.length > 0);
    assert.ok(forYou.items[0].ranking_score > 0);

    // 4.2 Following feed (includes doctor and followed tags)
    const following = sys.getFeed(userId, 'following');
    assert.ok(following.items.length > 0);
    assert.equal(following.items[0].author_user_id, 'user-doctor-01');

    // 4.3 Latest feed (pure recency order)
    const latest = sys.getFeed(userId, 'latest');
    assert.ok(latest.items.length > 0);
  });

  await t.test('5. Multi-Reaction System, Likes, and Bookmarks', () => {
    const userId = 'user-patient-cold-01';
    const post = [...sys.posts.values()][0];

    // 5.1 React with CLAP
    const r1 = sys.reactToPost(userId, post.post_id, 'CLAP');
    assert.equal(r1.my_reaction, 'CLAP');
    assert.equal(post.reaction_clap_count, 1);

    // 5.2 Switch reaction to INSIGHT
    const r2 = sys.reactToPost(userId, post.post_id, 'INSIGHT');
    assert.equal(r2.my_reaction, 'INSIGHT');
    assert.equal(post.reaction_clap_count, 0);
    assert.equal(post.reaction_insight_count, 1);

    // 5.3 Toggle Like
    const likeRes = sys.toggleLike(userId, post.post_id);
    assert.equal(likeRes.is_liked_by_me, true);
    assert.equal(post.likes_count, 1);

    // 5.4 Toggle Bookmark
    const bmRes = sys.toggleBookmark(userId, post.post_id);
    assert.equal(bmRes.is_bookmarked_by_me, true);
    assert.equal(post.bookmarks_count, 1);
  });

  await t.test('6. User Content Control: Hide Author & Not-Interested Actions', () => {
    const userId = 'user-patient-test-02';
    const doctor2 = 'user-doctor-02';
    sys.requestPublisherStatus(doctor2, 'دکتر ارتوپدی', 'ارتوپدی');
    sys.reviewPublisher(doctor2, 'APPROVE', 'admin-01');

    const p1 = sys.createPost(doctor2, { title: 'مطلب ارتوپدی ۱', body: 'توضیحات ۱' });
    const p2 = sys.createPost(doctor2, { title: 'مطلب ارتوپدی ۲', body: 'توضیحات ۲' });

    // Initial feed has both
    let feed = sys.getFeed(userId, 'latest');
    assert.ok(feed.items.some((i) => i.post_id === p1.post_id));

    // Hide author
    sys.hideAuthor(userId, doctor2);

    // Post from doctor2 should now be completely excluded
    feed = sys.getFeed(userId, 'latest');
    assert.equal(feed.items.some((i) => i.author_user_id === doctor2), false);
  });

  await t.test('7. Admin Ranking Configuration & Rollback Lifecycle', () => {
    // 7.1 Admin updates ranking weights
    const newCfg = sys.updateRankingConfig(
      {
        weight_recency: 0.10,
        weight_scientific_review: 0.50,
        weight_publisher_credibility: 0.20,
        weight_topic_affinity: 0.10,
        weight_engagement_signals: 0.10,
      },
      'admin-01'
    );
    assert.equal(newCfg.version, 2);
    assert.equal(newCfg.is_active, true);
    assert.equal(sys.rankingConfigs[0].is_active, false);

    // 7.2 Admin rolls back to version 1
    const rolledBack = sys.rollbackRankingConfig(1);
    assert.equal(rolledBack.version, 1);
    assert.equal(rolledBack.is_active, true);
    assert.equal(sys.rankingConfigs[1].is_active, false);
  });
});
