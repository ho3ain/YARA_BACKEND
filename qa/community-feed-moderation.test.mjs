import test from 'node:test';
import assert from 'node:assert/strict';

// Test Mock Implementations for Feed, Interactions, and Moderation
class MockFeedEngine {
  filterKnowledgeHub(articles, options = {}) {
    let result = articles.filter((a) => a.status === 'PUBLISHED' && a.post_type === 'ARTICLE');

    if (options.specialty) {
      result = result.filter((a) => a.specialty === options.specialty);
    }
    if (options.topic) {
      result = result.filter((a) => a.topics?.includes(options.topic));
    }

    // Compute deterministic ranking score
    return result
      .map((a) => {
        const reviewBonus = a.scientific_review?.status === 'COMPLETED' ? 25 : 0;
        const daysOld = (Date.now() - new Date(a.published_at).getTime()) / (1000 * 3600 * 24);
        const recencyBonus = Math.max(0, 30 - daysOld);
        const viewsScore = Math.log(Math.max(1, (a.views_count || 0) + 1)) * 5;
        const likesScore = (a.likes_count || 0) * 2;
        const rankingScore = reviewBonus + recencyBonus + viewsScore + likesScore;
        return { ...a, rankingScore };
      })
      .sort((a, b) => b.rankingScore - a.rankingScore);
  }

  filterCommunityFeed(posts, userFollows = [], tab = 'for_you') {
    let result = posts.filter((p) => p.status === 'PUBLISHED');

    if (tab === 'following') {
      result = result.filter((p) => userFollows.includes(p.author_user_id));
    }

    return result.sort((a, b) => new Date(b.published_at).getTime() - new Date(a.published_at).getTime());
  }
}

class MockInteractionManager {
  constructor() {
    this.posts = new Map();
  }

  setPost(post) {
    this.posts.set(post.post_id, {
      ...post,
      likes_count: post.likes_count || 0,
      reaction_clap_count: post.reaction_clap_count || 0,
      reaction_insight_count: post.reaction_insight_count || 0,
      reaction_heart_count: post.reaction_heart_count || 0,
      bookmarks_count: post.bookmarks_count || 0,
      shares_count: post.shares_count || 0,
    });
  }

  likePost(postId) {
    const post = this.posts.get(postId);
    if (!post) throw new Error('Post not found');
    post.likes_count += 1;
    return post.likes_count;
  }

  unlikePost(postId) {
    const post = this.posts.get(postId);
    if (!post) throw new Error('Post not found');
    post.likes_count = Math.max(0, post.likes_count - 1);
    return post.likes_count;
  }

  reactPost(postId, reaction) {
    const post = this.posts.get(postId);
    if (!post) throw new Error('Post not found');
    if (reaction === 'CLAP') post.reaction_clap_count += 1;
    if (reaction === 'INSIGHT') post.reaction_insight_count += 1;
    if (reaction === 'HEART') post.reaction_heart_count += 1;
    return post;
  }

  votePoll(postId, optionId) {
    const post = this.posts.get(postId);
    if (!post || !post.poll_data) throw new Error('Poll not found');
    const opt = post.poll_data.options.find((o) => o.id === optionId);
    if (!opt) throw new Error('Option not found');
    opt.votes_count += 1;
    post.poll_data.total_votes = (post.poll_data.total_votes || 0) + 1;
    return post.poll_data;
  }
}

class MockModerationManager {
  constructor() {
    this.reports = [];
    this.actions = [];
    this.auditLogs = [];
  }

  submitReport(reporterId, targetType, targetId, category, description) {
    const report = {
      id: `rep-${this.reports.length + 1}`,
      reporterId,
      targetType,
      targetId,
      category,
      description,
      status: 'OPEN',
      createdAt: new Date().toISOString(),
    };
    this.reports.push(report);
    return report;
  }

  executeModerationAction(actorId, reportId, targetType, targetId, actionType, reason, durationDays = null) {
    const action = {
      actionId: `act-${this.actions.length + 1}`,
      actorId,
      reportId,
      targetType,
      targetId,
      actionType,
      reason,
      expiresAt: durationDays ? new Date(Date.now() + durationDays * 24 * 3600 * 1000).toISOString() : null,
      createdAt: new Date().toISOString(),
    };
    this.actions.push(action);

    // Update report status if provided
    if (reportId) {
      const rep = this.reports.find((r) => r.id === reportId);
      if (rep) {
        rep.status = 'RESOLVED';
        rep.resolutionAction = actionType;
      }
    }

    this.auditLogs.push({
      logId: `audit-${this.auditLogs.length + 1}`,
      actorId,
      targetType,
      targetId,
      actionType,
      reason,
      timestamp: new Date().toISOString(),
    });

    return action;
  }
}

test('Dual Feed Engine: Knowledge Hub applies deterministic ranking (review bonus, recency, views)', () => {
  const engine = new MockFeedEngine();
  const articles = [
    {
      post_id: 'art-unreviewed-old',
      title: 'مقاله قدیمی بدون بازبینی',
      post_type: 'ARTICLE',
      status: 'PUBLISHED',
      specialty: 'قلب و عروق',
      published_at: new Date(Date.now() - 40 * 24 * 3600 * 1000).toISOString(),
      views_count: 100,
      likes_count: 5,
      scientific_review: null,
    },
    {
      post_id: 'art-reviewed-fresh',
      title: 'مقاله تازه دارای نشان بازبینی علمی',
      post_type: 'ARTICLE',
      status: 'PUBLISHED',
      specialty: 'قلب و عروق',
      published_at: new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString(),
      views_count: 500,
      likes_count: 45,
      scientific_review: { status: 'COMPLETED', reviewer_name: 'دکتر مریم صادقی' },
    },
  ];

  const ranked = engine.filterKnowledgeHub(articles, { specialty: 'قلب و عروق' });

  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].post_id, 'art-reviewed-fresh'); // Highest score due to scientific review bonus (+25) and recency
  assert.ok(ranked[0].rankingScore > ranked[1].rankingScore);
});

test('Dual Feed Engine: Community Feed correctly filters by Following tab', () => {
  const engine = new MockFeedEngine();
  const posts = [
    { post_id: 'p1', author_user_id: 'doc-1', status: 'PUBLISHED', post_type: 'POST', published_at: new Date().toISOString() },
    { post_id: 'p2', author_user_id: 'doc-2', status: 'PUBLISHED', post_type: 'POLL', published_at: new Date().toISOString() },
    { post_id: 'p3', author_user_id: 'doc-3', status: 'PUBLISHED', post_type: 'IMAGE', published_at: new Date().toISOString() },
  ];

  const userFollows = ['doc-1', 'doc-3'];

  const forYouFeed = engine.filterCommunityFeed(posts, userFollows, 'for_you');
  assert.equal(forYouFeed.length, 3);

  const followingFeed = engine.filterCommunityFeed(posts, userFollows, 'following');
  assert.equal(followingFeed.length, 2);
  assert.deepEqual(followingFeed.map((p) => p.author_user_id), ['doc-1', 'doc-3']);
});

test('Content Interactions: Like, Reactions (Clap, Insight, Heart), and Poll voting operate accurately', () => {
  const manager = new MockInteractionManager();
  manager.setPost({
    post_id: 'post-test-1',
    likes_count: 10,
    poll_data: {
      question: 'میزان رضایت؟',
      total_votes: 10,
      options: [
        { id: 'opt-1', text: 'بسیار عالی', votes_count: 6 },
        { id: 'opt-2', text: 'متوسط', votes_count: 4 },
      ],
    },
  });

  // Like & Unlike
  assert.equal(manager.likePost('post-test-1'), 11);
  assert.equal(manager.unlikePost('post-test-1'), 10);

  // Reactions
  manager.reactPost('post-test-1', 'CLAP');
  manager.reactPost('post-test-1', 'INSIGHT');
  manager.reactPost('post-test-1', 'HEART');

  const post = manager.posts.get('post-test-1');
  assert.equal(post.reaction_clap_count, 1);
  assert.equal(post.reaction_insight_count, 1);
  assert.equal(post.reaction_heart_count, 1);

  // Poll Vote
  const poll = manager.votePoll('post-test-1', 'opt-1');
  assert.equal(poll.total_votes, 11);
  assert.equal(poll.options[0].votes_count, 7);
});

test('Moderation Engine: Full workflow with reports, actions, and audit trail', () => {
  const modManager = new MockModerationManager();

  // 1. Submit report for Health Misinformation
  const report = modManager.submitReport(
    'user-patient-1',
    'POST',
    'post-unsafe-101',
    'HEALTH_MISINFORMATION',
    'ادعای درمان قطعی دیابت در ۳ روز بدون دارو',
  );

  assert.equal(report.status, 'OPEN');
  assert.equal(report.category, 'HEALTH_MISINFORMATION');

  // 2. Admin executes HIDE_CONTENT action with audit logging
  const action = modManager.executeModerationAction(
    'admin-user-1',
    report.id,
    'POST',
    'post-unsafe-101',
    'HIDE_CONTENT',
    'نقض صریح استانداردهای بالینی سلامت و ادعای درمان غیرواقعی',
  );

  assert.equal(action.actionType, 'HIDE_CONTENT');
  assert.equal(report.status, 'RESOLVED');
  assert.equal(report.resolutionAction, 'HIDE_CONTENT');

  // Verify Audit Log
  assert.equal(modManager.auditLogs.length, 1);
  assert.equal(modManager.auditLogs[0].actionType, 'HIDE_CONTENT');
  assert.equal(modManager.auditLogs[0].actorId, 'admin-user-1');
});
