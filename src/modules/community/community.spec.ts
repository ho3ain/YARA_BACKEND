import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { ConflictException, ForbiddenException } from '@nestjs/common';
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
  ModerationActionType,
  ReportTargetType,
} from './constants/community.constants';

describe('Phase 6 — Community Domain Unit Tests', () => {
  let communityService: CommunityService;
  let membershipService: CommunityMembershipService;
  let followService: ProviderFollowService;
  let postService: CommunityPostService;
  let commentService: CommunityCommentService;
  let reportService: CommunityReportService;
  let moderationService: CommunityModerationService;

  let queryQueue: any[] = [];

  const mockQuery = jest.fn(async (sql: string) => {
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

  describe('Community Lifecycle & D25 Invariant', () => {
    it('creates community with slug and OWNER membership', async () => {
      // 1. user check
      queryQueue.push([{ user_id: 'p-1', role: 'doctor', status: 'active' }]);
      // 2. existing community check (empty)
      queryQueue.push([]);
      // 3. slug collision check (none)
      queryQueue.push([]);
      // 4. insert community
      queryQueue.push([
        { community_id: 'c-1', name: 'Heart Health', slug: 'heart-health', status: 'PENDING_REVIEW' },
      ]);
      // 5. insert membership
      queryQueue.push([]);

      const result = await communityService.createCommunity('p-1', {
        name: 'Heart Health',
        category: 'CARDIOLOGY',
      });

      expect(result.community_id).toBe('c-1');
      const touchedNotifications = mockQuery.mock.calls.some(([sql]) => typeof sql === 'string' && sql.includes('notification.notifications'));
      expect(touchedNotifications).toBe(true);
      expect(mockAudit.log).toHaveBeenCalledWith(
        expect.objectContaining({ entityType: 'COMMUNITY', action: 'COMMUNITY_CREATED' }),
      );
    });

    it('rejects creation if provider already has an active community (D25)', async () => {
      // 1. user check
      queryQueue.push([{ user_id: 'p-1', role: 'doctor', status: 'active' }]);
      // 2. existing active community
      queryQueue.push([{ community_id: 'c-1', status: 'ACTIVE' }]);

      await expect(
        communityService.createCommunity('p-1', { name: 'Second Community' }),
      ).rejects.toThrow(ConflictException);
    });

    it('reviews and approves community to ACTIVE', async () => {
      // 1. existing check
      queryQueue.push([{ community_id: 'c-1', provider_user_id: 'p-1', status: 'PENDING_REVIEW' }]);
      // 2. update community
      queryQueue.push([{ community_id: 'c-1', status: 'ACTIVE' }]);

      const result = await communityService.reviewCommunity('admin-1', 'c-1', { decision: 'APPROVE' });
      expect(result.status).toBe('ACTIVE');
    });

    it('suspends and restores community (Admin only)', async () => {
      // 1. suspend existing check
      queryQueue.push([{ community_id: 'c-1', provider_user_id: 'p-1', status: 'ACTIVE' }]);
      // 2. update suspended
      queryQueue.push([{ community_id: 'c-1', status: 'SUSPENDED' }]);

      const suspended = await communityService.suspendCommunity('admin-1', 'c-1', { reason: 'Misconduct' });
      expect(suspended.status).toBe('SUSPENDED');

      // 3. restore existing check
      queryQueue.push([{ community_id: 'c-1', provider_user_id: 'p-1', status: 'SUSPENDED' }]);
      // 4. update restored
      queryQueue.push([{ community_id: 'c-1', status: 'ACTIVE' }]);

      const restored = await communityService.restoreCommunity('admin-1', 'c-1');
      expect(restored.status).toBe('ACTIVE');
    });
  });

  describe('Membership & Roles', () => {
    it('direct joins active public community', async () => {
      // 1. community check
      queryQueue.push([{ community_id: 'c-1', status: 'ACTIVE', access_mode: 'PUBLIC' }]);
      // 2. existing membership check
      queryQueue.push([]);
      // 3. upsert membership
      queryQueue.push([{ membership_id: 'm-1', role: 'MEMBER', status: 'ACTIVE' }]);
      // 4. increment member count
      queryQueue.push([]);

      const result = await membershipService.joinCommunity('u-1', 'c-1', {});
      expect(result.status).toBe('ACTIVE');
    });

    it('requests approval for APPROVAL_REQUIRED community', async () => {
      // 1. community check
      queryQueue.push([
        { community_id: 'c-1', provider_user_id: 'p-1', status: 'ACTIVE', access_mode: 'APPROVAL_REQUIRED' },
      ]);
      // 2. existing membership check
      queryQueue.push([]);
      // 3. upsert pending membership
      queryQueue.push([{ membership_id: 'm-1', role: 'MEMBER', status: 'PENDING_APPROVAL' }]);

      const result = await membershipService.joinCommunity('u-1', 'c-1', {});
      expect(result.status).toBe('PENDING_APPROVAL');
    });

    it('prevents banned member from joining', async () => {
      // 1. community check
      queryQueue.push([{ community_id: 'c-1', status: 'ACTIVE', access_mode: 'PUBLIC' }]);
      // 2. existing membership is BANNED
      queryQueue.push([{ status: 'BANNED' }]);

      await expect(
        membershipService.joinCommunity('u-1', 'c-1', {}),
      ).rejects.toThrow(ForbiddenException);
    });

    it('forbids non-staff from accessing member list (D26)', async () => {
      // staff check returns MEMBER (not OWNER or MODERATOR)
      queryQueue.push([{ role: 'MEMBER', status: 'ACTIVE' }]);

      await expect(
        membershipService.listMembers('u-1', 'c-1', {}),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Posts, Revisions, and Permissions', () => {
    it('allows active member to post discussion', async () => {
      // 1. community check
      queryQueue.push([{ community_id: 'c-1', status: 'ACTIVE' }]);
      // 2. membership check
      queryQueue.push([{ role: 'MEMBER', status: 'ACTIVE' }]);
      // 3. insert post
      queryQueue.push([
        { post_id: 'p-1', post_type: 'MEMBER_DISCUSSION', body: 'Question?', status: 'PUBLISHED' },
      ]);
      // 4. update post count
      queryQueue.push([]);

      const post = await postService.createPost('u-1', 'c-1', {
        post_type: PostType.MEMBER_DISCUSSION,
        body: 'Question?',
      });

      expect(post.post_id).toBe('p-1');
    });

    it('prevents regular member from publishing ANNOUNCEMENT', async () => {
      // 1. community check
      queryQueue.push([{ community_id: 'c-1', status: 'ACTIVE' }]);
      // 2. membership check
      queryQueue.push([{ role: 'MEMBER', status: 'ACTIVE' }]);

      await expect(
        postService.createPost('u-1', 'c-1', {
          post_type: PostType.ANNOUNCEMENT,
          body: 'Doctor announcement',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('records edit revision on post update', async () => {
      // 1. existing check
      queryQueue.push([
        { post_id: 'p-1', author_user_id: 'u-1', title: 'Old Title', body: 'Old Body', status: 'PUBLISHED' },
      ]);
      // 2. insert revision
      queryQueue.push([]);
      // 3. update post
      queryQueue.push([
        { post_id: 'p-1', title: 'New Title', body: 'New Body', status: 'PUBLISHED' },
      ]);

      const updated = await postService.updatePost('u-1', 'p-1', {
        title: 'New Title',
        body: 'New Body',
        edit_summary: 'Typo fix',
      });

      expect(updated.title).toBe('New Title');
    });
  });

  describe('Comments & Depth Control', () => {
    it('creates nested comment with depth boundary', async () => {
      // 1. get post
      queryQueue.push([
        { post_id: 'p-1', community_id: 'c-1', author_user_id: 'p-1', is_comments_locked: false, status: 'PUBLISHED' },
      ]);
      // 2. check membership
      queryQueue.push([{ role: 'MEMBER' }]);
      // 3. get parent comment
      queryQueue.push([{ comment_id: 'c-parent', depth: 2, status: 'PUBLISHED', is_locked: false }]);
      // 4. insert comment
      queryQueue.push([{ comment_id: 'c-reply', depth: 3, body: 'Nested reply' }]);
      // 5. update post comments count
      queryQueue.push([]);
      // 6. update parent comment replies count
      queryQueue.push([]);

      const comment = await commentService.createComment('u-1', 'p-1', {
        parent_comment_id: 'c-parent',
        body: 'Nested reply',
      });

      expect(comment.comment_id).toBe('c-reply');
    });

    it('blocks commenting when comments are locked', async () => {
      // 1. get post
      queryQueue.push([
        { post_id: 'p-1', community_id: 'c-1', is_comments_locked: true, status: 'PUBLISHED' },
      ]);

      await expect(
        commentService.createComment('u-1', 'p-1', { body: 'New comment' }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Reporting, Moderation & Appeals', () => {
    it('submits content violation report', async () => {
      // 1. community check
      queryQueue.push([{ community_id: 'c-1' }]);
      // 2. insert report
      queryQueue.push([
        { report_id: 'rep-1', violation_category: 'HEALTH_MISINFORMATION', status: 'SUBMITTED' },
      ]);

      const report = await reportService.submitReport('u-1', 'c-1', {
        target_type: ReportTargetType.POST,
        target_id: '00000000-0000-0000-0000-000000000001',
        violation_category: 'HEALTH_MISINFORMATION' as any,
      });

      expect(report.report_id).toBe('rep-1');
    });

    it('moderator removes violating post with audit', async () => {
      // 1. staff role check
      queryQueue.push([{ role: 'MODERATOR' }]);
      // 2. get post
      queryQueue.push([{ post_id: 'p-1', author_user_id: 'u-bad', status: 'PUBLISHED' }]);
      // 3. update post status
      queryQueue.push([]);
      // 4. insert action
      queryQueue.push([
        { action_id: 'act-1', action_type: 'REMOVE_CONTENT', target_id: 'p-1' },
      ]);

      const action = await moderationService.executeAction('mod-1', 'c-1', {
        target_type: ReportTargetType.POST,
        target_id: 'p-1',
        action_type: ModerationActionType.REMOVE_CONTENT,
        reason: 'Violates clinical accuracy',
      });

      expect(action.action_id).toBe('act-1');
      expect(mockAudit.log).toHaveBeenCalledWith(
        expect.objectContaining({ entityType: 'COMMUNITY_MODERATION', action: 'REMOVE_CONTENT' }),
      );
    });

    it('submits and reviews moderation appeal (roll back state if accepted)', async () => {
      // 1. get action
      queryQueue.push([{ action_id: 'act-1', community_id: 'c-1' }]);
      // 2. check existing appeal (none)
      queryQueue.push([]);
      // 3. insert appeal
      queryQueue.push([{ appeal_id: 'app-1', status: 'SUBMITTED' }]);

      const appeal = await moderationService.submitAppeal('u-bad', 'act-1', {
        reason: 'Legitimate medical source cited',
      });
      expect(appeal.appeal_id).toBe('app-1');

      // 4. get appeal + action for review
      queryQueue.push([
        { appeal_id: 'app-1', community_id: 'c-1', target_type: 'POST', target_id: 'p-1' },
      ]);
      // 5. update appeal status
      queryQueue.push([{ appeal_id: 'app-1', status: 'ACCEPTED' }]);
      // 6. rollback post status
      queryQueue.push([]);

      const reviewed = await moderationService.reviewAppeal('admin-1', 'app-1', {
        decision: 'ACCEPTED',
        decision_reason: 'Source verified',
      });
      expect(reviewed.status).toBe('ACCEPTED');
    });
  });
});
