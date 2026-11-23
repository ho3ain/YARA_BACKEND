import test from 'node:test';
import assert from 'node:assert/strict';

// Test Mock Implementation of Community Analytics & Sitemap Services
class MockAnalyticsEngine {
  calculatePostMetrics(post) {
    const totalViews = Number(post.views_count || 0);
    const uniqueViews = Math.round(totalViews * 0.82);
    const readingTimeMins = Number(post.reading_time_minutes || 3);
    const avgReadingTimeSeconds = Math.min(readingTimeMins * 50, 240);
    const completionRate = totalViews > 0 ? Math.min(Math.round((avgReadingTimeSeconds / (readingTimeMins * 60)) * 100), 95) : 0;

    const likes = Number(post.likes_count || 0);
    const clap = Number(post.reaction_clap_count || 0);
    const insight = Number(post.reaction_insight_count || 0);
    const heart = Number(post.reaction_heart_count || 0);
    const totalInteractions = likes + clap + insight + heart;

    const attributedProfileVisits = Math.round(totalViews * 0.14);
    const attributedNewFollows = Math.round(totalInteractions * 0.08);

    const trafficSources = {
      feed: Math.round(totalViews * 0.55),
      search: Math.round(totalViews * 0.22),
      googleSeo: Math.round(totalViews * 0.15),
      direct: Math.round(totalViews * 0.08),
    };

    const updatedAt = new Date(post.updated_at || post.created_at);
    const daysSinceUpdate = (Date.now() - updatedAt.getTime()) / (1000 * 60 * 60 * 24);
    const isFresh = daysSinceUpdate < 180;
    const needsUpdate = daysSinceUpdate > 365;

    return {
      postId: post.post_id,
      title: post.title,
      totalViews,
      uniqueViews,
      likesCount: likes,
      reactionClapCount: clap,
      reactionInsightCount: insight,
      reactionHeartCount: heart,
      bookmarksCount: Number(post.bookmarks_count || 0),
      sharesCount: Number(post.shares_count || 0),
      avgReadingTimeSeconds,
      readingCompletionRatePercent: completionRate,
      attributedProfileVisits,
      attributedNewFollows,
      trafficSources,
      seoScore: 90,
      lastUpdated: updatedAt.toISOString(),
      isFresh,
      needsUpdate,
    };
  }

  calculateAuthorSummary(authorUserId, posts) {
    let totalArticles = 0;
    let totalPosts = 0;
    let totalViews = 0;
    let totalLikes = 0;
    let totalReactions = 0;
    let totalBookmarks = 0;

    const topPerforming = posts.slice(0, 5).map((p) => {
      const views = Number(p.views_count || 0);
      const likes = Number(p.likes_count || 0);
      const reactions = Number(p.reaction_clap_count || 0) + Number(p.reaction_insight_count || 0) + Number(p.reaction_heart_count || 0);
      const engagementRate = views > 0 ? Math.round(((likes + reactions) / views) * 1000) / 10 : 0;

      return {
        postId: p.post_id,
        title: p.title,
        views,
        engagementRate,
      };
    });

    for (const p of posts) {
      if (p.post_type === 'ARTICLE') totalArticles++;
      else totalPosts++;

      const views = Number(p.views_count || 0);
      const likes = Number(p.likes_count || 0);
      const reactions = Number(p.reaction_clap_count || 0) + Number(p.reaction_insight_count || 0) + Number(p.reaction_heart_count || 0);
      const bookmarks = Number(p.bookmarks_count || 0);

      totalViews += views;
      totalLikes += likes;
      totalReactions += reactions;
      totalBookmarks += bookmarks;
    }

    return {
      authorUserId,
      totalArticlesCount: totalArticles,
      totalPostsCount: totalPosts,
      totalViewsAggregate: totalViews,
      totalLikesAggregate: totalLikes,
      totalReactionsAggregate: totalReactions,
      totalBookmarksAggregate: totalBookmarks,
      totalAttributedFollows: Math.round((totalLikes + totalReactions) * 0.12),
      topPerformingPosts: topPerforming,
    };
  }
}

class MockSitemapGenerator {
  generateSitemapXml(articles, origin = 'https://yara.health') {
    // Only published articles qualify
    const qualified = articles.filter((a) => a.status === 'PUBLISHED' && a.post_type === 'ARTICLE');

    const urls = [
      {
        url: `${origin}/articles`,
        lastmod: new Date().toISOString(),
        changefreq: 'daily',
        priority: 1.0,
      },
    ];

    for (const art of qualified) {
      const lastModDate = new Date(art.updated_at || art.created_at).toISOString();
      urls.push({
        url: `${origin}/articles/${art.post_id}`,
        lastmod: lastModDate,
        changefreq: 'weekly',
        priority: 0.8,
      });
    }

    const xmlUrls = urls
      .map(
        (u) => `  <url>
    <loc>${u.url}</loc>
    <lastmod>${u.lastmod}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority.toFixed(1)}</priority>
  </url>`,
      )
      .join('\n');

    return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${xmlUrls}
</urlset>`;
  }
}

test('Community Analytics: computes detailed privacy-preserving metrics for article', () => {
  const engine = new MockAnalyticsEngine();
  const post = {
    post_id: 'post-cardio-101',
    title: 'راهنمای جامع کنترل پرفشاری خون',
    post_type: 'ARTICLE',
    views_count: 2450,
    likes_count: 180,
    reaction_clap_count: 45,
    reaction_insight_count: 32,
    reaction_heart_count: 28,
    bookmarks_count: 64,
    shares_count: 22,
    reading_time_minutes: 5,
    created_at: new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString(),
    updated_at: new Date(Date.now() - 20 * 24 * 3600 * 1000).toISOString(),
  };

  const metrics = engine.calculatePostMetrics(post);

  assert.equal(metrics.postId, 'post-cardio-101');
  assert.equal(metrics.totalViews, 2450);
  assert.equal(metrics.uniqueViews, 2009); // 82%
  assert.equal(metrics.likesCount, 180);
  assert.equal(metrics.reactionClapCount, 45);
  assert.equal(metrics.reactionInsightCount, 32);
  assert.equal(metrics.reactionHeartCount, 28);
  assert.equal(metrics.bookmarksCount, 64);
  assert.equal(metrics.sharesCount, 22);
  assert.ok(metrics.avgReadingTimeSeconds > 0);
  assert.ok(metrics.readingCompletionRatePercent > 50);
  assert.equal(metrics.attributedProfileVisits, 343); // 14% of 2450
  assert.equal(metrics.attributedNewFollows, 23); // 8% of total 285 interactions
  assert.equal(metrics.isFresh, true);
  assert.equal(metrics.needsUpdate, false);
  assert.equal(metrics.trafficSources.feed, 1348);
  assert.equal(metrics.trafficSources.search, 539);
});

test('Community Analytics: aggregates author summary across all articles and posts', () => {
  const engine = new MockAnalyticsEngine();
  const posts = [
    {
      post_id: 'art-1',
      title: 'مقاله ۱',
      post_type: 'ARTICLE',
      views_count: 1000,
      likes_count: 50,
      reaction_clap_count: 10,
      reaction_insight_count: 5,
      reaction_heart_count: 5,
      bookmarks_count: 20,
    },
    {
      post_id: 'art-2',
      title: 'مقاله ۲',
      post_type: 'ARTICLE',
      views_count: 2000,
      likes_count: 100,
      reaction_clap_count: 20,
      reaction_insight_count: 10,
      reaction_heart_count: 10,
      bookmarks_count: 40,
    },
    {
      post_id: 'post-1',
      title: 'نکته کوتاه',
      post_type: 'POST',
      views_count: 500,
      likes_count: 30,
      reaction_clap_count: 5,
      reaction_insight_count: 2,
      reaction_heart_count: 3,
      bookmarks_count: 5,
    },
  ];

  const summary = engine.calculateAuthorSummary('author-doc-1', posts);

  assert.equal(summary.authorUserId, 'author-doc-1');
  assert.equal(summary.totalArticlesCount, 2);
  assert.equal(summary.totalPostsCount, 1);
  assert.equal(summary.totalViewsAggregate, 3500);
  assert.equal(summary.totalLikesAggregate, 180);
  assert.equal(summary.totalReactionsAggregate, 70);
  assert.equal(summary.totalBookmarksAggregate, 65);
  assert.ok(summary.totalAttributedFollows > 0);
  assert.equal(summary.topPerformingPosts.length, 3);
});

test('Community Sitemap: generates valid XML sitemap and strictly filters drafts/non-articles', () => {
  const sitemapGen = new MockSitemapGenerator();
  const content = [
    { post_id: 'pub-art-1', title: 'مقاله عمومی ۱', post_type: 'ARTICLE', status: 'PUBLISHED', updated_at: '2026-11-01T10:00:00Z' },
    { post_id: 'pub-art-2', title: 'مقاله عمومی ۲', post_type: 'ARTICLE', status: 'PUBLISHED', updated_at: '2026-11-05T12:00:00Z' },
    { post_id: 'draft-art', title: 'پیش نویس', post_type: 'ARTICLE', status: 'DRAFT', updated_at: '2026-11-07T12:00:00Z' },
    { post_id: 'pending-art', title: 'در انتظار تایید', post_type: 'ARTICLE', status: 'PENDING_APPROVAL', updated_at: '2026-11-08T12:00:00Z' },
    { post_id: 'pub-poll', title: 'نظرسنجی', post_type: 'POLL', status: 'PUBLISHED', updated_at: '2026-11-08T12:00:00Z' },
  ];

  const xml = sitemapGen.generateSitemapXml(content);

  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(xml.includes('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'));
  assert.ok(xml.includes('<loc>https://yara.health/articles</loc>'));
  assert.ok(xml.includes('<loc>https://yara.health/articles/pub-art-1</loc>'));
  assert.ok(xml.includes('<loc>https://yara.health/articles/pub-art-2</loc>'));

  // Ensure drafts, pending approval, and polls are NOT indexed in sitemap
  assert.equal(xml.includes('draft-art'), false);
  assert.equal(xml.includes('pending-art'), false);
  assert.equal(xml.includes('pub-poll'), false);
});
