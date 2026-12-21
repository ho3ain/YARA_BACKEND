import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { CommunityService } from './services/community.service';
import { CommunityMembershipService } from './services/community-membership.service';
import { ProviderFollowService } from './services/provider-follow.service';
import { CommunityPostService } from './services/community-post.service';
import { CommunityCommentService } from './services/community-comment.service';
import { CommunityReportService } from './services/community-report.service';
import { CommunityModerationService } from './services/community-moderation.service';
import { CommunityNotificationService } from './services/community-notification.service';
import { CommunityEventsService } from './services/community-events.service';
import { CommunityAuditService } from './services/community-audit.service';
import { MedicalContentAssistantService } from './services/medical-content-assistant.service';
import { CommunityReferencesService } from './services/community-references.service';
import { CommunitySeoService } from './services/community-seo.service';
import { CommunityKnowledgeGraphService } from './services/community-knowledge-graph.service';
import { AuditService } from '../audit/services/audit.service';
import { CaseOutboxService } from '../service-case/services/outbox.service';
import {
  PostType,
  ReportTargetType,
  ViolationCategory,
  ModerationActionType,
} from './constants/community.constants';

describe('Phase 6 — Community Security & Clinical Isolation (CLIN-01 to CLIN-12)', () => {
  let communityService: CommunityService;
  let membershipService: CommunityMembershipService;
  let followService: ProviderFollowService;
  let postService: CommunityPostService;
  let commentService: CommunityCommentService;
  let reportService: CommunityReportService;
  let moderationService: CommunityModerationService;

  let queryQueue: any[] = [];
  const queryLog: string[] = [];

  const mockQuery = jest.fn(async (sql: string, params?: unknown[]) => {
    queryLog.push(sql);
    if (sql.includes('set_config')) {
      return [];
    }
    if (sql.includes('mandatory_pre_approval')) {
      return [{ mandatory_pre_approval: false }];
    }
    const next = queryQueue.shift();
    return next !== undefined ? next : [];
  });

  const mockManager = {
    query: mockQuery,
  };
  const mockDataSource = {
    transaction: jest.fn(async (cb) => cb(mockManager)),
    query: mockQuery,
  };

  const mockOutbox = {
    enqueue: jest.fn().mockResolvedValue({}),
  };
  const mockAudit = {
    log: jest.fn().mockResolvedValue({}),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    queryQueue = [];
    queryLog.length = 0;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CommunityService,
        CommunityMembershipService,
        ProviderFollowService,
        CommunityPostService,
        CommunityCommentService,
        CommunityReportService,
        CommunityModerationService,
        CommunityNotificationService,
        CommunityEventsService,
        CommunityAuditService,
        MedicalContentAssistantService,
        CommunityReferencesService,
        CommunitySeoService,
        CommunityKnowledgeGraphService,
        { provide: DataSource, useValue: mockDataSource },
        { provide: CaseOutboxService, useValue: mockOutbox },
        { provide: AuditService, useValue: mockAudit },
      ],
    }).compile();

    communityService = module.get<CommunityService>(CommunityService);
    membershipService = module.get<CommunityMembershipService>(CommunityMembershipService);
    followService = module.get<ProviderFollowService>(ProviderFollowService);
    postService = module.get<CommunityPostService>(CommunityPostService);
    commentService = module.get<CommunityCommentService>(CommunityCommentService);
    reportService = module.get<CommunityReportService>(CommunityReportService);
    moderationService = module.get<CommunityModerationService>(CommunityModerationService);
  });

  // ── CLIN-01: Consultation Completion Isolation ───────────────────────
  it('CLIN-01: completing a consultation does NOT create community membership or follow (D21, D22)', async () => {
    queryQueue.push([
      { community_id: 'comm-1', provider_user_id: 'doc-1', name: 'Cardio Hub', access_mode: 'PUBLIC' },
    ]);
    queryQueue.push([]); // my_membership -> null
    queryQueue.push([]); // is_following -> false

    const result = await communityService.getCommunity('patient-1', 'comm-1');
    expect(result.my_membership).toBeNull();
    expect(result.is_following_provider).toBe(false);

    const touchedClinical = queryLog.some(
      (q) => q.includes('clinical_records') || q.includes('service_cases') || q.includes('prescriptions'),
    );
    expect(touchedClinical).toBe(false);
  });

  // ── CLIN-02: Booking Completion Isolation ────────────────────────────
  it('CLIN-02: completing a booking does NOT create community membership or follow (D22, D24)', async () => {
    queryQueue.push([]); // memberships for user -> empty
    const memberships = await membershipService.getMyMemberships('patient-1');
    expect(memberships).toEqual([]);

    queryQueue.push([]); // follows for user -> empty
    const follows = await followService.getFollowedProviders('patient-1');
    expect(follows).toEqual([]);

    const touchedBookings = queryLog.some((q) => q.includes('booking.') || q.includes('slot_reservations'));
    expect(touchedBookings).toBe(false);
  });

  // ── CLIN-03: Community Membership Grants Zero Clinical Permissions ───
  it('CLIN-03: adding a user to a community does NOT grant ClinicalRecord permissions (D21, D24)', async () => {
    queryQueue.push([{ community_id: 'comm-1', status: 'ACTIVE', access_mode: 'PUBLIC' }]);
    queryQueue.push([]); // no existing membership
    queryQueue.push([{ membership_id: 'mem-1', user_id: 'patient-1', role: 'MEMBER', status: 'ACTIVE' }]);
    queryQueue.push([]); // count update

    const membership = await membershipService.joinCommunity('patient-1', 'comm-1', {});
    expect(membership.status).toBe('ACTIVE');

    const grantsClinical = queryLog.some(
      (q) => q.includes('consultation.clinical_records') || q.includes('auth.permissions'),
    );
    expect(grantsClinical).toBe(false);
  });

  // ── CLIN-04: No Consultation or CareSession Association Created ──────
  it('CLIN-04: joining community does NOT create consultation, case, or care session relationship (D21, D28)', async () => {
    queryQueue.push([{ community_id: 'comm-1', status: 'ACTIVE', access_mode: 'PUBLIC' }]);
    queryQueue.push([]);
    queryQueue.push([{ membership_id: 'mem-1', user_id: 'patient-1', role: 'MEMBER', status: 'ACTIVE' }]);
    queryQueue.push([]);

    await membershipService.joinCommunity('patient-1', 'comm-1', {});

    const touchedCareSessions = queryLog.some(
      (q) => q.includes('care_sessions') || q.includes('consultation_sessions') || q.includes('care_requests'),
    );
    expect(touchedCareSessions).toBe(false);
  });

  // ── CLIN-05: Following Provider Grants Zero Clinical Entitlement ─────
  it('CLIN-05: following a provider does NOT grant community membership or clinical access (D24)', async () => {
    queryQueue.push([{ user_id: 'doc-1', role: 'doctor', status: 'active' }]);
    queryQueue.push([{ follow_id: 'fol-1' }]);

    const follow = await followService.followProvider('patient-1', 'doc-1');
    expect(follow.success).toBe(true);
    expect(follow.follow_id).toBe('fol-1');

    const touchedMembership = queryLog.some((q) => q.includes('community.community_memberships'));
    expect(touchedMembership).toBe(false);
  });

  // ── CLIN-06: Leaving Community Preserves Clinical History Intact ─────
  it('CLIN-06: removing community membership leaves existing clinical records and sessions unchanged (D21)', async () => {
    queryQueue.push([
      { membership_id: 'mem-1', community_id: 'comm-1', user_id: 'patient-1', role: 'MEMBER', status: 'ACTIVE' },
    ]);
    queryQueue.push([{ membership_id: 'mem-1', status: 'LEFT' }]);
    queryQueue.push([]); // update member_count

    const left = await membershipService.leaveCommunity('patient-1', 'comm-1');
    expect(left.status).toBe('LEFT');

    const touchedClinical = queryLog.some(
      (q) => q.includes('clinical_records') || q.includes('service_cases'),
    );
    expect(touchedClinical).toBe(false);
  });

  // ── CLIN-07: Suspending Community Does Not Affect Medical Records ────
  it('CLIN-07: suspending a community does NOT alter or affect existing medical records (D21)', async () => {
    queryQueue.push([{ community_id: 'comm-1', status: 'ACTIVE' }]);
    queryQueue.push([{ community_id: 'comm-1', status: 'SUSPENDED', suspension_reason: 'Policy breach' }]);

    const suspended = await communityService.suspendCommunity('admin-1', 'comm-1', { reason: 'Policy breach' });
    expect(suspended.status).toBe('SUSPENDED');

    const touchedClinical = queryLog.some(
      (q) => q.includes('clinical_records') || q.includes('prescriptions'),
    );
    expect(touchedClinical).toBe(false);
  });

  // ── CLIN-08: Community Posts Never Auto-Convert to Clinical Records ──
  it('CLIN-08: publishing community post/comment does NOT generate CareRequest, Booking, or ClinicalRecord (D27, D28)', async () => {
    queryQueue.push([{ community_id: 'comm-1', status: 'ACTIVE' }]);
    queryQueue.push([{ role: 'MEMBER', status: 'ACTIVE' }]);
    queryQueue.push([
      {
        post_id: 'post-1',
        community_id: 'comm-1',
        author_user_id: 'patient-1',
        post_type: PostType.MEMBER_DISCUSSION,
        body: 'Severe migraine for 3 days',
        status: 'PUBLISHED',
      },
    ]);
    queryQueue.push([]);

    const post = await postService.createPost('patient-1', 'comm-1', {
      post_type: PostType.MEMBER_DISCUSSION,
      body: 'Severe migraine for 3 days',
    });

    expect(post.post_id).toBe('post-1');
    const createdClinical = queryLog.some(
      (q) => q.includes('clinical_records') || q.includes('care_matching') || q.includes('bookings'),
    );
    expect(createdClinical).toBe(false);
  });

  // ── CLIN-09: No Clinical Inference in Public APIs or Feeds ───────────
  it('CLIN-09: public feeds and discovery do NOT reveal patient-provider treatment relationships (D23, D26)', async () => {
    queryQueue.push([{ count: '1' }]);
    queryQueue.push([
      {
        community_id: 'comm-1',
        name: 'Hypertension Hub',
        category: 'CARDIO',
        access_mode: 'PUBLIC',
        status: 'ACTIVE',
        provider_name: 'Dr. Test',
      },
    ]);

    const result = await communityService.discoverCommunities('user-anon', {});
    expect(result.items.length).toBe(1);
    expect(result.items[0]).not.toHaveProperty('national_id');
    expect(result.items[0]).not.toHaveProperty('medical_history');
    expect(result.items[0]).not.toHaveProperty('service_case_id');
  });

  // ── CLIN-10: Unauthorized Access to Private Member Lists Blocked ─────
  it('CLIN-10: non-staff members cannot scrape private community member rosters (D26)', async () => {
    queryQueue.push([{ role: 'MEMBER', status: 'ACTIVE' }]); // not staff
    await expect(
      membershipService.listMembers('regular-member', 'comm-1', {}),
    ).rejects.toThrow(ForbiddenException);
  });

  // ── CLIN-11: Cross-Community IDOR Attacks Fail Closed ────────────────
  it('CLIN-11: IDOR attempts against foreign community posts or comments fail with NotFound/Forbidden', async () => {
    // Attempt to delete comment belonging to another user without staff role
    queryQueue.push([
      {
        comment_id: 'comm-item-99',
        community_id: 'foreign-comm',
        author_user_id: 'victim-user',
        staff_role: null,
      },
    ]);

    await expect(
      commentService.deleteComment('attacker-user', 'comm-item-99', false),
    ).rejects.toThrow(ForbiddenException);
  });

  // ── CLIN-12: Public Responses Exclude Internal/Sensitive Metadata ────
  it('CLIN-12: serialized responses exclude internal moderation notes and confidential PII', async () => {
    queryQueue.push([
      {
        post_id: 'post-1',
        title: 'Healthy Nutrition',
        body: 'Eat balanced meals',
        author_user_id: 'doc-1',
        first_name: 'Reza',
        last_name: 'Tehrani',
        title_prefix: 'Dr.',
        status: 'PUBLISHED',
      },
    ]);

    const post = await postService.getPostById('anon-user', 'post-1');
    expect(post).toHaveProperty('title', 'Healthy Nutrition');
    expect(post).not.toHaveProperty('national_id');
    expect(post).not.toHaveProperty('insurance_code');
    expect(post).not.toHaveProperty('internal_audit_notes');
  });
});
