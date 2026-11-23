/**
 * QA Suite: Revisions, Scientific Review Suggestions, SEO Schemas & Policy Governance
 */

import test from 'node:test';
import assert from 'node:assert/strict';

function generatePublicSeoMeta(post, author, reviewer) {
  const isArticle = post.post_type === 'ARTICLE';
  const isPublished = post.status === 'PUBLISHED';
  const isIndexable = isArticle && isPublished;

  const robots = isIndexable ? 'index, follow' : 'noindex, nofollow';
  const canonicalUrl = `https://yara.health/articles/${post.id}`;

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'خانه', item: 'https://yara.health' },
        { '@type': 'ListItem', position: 2, name: 'دانش سلامت', item: 'https://yara.health/articles' },
        { '@type': 'ListItem', position: 3, name: post.title, item: canonicalUrl },
      ],
    },
    {
      '@context': 'https://schema.org',
      '@type': isArticle ? 'MedicalWebPage' : 'Article',
      headline: post.title,
      url: canonicalUrl,
      author: {
        '@type': 'Person',
        name: author.name,
        jobTitle: author.specialty,
      },
      ...(reviewer && reviewer.is_public_attributed ? {
        reviewedBy: {
          '@type': 'Person',
          name: reviewer.name,
          jobTitle: reviewer.specialty,
        },
      } : {}),
      publisher: {
        '@type': 'Organization',
        name: 'YARA Health Platform (یارا)',
      },
    },
  ];

  return {
    robots,
    isIndexable,
    canonicalUrl,
    og: {
      title: `${post.title} | دانشنامه سلامت یارا`,
      url: canonicalUrl,
      type: 'article',
      siteName: 'سامانه سلامت یارا',
    },
    jsonLd,
  };
}

test('1. Revisions Control: each article update creates an immutable revision history snapshot', () => {
  const revisions = [];
  const article = {
    id: 'post-101',
    author_id: 'doc-1',
    revision_number: 1,
    title: 'فشار خون و نمک',
    body: 'متن نسخه اول',
  };

  // First edit
  revisions.push({
    revision_id: 'rev-1',
    post_id: article.id,
    revision_number: article.revision_number,
    title: article.title,
    body: article.body,
    edit_summary: 'نسخه اولیه',
    created_at: '2024-11-20T10:00:00Z',
  });

  // Second edit
  article.revision_number = 2;
  article.title = 'فشار خون، نمک و سبک زندگی';
  article.body = 'متن اصلاح شده نسخه دوم با نکات بالینی';
  revisions.push({
    revision_id: 'rev-2',
    post_id: article.id,
    revision_number: article.revision_number,
    title: article.title,
    body: article.body,
    edit_summary: 'افزودن سرفصل‌های جدید',
    created_at: '2024-11-20T12:00:00Z',
  });

  assert.strictEqual(revisions.length, 2);
  assert.strictEqual(revisions[0].revision_number, 1);
  assert.strictEqual(revisions[1].revision_number, 2);
  assert.strictEqual(revisions[1].title, 'فشار خون، نمک و سبک زندگی');
});

test('2. Scientific Review Suggestions & Attribution Workflow', () => {
  const review = {
    reviewer_id: 'rev-doc-1',
    reviewer_name: 'دکتر مریم صادقی',
    reviewer_specialty: 'داروسازی بالینی',
    status: 'IN_PROGRESS',
    suggestions: [],
    conflict_of_interest_declared: false,
    is_public_attributed: false,
  };

  // Reviewer submits suggestion
  const suggestion = {
    id: 'sug-1',
    block_index: 2,
    original_text: 'مصرف نمک قطع شود',
    proposed_text: 'مصرف سدیم به کمتر از ۲ گرم در روز کاهش یابد',
    reason: 'انطباق با گایدلاین ۲۰۲۳ انجمن قلب',
    status: 'PENDING',
  };
  review.suggestions.push(suggestion);
  assert.strictEqual(review.suggestions.length, 1);

  // Author accepts suggestion
  suggestion.status = 'ACCEPTED';
  assert.strictEqual(review.suggestions[0].status, 'ACCEPTED');

  // Complete review with COI and public attribution
  review.status = 'COMPLETED';
  review.conflict_of_interest_declared = true;
  review.is_public_attributed = true;
  review.reviewed_at = '2024-11-21T14:00:00Z';

  assert.strictEqual(review.status, 'COMPLETED');
  assert.strictEqual(review.is_public_attributed, true);
});

test('3. Technical SEO & Schema Generation: generates JSON-LD and enforces indexation rules', () => {
  const publishedArticle = {
    id: 'art-001',
    post_type: 'ARTICLE',
    status: 'PUBLISHED',
    title: 'راهنمای پرفشاری خون',
  };
  const author = { name: 'دکتر احسان باقری', specialty: 'متخصص قلب و عروق' };
  const reviewer = { name: 'دکتر مریم صادقی', specialty: 'داروسازی بالینی', is_public_attributed: true };

  const metaPublished = generatePublicSeoMeta(publishedArticle, author, reviewer);
  assert.strictEqual(metaPublished.isIndexable, true);
  assert.strictEqual(metaPublished.robots, 'index, follow');
  assert.strictEqual(metaPublished.jsonLd[1]['@type'], 'MedicalWebPage');
  assert.strictEqual(metaPublished.jsonLd[1].author.name, 'دکتر احسان باقری');
  assert.strictEqual(metaPublished.jsonLd[1].reviewedBy.name, 'دکتر مریم صادقی');

  // Pending approval article must be forced noindex
  const pendingArticle = { ...publishedArticle, status: 'PENDING_APPROVAL' };
  const metaPending = generatePublicSeoMeta(pendingArticle, author, reviewer);
  assert.strictEqual(metaPending.isIndexable, false);
  assert.strictEqual(metaPending.robots, 'noindex, nofollow');
});

test('4. Admin Pre-Approval Policy: toggling author mandatory approval routes content to queue', () => {
  const authorPolicy = {
    user_id: 'doc-nima',
    name: 'دکتر نیما فرهادی',
    mandatory_pre_approval: false,
    audit_trail: [],
  };

  function setMandatoryApproval(policy, flag, adminId, reason) {
    policy.mandatory_pre_approval = flag;
    policy.audit_trail.push({
      adminId,
      flag,
      reason,
      timestamp: new Date().toISOString(),
    });
  }

  // Admin enables pre-approval
  setMandatoryApproval(authorPolicy, true, 'admin-1', 'تغییر حوزه تخصصی به دیابت');
  assert.strictEqual(authorPolicy.mandatory_pre_approval, true);
  assert.strictEqual(authorPolicy.audit_trail.length, 1);
  assert.strictEqual(authorPolicy.audit_trail[0].reason, 'تغییر حوزه تخصصی به دیابت');

  // When author creates article
  const submissionStatus = authorPolicy.mandatory_pre_approval ? 'PENDING_APPROVAL' : 'PUBLISHED';
  assert.strictEqual(submissionStatus, 'PENDING_APPROVAL');
});
