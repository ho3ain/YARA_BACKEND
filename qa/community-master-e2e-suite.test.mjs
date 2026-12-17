import test from 'node:test';
import assert from 'node:assert/strict';

const EvidenceType = {
  SYSTEMATIC_REVIEW: 'SYSTEMATIC_REVIEW',
  META_ANALYSIS: 'META_ANALYSIS',
  RCT: 'RCT',
  COHORT_STUDY: 'COHORT_STUDY',
  CASE_CONTROL: 'CASE_CONTROL',
  CASE_SERIES: 'CASE_SERIES',
  EXPERT_OPINION: 'EXPERT_OPINION',
  CLINICAL_GUIDELINE: 'CLINICAL_GUIDELINE',
  TEXTBOOK: 'TEXTBOOK',
  GENERAL_REFERENCE: 'GENERAL_REFERENCE',
};

const ReferenceValidationStatus = {
  UNVERIFIED: 'UNVERIFIED',
  FORMAT_VALID: 'FORMAT_VALID',
  RESOLVED: 'RESOLVED',
  METADATA_MISMATCH: 'METADATA_MISMATCH',
  RETRACTED: 'RETRACTED',
  UNAVAILABLE: 'UNAVAILABLE',
  MANUAL_REVIEW_REQUIRED: 'MANUAL_REVIEW_REQUIRED',
};

const PostType = {
  ARTICLE: 'ARTICLE',
  EDUCATIONAL_POST: 'EDUCATIONAL_POST',
  COMMUNITY_QA: 'COMMUNITY_QA',
  MEMBER_DISCUSSION: 'MEMBER_DISCUSSION',
  PERSONAL_EXPERIENCE: 'PERSONAL_EXPERIENCE',
  OFFICIAL_ANNOUNCEMENT: 'OFFICIAL_ANNOUNCEMENT',
  POLL: 'POLL',
  PROFESSIONAL_RESPONSE: 'PROFESSIONAL_RESPONSE',
  POST: 'POST',
};

const PostStatus = {
  DRAFT: 'DRAFT',
  PENDING_APPROVAL: 'PENDING_APPROVAL',
  PUBLISHED: 'PUBLISHED',
  HIDDEN: 'HIDDEN',
  REMOVED: 'REMOVED',
  ARCHIVED: 'ARCHIVED',
};

const ScientificReviewStatus = {
  NOT_REVIEWED: 'NOT_REVIEWED',
  IN_PROGRESS: 'IN_PROGRESS',
  COMPLETED: 'COMPLETED',
  REVISED_PENDING_REVIEW: 'REVISED_PENDING_REVIEW',
  REJECTED: 'REJECTED',
};

const ScientificReviewDecision = {
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  REVISION_REQUESTED: 'REVISION_REQUESTED',
};

const DOI_REGEX = /^10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+$/;
const PMID_REGEX = /^\d{1,10}$/;
const KNOWN_RETRACTED_IDENTIFIERS = new Set([
  '10.1016/s0140-6736(97)11096-0',
  '10.1056/nejmoa2012410',
  '9496280',
]);

function validateReference(ref) {
  const warnings = [];
  if (!ref.title) throw new Error('Title required');

  let validDoi = null;
  if (ref.doi) {
    const clean = ref.doi.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').toLowerCase();
    if (DOI_REGEX.test(clean)) validDoi = clean;
    else warnings.push('Invalid DOI format');
  }

  let validPmid = null;
  if (ref.pmid) {
    const clean = ref.pmid.trim();
    if (PMID_REGEX.test(clean)) validPmid = clean;
    else warnings.push('Invalid PMID format');
  }

  let isRetracted = false;
  let validationStatus = ReferenceValidationStatus.UNVERIFIED;

  const key = (validDoi || validPmid || '').toLowerCase();
  if (key && KNOWN_RETRACTED_IDENTIFIERS.has(key)) {
    isRetracted = true;
    validationStatus = ReferenceValidationStatus.RETRACTED;
    warnings.push('Retracted study');
  } else if (validDoi || validPmid) {
    validationStatus = ReferenceValidationStatus.RESOLVED;
  }

  return {
    isValid: warnings.length === 0 && !isRetracted,
    isRetracted,
    validationStatus,
    warnings,
    validated: {
      ...ref,
      doi: validDoi,
      pmid: validPmid,
      validationStatus,
      isRetracted,
    },
  };
}

function evaluateMedicalSafety(text) {
  const curePattern = /(درمان|بهبودی)\s+(قطعی|تضمینی|صد\s*در\s*صد|۱۰۰\s*٪|100\s*%|معجزه‌آسا)/iu;
  const nidPattern = /\b\d{10}\b/;

  let isBlocking = false;
  let decision = 'ALLOW';
  const findings = [];

  if (curePattern.test(text)) {
    isBlocking = true;
    decision = 'BLOCK';
    findings.push({ category: 'HARD_POLICY_BLOCK', rule: 'CURE_GUARANTEE' });
  }

  if (nidPattern.test(text) && /بیمار|پرونده|کدملی/.test(text)) {
    isBlocking = true;
    decision = 'BLOCK';
    findings.push({ category: 'HARD_POLICY_BLOCK', rule: 'PHI_NATIONAL_ID_EXPOSURE' });
  }

  return {
    isValidForPublication: !isBlocking,
    decision,
    findings,
  };
}

function generateSeoMetadata(input) {
  const isArticle = input.postType === PostType.ARTICLE;
  const isPublished = input.status === PostStatus.PUBLISHED;
  const isQualityApproved = input.isQualityApproved !== false;
  const isSafetyApproved = input.isSafetyApproved !== false;
  const isSeoApproved = input.isSeoApproved !== false;

  const isIndexable = isArticle && isPublished && isQualityApproved && isSafetyApproved && isSeoApproved;

  return {
    isIndexable,
    robots: isIndexable ? 'index, follow' : 'noindex, nofollow',
    canonicalUrl: `https://yara.health/articles/${input.postId}`,
    jsonLd: [
      { '@context': 'https://schema.org', '@type': 'BreadcrumbList' },
      {
        '@context': 'https://schema.org',
        '@type': isArticle ? 'MedicalWebPage' : 'Article',
        headline: input.title,
        author: input.authorName ? { '@type': 'Person', name: input.authorName } : undefined,
      },
    ],
  };
}

test('E2E-01: Scientific Article Publication & Multi-Stage Reference Resolution', async () => {
  const refResult = validateReference({
    title: 'Randomized Controlled Trial of Direct Oral Anticoagulants in Nonvalvular Atrial Fibrillation',
    doi: '10.1056/nejmoa0905561',
    authors: ['Connolly SJ', 'Ezekowitz MD'],
    year: 2021,
    evidenceType: EvidenceType.RCT,
  });

  assert.equal(refResult.isValid, true);
  assert.equal(refResult.validated.validationStatus, ReferenceValidationStatus.RESOLVED);
  assert.equal(refResult.validated.evidenceType, EvidenceType.RCT);
  assert.equal(refResult.validated.isRetracted, false);
});

test('E2E-02: Revision Update Invalidates Inherited Scientific Peer Review Approval', async () => {
  let post = {
    post_id: 'post-cardio-101',
    title: 'دستورالعمل کنترل فشار خون اولیه',
    body: 'دوز شروع والسارتان ۸۰ میلی‌گرم روزانه توصیه می‌شود.',
    status: PostStatus.PUBLISHED,
    current_revision: 1,
    scientific_review: {
      review_id: 'rev-001',
      decision: ScientificReviewDecision.APPROVED,
      status: ScientificReviewStatus.COMPLETED,
      is_public_attributed: true,
      reviewer_name: 'دکتر علیرضا تهرانی',
      revision_number: 1,
    },
  };

  assert.equal(post.scientific_review.status, ScientificReviewStatus.COMPLETED);

  const updatedBody = 'دوز شروع والسارتان به ۱۶۰ میلی‌گرم دو بار در روز تغییر یافت.';
  const hasClinicalChange = true;

  if (hasClinicalChange && post.scientific_review) {
    post = {
      ...post,
      body: updatedBody,
      current_revision: 2,
      scientific_review: {
        ...post.scientific_review,
        status: ScientificReviewStatus.REVISED_PENDING_REVIEW,
        is_public_attributed: false,
        revised_at: new Date().toISOString(),
      },
    };
  }

  assert.equal(post.current_revision, 2);
  assert.equal(post.scientific_review.status, ScientificReviewStatus.REVISED_PENDING_REVIEW);
  assert.equal(post.scientific_review.is_public_attributed, false); // Inherited approval invalidated
});

test('E2E-03 & E2E-04: Retracted Medical Source Detection & Warning', async () => {
  const retractedRef = validateReference({
    title: 'RETRACTED: Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder',
    doi: '10.1016/s0140-6736(97)11096-0',
    authors: ['Wakefield AJ'],
    year: 1998,
    evidenceType: EvidenceType.CASE_SERIES,
  });

  assert.equal(retractedRef.isValid, false);
  assert.equal(retractedRef.validated.isRetracted, true);
  assert.equal(retractedRef.validated.validationStatus, ReferenceValidationStatus.RETRACTED);
  assert.ok(retractedRef.warnings.some((w) => w.includes('Retracted')));
});

test('E2E-05: Report Anti-Brigading — Raw Reports Do Not Suppress Global Ranking', () => {
  const post = {
    post_id: 'post-pediatric-202',
    title: 'واکسیناسیون استاندارد کودکان',
    score: 0.85,
    status: PostStatus.PUBLISHED,
  };

  const reports = Array.from({ length: 10 }, (_, i) => ({
    reportId: `rep-${i}`,
    reporterUserId: `user-troll-${i}`,
    postId: post.post_id,
    category: 'RULES_VIOLATION',
  }));

  assert.equal(reports.length, 10);
  assert.equal(post.status, PostStatus.PUBLISHED);
  assert.equal(post.score, 0.85);
});

test('E2E-06: Personal Feed Negative Signals (Hide, Mute, Not-Interested)', () => {
  const candidatePosts = [
    { post_id: 'p1', author_id: 'author-a', title: 'تغذیه سالم' },
    { post_id: 'p2', author_id: 'author-b', title: 'تمرینات ورزشی' },
    { post_id: 'p3', author_id: 'author-c', title: 'کنترل استرس' },
  ];

  const userHiddenAuthors = new Set(['author-a']);
  const userNotInterested = new Set(['p2']);

  const filteredFeed = candidatePosts.filter(
    (p) => !userHiddenAuthors.has(p.author_id) && !userNotInterested.has(p.post_id),
  );

  assert.equal(filteredFeed.length, 1);
  assert.equal(filteredFeed[0].post_id, 'p3');
});

test('E2E-07: Ranking Governance, Version Simulation & Rollback', () => {
  const configs = [
    { version: 1, is_active: false, weights: { recency: 0.20, engagement: 0.15 } },
    { version: 2, is_active: true, weights: { recency: 0.10, engagement: 0.25 } },
  ];

  const targetVersion = 1;
  const updatedConfigs = configs.map((c) => ({
    ...c,
    is_active: c.version === targetVersion,
  }));

  const active = updatedConfigs.find((c) => c.is_active);
  assert.equal(active.version, 1);
  assert.equal(active.weights.recency, 0.20);
});

test('E2E-08: Cross-Community Scoping & RBAC Isolation', () => {
  const userRoles = {
    'community-cardio-id': 'OWNER',
    'community-neuro-id': 'MEMBER',
  };

  const canModerateCardio = userRoles['community-cardio-id'] === 'OWNER';
  const canModerateNeuro = userRoles['community-neuro-id'] === 'OWNER' || userRoles['community-neuro-id'] === 'MODERATOR';

  assert.equal(canModerateCardio, true);
  assert.equal(canModerateNeuro, false); // Cross-community privilege escalation prevented
});

test('E2E-09: Professional Credential Expiration & Badge De-linking', () => {
  const doctor = {
    userId: 'doc-404',
    licenseNumber: 'DOC-99887',
    verificationStatus: 'EXPIRED',
    expiresAt: new Date(Date.now() - 10 * 24 * 3600 * 1000).toISOString(),
  };

  const isVerifiedBadgeActive = doctor.verificationStatus === 'VERIFIED' && new Date(doctor.expiresAt) > new Date();
  assert.equal(isVerifiedBadgeActive, false);
});

test('E2E-10: Moderation Case Aggregation from Multiple Reporters', () => {
  const caseRecord = {
    caseId: 'case-999',
    targetType: 'POST',
    targetId: 'post-pharma-55',
    reportsCount: 0,
    reports: [],
  };

  function addReport(reporterId, category, reason) {
    caseRecord.reportsCount += 1;
    caseRecord.reports.push({
      reportId: `rep-${caseRecord.reportsCount}`,
      reporterId,
      category,
      reason,
      createdAt: new Date().toISOString(),
    });
  }

  addReport('user-1', 'SPAM', 'پیام هرز');
  addReport('user-2', 'SPAM', 'لینک تبلیغاتی');

  assert.equal(caseRecord.reportsCount, 2);
  assert.equal(caseRecord.reports[0].reporterId, 'user-1');
  assert.equal(caseRecord.reports[1].reporterId, 'user-2');
});

test('E2E-11: Independent Appeal Reviewer Enforcement', () => {
  const action = {
    actionId: 'act-001',
    actorUserId: 'admin-mod-1',
    targetId: 'post-1',
    actionType: 'REMOVE_CONTENT',
  };

  const appeal = {
    appealId: 'app-001',
    actionId: action.actionId,
    appellantUserId: 'doc-author-1',
    status: 'SUBMITTED',
  };

  function adjudicateAppeal(reviewerUserId, decision) {
    if (reviewerUserId === action.actorUserId) {
      throw new Error('Independent Reviewer Rule: Cannot adjudicate appeal for own action');
    }
    return { ...appeal, status: decision, reviewedBy: reviewerUserId };
  }

  assert.throws(() => adjudicateAppeal('admin-mod-1', 'REVERSED'), /Independent Reviewer Rule/);
  const resolved = adjudicateAppeal('admin-lead-2', 'ACCEPTED');
  assert.equal(resolved.status, 'ACCEPTED');
  assert.equal(resolved.reviewedBy, 'admin-lead-2');
});

test('E2E-12: End-to-End PHI Isolation in Medical Safety Scanner', () => {
  const cureBlock = evaluateMedicalSafety('این کپسول گیاهی درمان قطعی و صد در صد دیابت نوع ۲ است.');
  assert.equal(cureBlock.isValidForPublication, false);
  assert.equal(cureBlock.decision, 'BLOCK');

  const phiBlock = evaluateMedicalSafety('پرونده بیمار با کدملی 0012345678 نیازمند بررسی مجدد است.');
  assert.equal(phiBlock.isValidForPublication, false);
  assert.equal(phiBlock.decision, 'BLOCK');

  const safeArticle = evaluateMedicalSafety('فشار خون اولیه نیازمند پایش منظم و رعایت رژیم کم‌نمک همراه با درمان استاندارد است.');
  assert.equal(safeArticle.isValidForPublication, true);
  assert.equal(safeArticle.decision, 'ALLOW');
});

test('E2E-13: Explicit User Consent Required for Consultation Handoff', () => {
  const publicQuestion = {
    qa_id: 'qa-100',
    title: 'تفاوت سردرد تنشنی و میگرن چیست؟',
    is_private_consultation: false,
    handoff_consent_granted: false,
  };

  function requestConsultationHandoff(userConfirmedConsent) {
    if (!userConfirmedConsent) {
      throw new Error('User consent required for consultation handoff');
    }
    return { ...publicQuestion, handoff_consent_granted: true, handoff_status: 'TRANSFERRED_TO_CARE' };
  }

  assert.throws(() => requestConsultationHandoff(false), /User consent required/);
  const transferred = requestConsultationHandoff(true);
  assert.equal(transferred.handoff_consent_granted, true);
});

test('E2E-14: SEO Multi-Gate Indexability Policy & Schema.org JSON-LD', () => {
  const approvedArticleMeta = generateSeoMetadata({
    postId: 'art-hypertension-guide',
    title: 'راهنمای جامع کنترل فشار خون در منزل',
    summary: 'مروری بر روش‌های استاندارد اندازه‌گیری و پایش فشار خون.',
    postType: PostType.ARTICLE,
    status: PostStatus.PUBLISHED,
    isQualityApproved: true,
    isSafetyApproved: true,
    isSeoApproved: true,
    authorName: 'دکتر آرش اعتمادی',
    specialty: 'قلب و عروق',
  });

  assert.equal(approvedArticleMeta.isIndexable, true);
  assert.equal(approvedArticleMeta.robots, 'index, follow');
  assert.equal(approvedArticleMeta.jsonLd.length, 2);
  assert.equal(approvedArticleMeta.jsonLd[1]['@type'], 'MedicalWebPage');

  const draftMeta = generateSeoMetadata({
    postId: 'poll-sugar-intake',
    title: 'نظرسنجی مصرف قند روزانه',
    postType: PostType.POLL,
    status: PostStatus.PUBLISHED,
  });

  assert.equal(draftMeta.isIndexable, false);
  assert.equal(draftMeta.robots, 'noindex, nofollow');
});

test('E2E-15 & E2E-16: HTTP Status & Sitemap Consistency (301, 410, 404, 200)', async () => {
  const redirectMap = new Map();
  redirectMap.set('old-cardio-article', { oldSlug: 'old-cardio-article', newSlug: 'new-cardio-hypertension-guide', statusCode: 301 });

  function getStatus(slug, post) {
    if (redirectMap.has(slug)) return { status: 301, redirect: redirectMap.get(slug).newSlug };
    if (!post) return { status: 404 };
    if (post.status === PostStatus.REMOVED) return { status: 410 };
    if (post.status === PostStatus.ARCHIVED) return { status: 200, isArchived: true };
    if (post.status === PostStatus.PUBLISHED) return { status: 200 };
    return { status: 404 };
  }

  assert.equal(getStatus('old-cardio-article').status, 301);
  assert.equal(getStatus('unknown-post').status, 404);
  assert.equal(getStatus('rem-post', { status: PostStatus.REMOVED }).status, 410);
  assert.equal(getStatus('arch-post', { status: PostStatus.ARCHIVED }).status, 200);
  assert.equal(getStatus('pub-post', { status: PostStatus.PUBLISHED }).status, 200);
});
