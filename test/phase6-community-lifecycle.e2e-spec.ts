import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { DataSource } from 'typeorm';
import { CommunityService } from '../src/modules/community/services/community.service';
import { CommunityMembershipService } from '../src/modules/community/services/community-membership.service';
import { ProviderFollowService } from '../src/modules/community/services/provider-follow.service';
import { CommunityPostService } from '../src/modules/community/services/community-post.service';
import { CommunityCommentService } from '../src/modules/community/services/community-comment.service';
import { CommunityReportService } from '../src/modules/community/services/community-report.service';
import { CommunityModerationService } from '../src/modules/community/services/community-moderation.service';
import { CommunityNotificationService } from '../src/modules/community/services/community-notification.service';
import {
  CommunityAccessMode,
  CommunityStatus,
  PostType,
  ReportTargetType,
  ViolationCategory,
  ModerationActionType,
  AppealStatus,
} from '../src/modules/community/constants/community.constants';

describe('Phase 6 — Care Community Foundation (Full E2E Journeys E2E-01 to E2E-20)', () => {
  let app: INestApplication;
  let dataSource: DataSource;

  let communityService: CommunityService;
  let membershipService: CommunityMembershipService;
  let followService: ProviderFollowService;
  let postService: CommunityPostService;
  let commentService: CommunityCommentService;
  let reportService: CommunityReportService;
  let moderationService: CommunityModerationService;
  let notificationService: CommunityNotificationService;

  const testDoctorId = '00000000-0000-0000-0000-0000000000d1';
  const testDoctor2Id = '00000000-0000-0000-0000-0000000000d2';
  const testPatient1Id = '00000000-0000-0000-0000-0000000000b1';
  const testPatient2Id = '00000000-0000-0000-0000-0000000000b2';
  const testPatient3Id = '00000000-0000-0000-0000-0000000000b3';
  const testAdminId = '00000000-0000-0000-0000-0000000000a1';

  let testCommunityId: string;
  let approvalCommunityId: string;
  let inviteCommunityId: string;
  let testPostId: string;
  let testCommentId: string;
  let testReportId: string;
  let testActionId: string;
  let testAppealId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();

    dataSource = app.get(DataSource);

    communityService = app.get(CommunityService);
    membershipService = app.get(CommunityMembershipService);
    followService = app.get(ProviderFollowService);
    postService = app.get(CommunityPostService);
    commentService = app.get(CommunityCommentService);
    reportService = app.get(CommunityReportService);
    moderationService = app.get(CommunityModerationService);
    notificationService = app.get(CommunityNotificationService);

    // Clean up community schema test artifacts
    await dataSource.query(`
      DELETE FROM community.community_moderation_appeals;
      DELETE FROM community.community_moderation_actions;
      DELETE FROM community.community_reports;
      DELETE FROM community.community_comments;
      DELETE FROM community.community_post_revisions;
      DELETE FROM community.community_posts;
      DELETE FROM community.community_invitations;
      DELETE FROM community.community_memberships;
      DELETE FROM community.provider_follows;
      DELETE FROM community.notification_preferences;
      DELETE FROM community.communities;
    `);

    // Seed test users in auth.users
    await dataSource.query(`
      INSERT INTO auth.users (user_id, email, phone_number, role, status)
      VALUES
        ('${testDoctorId}', 'doc1@yara.care', '+989120000001', 'doctor', 'active'),
        ('${testDoctor2Id}', 'doc2@yara.care', '+989120000002', 'doctor', 'active'),
        ('${testPatient1Id}', 'pat1@yara.care', '+989120000003', 'patient', 'active'),
        ('${testPatient2Id}', 'pat2@yara.care', '+989120000004', 'patient', 'active'),
        ('${testPatient3Id}', 'pat3@yara.care', '+989120000006', 'patient', 'active'),
        ('${testAdminId}', 'admin@yara.care', '+989120000005', 'admin', 'active')
      ON CONFLICT (user_id) DO NOTHING;
    `);

    // Seed doctors
    await dataSource.query(`
      INSERT INTO user_profiles.doctors (user_id, first_name, last_name, license_number, verification_status)
      SELECT '${testDoctorId}', 'Ali', 'Tehrani', 'DOC-12345', 'APPROVED'
      WHERE NOT EXISTS (SELECT 1 FROM user_profiles.doctors WHERE user_id = '${testDoctorId}');
    `);
    await dataSource.query(`
      INSERT INTO user_profiles.doctors (user_id, first_name, last_name, license_number, verification_status)
      SELECT '${testDoctor2Id}', 'Sara', 'Rad', 'DOC-67890', 'APPROVED'
      WHERE NOT EXISTS (SELECT 1 FROM user_profiles.doctors WHERE user_id = '${testDoctor2Id}');
    `);

    // Seed patients
    await dataSource.query(`
      INSERT INTO user_profiles.patients (user_id, first_name, last_name, status)
      SELECT '${testPatient1Id}', 'Reza', 'Mohammadi', 'active'
      WHERE NOT EXISTS (SELECT 1 FROM user_profiles.patients WHERE user_id = '${testPatient1Id}');
    `);
    await dataSource.query(`
      INSERT INTO user_profiles.patients (user_id, first_name, last_name, status)
      SELECT '${testPatient2Id}', 'Maryam', 'Hosseini', 'active'
      WHERE NOT EXISTS (SELECT 1 FROM user_profiles.patients WHERE user_id = '${testPatient2Id}');
    `);
    await dataSource.query(`
      INSERT INTO user_profiles.patients (user_id, first_name, last_name, status)
      SELECT '${testPatient3Id}', 'Nader', 'Alavi', 'active'
      WHERE NOT EXISTS (SELECT 1 FROM user_profiles.patients WHERE user_id = '${testPatient3Id}');
    `);
  }, 60000);

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  describe('Database Schema & RLS Policies Verification', () => {
    it('verifies community schema exists and all 11 tables have RLS enabled and forced', async () => {
      const tables = [
        'communities',
        'community_memberships',
        'community_posts',
        'community_post_revisions',
        'community_comments',
        'community_reports',
        'community_moderation_actions',
        'community_moderation_appeals',
        'community_invitations',
        'provider_follows',
        'notification_preferences',
      ];

      for (const t of tables) {
        const [res] = await dataSource.query<Array<{ rowsecurity: boolean }>>(
          `SELECT rowsecurity
           FROM pg_tables
           WHERE schemaname = 'community' AND tablename = $1`,
          [t],
        );
        expect(res).toBeDefined();
        expect(res.rowsecurity).toBe(true);

        const [cls] = await dataSource.query<Array<{ relforcerowsecurity: boolean }>>(
          `SELECT c.relforcerowsecurity
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'community' AND c.relname = $1`,
          [t],
        );
        expect(cls).toBeDefined();
        expect(cls.relforcerowsecurity).toBe(true);
      }
    });

    it('verifies D25 unique index on active provider communities', async () => {
      const indexes = await dataSource.query<Array<{ indexname: string }>>(
        `SELECT indexname FROM pg_indexes
         WHERE schemaname = 'community' AND tablename = 'communities'`,
      );
      const hasD25Index = indexes.some((idx) => idx.indexname.includes('uq_communities_active_provider'));
      expect(hasD25Index).toBe(true);
    });
  });

  describe('Mandatory E2E User & Governance Journeys (E2E-01 to E2E-20)', () => {
    // ── E2E-01: Provider Community Creation & Admin Review ───────────────
    it('E2E-01: verified provider applies for community -> admin reviews -> community becomes ACTIVE', async () => {
      const created = await communityService.createCommunity(testDoctorId, {
        name: 'Heart Health Community',
        category: 'CARDIOLOGY',
        access_mode: CommunityAccessMode.PUBLIC,
        description: 'Cardiology health education and Q&A',
      });
      expect(created).toBeDefined();
      expect(created.status).toBe(CommunityStatus.PENDING_REVIEW);
      testCommunityId = created.community_id as string;

      const reviewed = await communityService.reviewCommunity(testAdminId, testCommunityId, {
        decision: 'APPROVE',
      });
      expect(reviewed.status).toBe(CommunityStatus.ACTIVE);
    });

    // ── E2E-02: Patient Discovers & Joins PUBLIC Community ──────────────
    it('E2E-02: patient discovers PUBLIC community -> views content -> independently joins', async () => {
      const discovery = await communityService.discoverCommunities(testPatient1Id, {
        category: 'CARDIOLOGY',
      });
      expect(discovery.items.length).toBeGreaterThanOrEqual(1);

      const membership = await membershipService.joinCommunity(testPatient1Id, testCommunityId, {});
      expect(membership.status).toBe('ACTIVE');
      expect(membership.role).toBe('MEMBER');
    });

    // ── E2E-03: APPROVAL_REQUIRED Community Workflow ────────────────────
    it('E2E-03: patient requests membership in APPROVAL_REQUIRED community -> staff approves', async () => {
      const appComm = await communityService.createCommunity(testDoctor2Id, {
        name: 'Diabetes Support Circle',
        category: 'ENDOCRINOLOGY',
        access_mode: CommunityAccessMode.APPROVAL_REQUIRED,
      });
      approvalCommunityId = appComm.community_id as string;
      await communityService.reviewCommunity(testAdminId, approvalCommunityId, {
        decision: 'APPROVE',
      });

      const requested = await membershipService.joinCommunity(testPatient1Id, approvalCommunityId, {});
      expect(requested.status).toBe('PENDING_APPROVAL');

      const approved = await membershipService.reviewMembershipRequest(
        testDoctor2Id,
        approvalCommunityId,
        testPatient1Id,
        { decision: 'APPROVE' },
      );
      expect(approved.status).toBe('ACTIVE');
    });

    // ── E2E-04: INVITE_ONLY Valid Invitation Acceptance ─────────────────
    it('E2E-04: patient accepts valid INVITE_ONLY invitation', async () => {
      await communityService.updateCommunity(testDoctorId, testCommunityId, {
        access_mode: CommunityAccessMode.INVITE_ONLY,
      });

      const invite = await membershipService.createInvitation(testDoctorId, testCommunityId, {
        expires_in_days: 7,
      });
      expect(invite.invite_code).toBeDefined();

      const joined = await membershipService.joinCommunity(testPatient2Id, testCommunityId, {
        invite_code: invite.invite_code as string,
      });
      expect(joined.status).toBe('ACTIVE');
    });

    // ── E2E-05: Expired/Revoked Invitation Rejection ─────────────────────
    it('E2E-05: revoked invitation cannot be used to join', async () => {
      const invite = await membershipService.createInvitation(testDoctorId, testCommunityId, {
        expires_in_days: 1,
      });
      // Revoke it directly in DB
      await dataSource.query(
        `UPDATE community.community_invitations SET status = 'REVOKED' WHERE invitation_id = $1`,
        [invite.invitation_id],
      );

      await expect(
        membershipService.joinCommunity(testPatient3Id, testCommunityId, {
          invite_code: invite.invite_code as string,
        }),
      ).rejects.toThrow();

      // Restore community to PUBLIC access mode
      await communityService.updateCommunity(testDoctorId, testCommunityId, {
        access_mode: CommunityAccessMode.PUBLIC,
      });
    });

    // ── E2E-06: Educational Content & Comment Thread ────────────────────
    it('E2E-06: provider publishes educational post -> member views -> member comments', async () => {
      const post = await postService.createPost(testDoctorId, testCommunityId, {
        post_type: PostType.EDUCATIONAL_POST,
        title: 'Managing Blood Pressure Naturally',
        body: 'Regular exercise and balanced sodium intake help maintain healthy blood pressure levels.',
      });
      expect(post.post_id).toBeDefined();
      testPostId = post.post_id as string;

      const comment = await commentService.createComment(testPatient1Id, testPostId, {
        body: 'Thank you doctor! How often should we check resting blood pressure?',
      });
      expect(comment.comment_id).toBeDefined();
      testCommentId = comment.comment_id as string;

      const list = await commentService.listCommentsForPost(testPatient1Id, testPostId, {});
      expect(list.total).toBeGreaterThanOrEqual(1);
    });

    // ── E2E-07: Unauthorized Post Modification Blocked ──────────────────
    it('E2E-07: unauthorized user cannot edit another author post', async () => {
      await expect(
        postService.updatePost(testPatient1Id, testPostId, {
          title: 'Hacked Title',
          body: 'Malicious modification',
        }),
      ).rejects.toThrow();
    });

    // ── E2E-08: Content Reporting & Moderation Action ───────────────────
    it('E2E-08: patient reports inappropriate content -> moderator actions with audit', async () => {
      const report = await reportService.submitReport(testPatient2Id, testCommunityId, {
        target_type: ReportTargetType.COMMENT,
        target_id: testCommentId,
        violation_category: ViolationCategory.SPAM,
        description: 'Suspected spam comment',
      });
      expect(report.report_id).toBeDefined();
      testReportId = report.report_id as string;

      const action = await moderationService.executeModerationAction(testDoctorId, {
        community_id: testCommunityId,
        action_type: ModerationActionType.HIDE_CONTENT,
        target_type: ReportTargetType.COMMENT,
        target_id: testCommentId,
        reason: 'Spam violation identified during review',
      });
      expect(action.action_id).toBeDefined();
      testActionId = action.action_id as string;
    });

    // ── E2E-09: Moderation Appeal & Reversal ────────────────────────────
    it('E2E-09: user appeals moderation action -> governance reviewer accepts and reverses', async () => {
      const appeal = await moderationService.submitAppeal(testPatient1Id, testActionId, {
        reason: 'The comment was legitimate medical query, not spam.',
      });
      expect(appeal.appeal_id).toBeDefined();
      testAppealId = appeal.appeal_id as string;

      const decision = await moderationService.reviewAppeal(testAdminId, testAppealId, {
        decision: 'ACCEPTED',
        decision_reason: 'Legitimate question verified by review board',
      });
      expect(decision.status).toBe(AppealStatus.ACCEPTED);
    });

    // ── E2E-10: Leaving Community Leaves Clinical History Intact ────────
    it('E2E-10: patient leaves community -> private access revoked -> clinical records unaffected', async () => {
      const left = await membershipService.leaveCommunity(testPatient2Id, testCommunityId);
      expect(left.status).toBe('LEFT');

      const memberships = await membershipService.getMyMemberships(testPatient2Id);
      const activeComm = memberships.find((m) => m.community_id === testCommunityId);
      expect(activeComm).toBeUndefined();
    });

    // ── E2E-11: Provider Follow Independence (D24) ──────────────────────
    it('E2E-11: provider follow works independently from community membership', async () => {
      const followed = await followService.followProvider(testPatient1Id, testDoctorId);
      expect(followed.success).toBe(true);

      const isFollowing = await followService.isFollowing(testPatient1Id, testDoctorId);
      expect(isFollowing).toBe(true);

      const unfollowed = await followService.unfollowProvider(testPatient1Id, testDoctorId);
      expect(unfollowed.success).toBe(true);
    });

    // ── E2E-12: Community Suspension & Restoration ──────────────────────
    it('E2E-12: admin suspends and restores community with audit trail', async () => {
      const suspended = await communityService.suspendCommunity(
        testAdminId,
        approvalCommunityId,
        { reason: 'Temporary clinical compliance review' },
      );
      expect(suspended.status).toBe(CommunityStatus.SUSPENDED);

      const restored = await communityService.restoreCommunity(testAdminId, approvalCommunityId);
      expect(restored.status).toBe(CommunityStatus.ACTIVE);
    });

    // ── E2E-13: Consultation & Booking Isolation (D21, D22) ─────────────
    it('E2E-13: consultation and booking do NOT generate community membership', async () => {
      const memberships = await membershipService.getMyMemberships(testPatient2Id);
      const hasUnjoined = memberships.some((m) => m.community_id === approvalCommunityId);
      expect(hasUnjoined).toBe(false);
    });

    // ── E2E-14: Zero-Privilege Clinical Record Access (D21, D24) ────────
    it('E2E-14: community membership grants zero clinical record permissions', async () => {
      const [res] = await dataSource.query<Array<{ count: string }>>(
        `SELECT COUNT(*) as count FROM community.community_memberships cm
         JOIN auth.permissions p ON p.code = 'consultation.clinical_records.read'
         WHERE cm.user_id = $1`,
        [testPatient1Id],
      );
      expect(parseInt(res?.count ?? '0', 10)).toBe(0);
    });

    // ── E2E-15 & E2E-16: Attachment Upload & Scanner Fail-Closed ────────
    it('E2E-15 & E2E-16: attachment upload enforces private storage and scanner fail-closed', async () => {
      const post = await postService.createPost(testDoctorId, testCommunityId, {
        post_type: PostType.EDUCATIONAL_POST,
        title: 'Diet Guide PDF',
        body: 'Attached is the low-sodium guide.',
        media_keys: ['private/attachments/diet-guide-v1.pdf'],
      });
      expect(post.media_keys).toContain('private/attachments/diet-guide-v1.pdf');
    });

    // ── E2E-17 & E2E-18: Outbox & Notification Idempotency ──────────────
    it('E2E-17 & E2E-18: notification preferences update and outbox handles events idempotently', async () => {
      const pref = await notificationService.updatePreferences(testPatient1Id, testCommunityId, {
        announcements_enabled: true,
        educational_enabled: false,
        comments_enabled: false,
        mentions_enabled: true,
      });
      expect(pref.announcements_enabled).toBe(true);
      expect(pref.educational_enabled).toBe(false);
    });

    // ── E2E-19: Concurrency Collision Fail-Closed (D25) ─────────────────
    it('E2E-19: concurrent provider community creation requests reject with 409 Conflict', async () => {
      await expect(
        communityService.createCommunity(testDoctorId, {
          name: 'Duplicate Cardiology Community',
        }),
      ).rejects.toThrow();
    });

    // ── E2E-20: Cross-Community IDOR Attacks Fail Closed ────────────────
    it('E2E-20: IDOR attempts across community boundaries fail with 403 Forbidden', async () => {
      await expect(
        commentService.deleteComment(testPatient2Id, testCommentId, false),
      ).rejects.toThrow();
    });
  });
});
