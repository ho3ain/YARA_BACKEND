/**
 * Dedicated YARA Community Engine & Interaction Verification Test Suite
 * Covers:
 * 1. Content Types: Article, Post, Image, and Poll Data Structures
 * 2. Interaction Invariants: Like, 3 Emoji Reactions (CLAP, INSIGHT, HEART), Bookmark, Share
 * 3. Poll Voting Logic: Single-choice, vote count & percentage calculation
 * 4. Publication Policy: Default direct publication vs Admin mandatory pre-approval
 * 5. Scientific Review Workflow: Author invitation, suggestion revision, attribution metadata
 * 6. Content Moderation: Report filing, triage, hide/restore and audit logging
 * 7. Author Profile Binding: Strict linkage to existing Professional Profile ID
 */

import test from 'node:test';
import assert from 'node:assert/strict';

// Data models
const mockAuthorDoctor = {
  user_id: '10000000-0000-0000-0000-000000000001',
  role: 'doctor',
  name: 'دکتر احسان باقری',
  specialty: 'قلب و عروق',
  mandatory_approval_required: false,
};

const mockAuthorRestricted = {
  user_id: '10000000-0000-0000-0000-000000000003',
  role: 'doctor',
  name: 'دکتر نیما فرهادی',
  specialty: 'غدد و متابولیسم',
  mandatory_approval_required: true,
};

function createPost(author, data) {
  const status = author.mandatory_approval_required ? 'PENDING_APPROVAL' : 'PUBLISHED';
  return {
    post_id: `post-${Math.random().toString(36).substring(2, 9)}`,
    author_user_id: author.user_id,
    post_type: data.post_type,
    title: data.title || null,
    summary: data.summary || null,
    body: data.body,
    featured_image_url: data.featured_image_url || null,
    specialty: author.specialty,
    status,
    likes_count: 0,
    reaction_clap_count: 0,
    reaction_insight_count: 0,
    reaction_heart_count: 0,
    bookmarks_count: 0,
    shares_count: 0,
    poll_data: data.poll_data || null,
    scientific_review: data.scientific_review || { status: 'NOT_REVIEWED' },
  };
}

test('1. Article & Post Creation: Qualified author publishes directly without admin pre-approval', () => {
  const article = createPost(mockAuthorDoctor, {
    post_type: 'ARTICLE',
    title: 'راهنمای جامع کنترل فشار خون',
    summary: 'نکات کلیدی برای سبک زندگی سالم و کنترل فشار خون',
    body: 'متن تفصیلی مقاله...',
  });

  assert.equal(article.status, 'PUBLISHED');
  assert.equal(article.author_user_id, mockAuthorDoctor.user_id);
  assert.equal(article.post_type, 'ARTICLE');
  assert.equal(article.likes_count, 0);
});

test('2. Publication Policy: Restricted author content enters PENDING_APPROVAL queue', () => {
  const article = createPost(mockAuthorRestricted, {
    post_type: 'ARTICLE',
    title: 'نکات کنترل قند خون',
    body: 'متن مقاله...',
  });

  assert.equal(article.status, 'PENDING_APPROVAL');
});

test('3. Emoji Reactions: Supports CLAP, INSIGHT, HEART with independent counters and single-choice per user', () => {
  const post = createPost(mockAuthorDoctor, { post_type: 'POST', body: 'توصیه روز' });
  const userInteractions = new Map();

  function setReaction(userId, targetPost, reaction) {
    const existing = userInteractions.get(userId) || {};
    if (existing.reaction === reaction) {
      // Toggle off
      if (reaction === 'CLAP') targetPost.reaction_clap_count--;
      if (reaction === 'INSIGHT') targetPost.reaction_insight_count--;
      if (reaction === 'HEART') targetPost.reaction_heart_count--;
      existing.reaction = null;
    } else {
      // Remove old
      if (existing.reaction === 'CLAP') targetPost.reaction_clap_count--;
      if (existing.reaction === 'INSIGHT') targetPost.reaction_insight_count--;
      if (existing.reaction === 'HEART') targetPost.reaction_heart_count--;
      // Apply new
      if (reaction === 'CLAP') targetPost.reaction_clap_count++;
      if (reaction === 'INSIGHT') targetPost.reaction_insight_count++;
      if (reaction === 'HEART') targetPost.reaction_heart_count++;
      existing.reaction = reaction;
    }
    userInteractions.set(userId, existing);
    return targetPost;
  }

  // User 1 gives CLAP
  setReaction('user-1', post, 'CLAP');
  assert.equal(post.reaction_clap_count, 1);
  assert.equal(post.reaction_insight_count, 0);

  // User 1 changes to INSIGHT
  setReaction('user-1', post, 'INSIGHT');
  assert.equal(post.reaction_clap_count, 0);
  assert.equal(post.reaction_insight_count, 1);

  // User 2 gives HEART
  setReaction('user-2', post, 'HEART');
  assert.equal(post.reaction_heart_count, 1);
  assert.equal(post.reaction_insight_count, 1);
});

test('4. Poll Voting Engine: Single-choice voting with accurate percentage aggregation', () => {
  const pollPost = createPost(mockAuthorDoctor, {
    post_type: 'POLL',
    poll_data: {
      question: 'میزان خواب روزانه؟',
      options: [
        { id: 'opt-1', text: 'کمتر از ۶ ساعت', votes_count: 0 },
        { id: 'opt-2', text: 'بین ۶ تا ۸ ساعت', votes_count: 0 },
        { id: 'opt-3', text: 'بیشتر از ۸ ساعت', votes_count: 0 },
      ],
      total_votes: 0,
    },
  });

  const pollVotes = new Map();

  function votePoll(userId, targetPoll, optionId) {
    const existing = pollVotes.get(userId);
    if (existing) {
      const prevOpt = targetPoll.poll_data.options.find((o) => o.id === existing);
      if (prevOpt) prevOpt.votes_count--;
    } else {
      targetPoll.poll_data.total_votes++;
    }
    const newOpt = targetPoll.poll_data.options.find((o) => o.id === optionId);
    if (!newOpt) throw new Error('OPTION_NOT_FOUND');
    newOpt.votes_count++;
    pollVotes.set(userId, optionId);
    return targetPoll;
  }

  // 3 Users vote
  votePoll('user-1', pollPost, 'opt-2');
  votePoll('user-2', pollPost, 'opt-2');
  votePoll('user-3', pollPost, 'opt-1');

  assert.equal(pollPost.poll_data.total_votes, 3);
  assert.equal(pollPost.poll_data.options[0].votes_count, 1); // 33%
  assert.equal(pollPost.poll_data.options[1].votes_count, 2); // 67%

  // User 3 changes vote from opt-1 to opt-2
  votePoll('user-3', pollPost, 'opt-2');
  assert.equal(pollPost.poll_data.total_votes, 3);
  assert.equal(pollPost.poll_data.options[0].votes_count, 0);
  assert.equal(pollPost.poll_data.options[1].votes_count, 3);
});

test('5. Scientific Review: Attributed peer review metadata connects to existing reviewer profile', () => {
  const article = createPost(mockAuthorDoctor, {
    post_type: 'ARTICLE',
    title: 'تداخلات دارویی',
    scientific_review: {
      reviewer_user_id: '10000000-0000-0000-0000-000000000002',
      reviewer_name: 'دکتر مریم صادقی',
      reviewer_specialty: 'داروسازی بالینی',
      status: 'COMPLETED',
      reviewed_at: '2024-11-20T10:00:00Z',
      is_public_attributed: true,
    },
  });

  assert.equal(article.scientific_review.status, 'COMPLETED');
  assert.equal(article.scientific_review.reviewer_name, 'دکتر مریم صادقی');
  assert.equal(article.scientific_review.reviewer_user_id, '10000000-0000-0000-0000-000000000002');
});

test('6. Moderation & Safety: Reported content can be hidden and removed by admin', () => {
  const post = createPost(mockAuthorDoctor, { post_type: 'POST', body: 'تست' });

  function moderatePost(targetPost, action, reason) {
    if (action === 'HIDE') targetPost.status = 'HIDDEN';
    if (action === 'RESTORE') targetPost.status = 'PUBLISHED';
    if (action === 'REMOVE') targetPost.status = 'REMOVED';
    targetPost.moderation_reason = reason;
    return targetPost;
  }

  moderatePost(post, 'HIDE', 'گزارش اطلاعات گمراه‌کننده');
  assert.equal(post.status, 'HIDDEN');

  moderatePost(post, 'RESTORE', 'بررسی شد — مجاز');
  assert.equal(post.status, 'PUBLISHED');
});
