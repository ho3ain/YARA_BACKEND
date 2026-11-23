export const COMMUNITY_RLS_CONTEXT = 'community-ops';

export enum CommunityAccessMode {
  PUBLIC = 'PUBLIC',
  APPROVAL_REQUIRED = 'APPROVAL_REQUIRED',
  INVITE_ONLY = 'INVITE_ONLY',
}

export enum CommunityStatus {
  DRAFT = 'DRAFT',
  PENDING_REVIEW = 'PENDING_REVIEW',
  ACTIVE = 'ACTIVE',
  PAUSED = 'PAUSED',
  SUSPENDED = 'SUSPENDED',
  ARCHIVED = 'ARCHIVED',
}

export enum MembershipRole {
  OWNER = 'OWNER',
  MODERATOR = 'MODERATOR',
  MEMBER = 'MEMBER',
}

export enum MembershipStatus {
  INVITED = 'INVITED',
  PENDING_APPROVAL = 'PENDING_APPROVAL',
  ACTIVE = 'ACTIVE',
  LEFT = 'LEFT',
  REMOVED = 'REMOVED',
  BANNED = 'BANNED',
  EXPIRED = 'EXPIRED',
}

export enum MembershipJoinSource {
  DIRECT = 'DIRECT',
  INVITATION = 'INVITATION',
  APPROVAL_REQUEST = 'APPROVAL_REQUEST',
  OWNER_CREATION = 'OWNER_CREATION',
}

export enum PostType {
  ARTICLE = 'ARTICLE',
  POST = 'POST',
  IMAGE = 'IMAGE',
  POLL = 'POLL',
  ANNOUNCEMENT = 'ANNOUNCEMENT',
  EDUCATIONAL_POST = 'EDUCATIONAL_POST',
  COMMUNITY_QA = 'COMMUNITY_QA',
  MEMBER_DISCUSSION = 'MEMBER_DISCUSSION',
}

export enum PostStatus {
  DRAFT = 'DRAFT',
  PENDING_APPROVAL = 'PENDING_APPROVAL',
  PUBLISHED = 'PUBLISHED',
  HIDDEN = 'HIDDEN',
  REMOVED = 'REMOVED',
  ARCHIVED = 'ARCHIVED',
}

export enum CommentStatus {
  PUBLISHED = 'PUBLISHED',
  HIDDEN = 'HIDDEN',
  REMOVED = 'REMOVED',
}

export enum EmojiReactionType {
  CLAP = 'CLAP',
  INSIGHT = 'INSIGHT',
  HEART = 'HEART',
}

export enum ScientificReviewStatus {
  NOT_REVIEWED = 'NOT_REVIEWED',
  IN_PROGRESS = 'IN_PROGRESS',
  COMPLETED = 'COMPLETED',
  REVISED_PENDING_REVIEW = 'REVISED_PENDING_REVIEW',
  REJECTED = 'REJECTED',
}

export enum SuggestionStatus {
  PENDING = 'PENDING',
  ACCEPTED = 'ACCEPTED',
  REJECTED = 'REJECTED',
}

export enum ReviewerQualificationStatus {
  NOT_APPLIED = 'NOT_APPLIED',
  PENDING_APPROVAL = 'PENDING_APPROVAL',
  QUALIFIED = 'QUALIFIED',
  REVOKED = 'REVOKED',
  SUSPENDED = 'SUSPENDED',
}

export enum PublicationPolicyMode {
  DIRECT_PUBLISHING = 'DIRECT_PUBLISHING',
  MANDATORY_PRE_APPROVAL = 'MANDATORY_PRE_APPROVAL',
}

export enum EvidenceType {
  CLINICAL_GUIDELINE = 'CLINICAL_GUIDELINE',
  SYSTEMATIC_REVIEW = 'SYSTEMATIC_REVIEW',
  META_ANALYSIS = 'META_ANALYSIS',
  RCT = 'RCT',
  OBSERVATIONAL_STUDY = 'OBSERVATIONAL_STUDY',
  REVIEW_ARTICLE = 'REVIEW_ARTICLE',
  OFFICIAL_HEALTH_ORG = 'OFFICIAL_HEALTH_ORG',
  OTHER = 'OTHER',
}

export enum ReportTargetType {
  POST = 'POST',
  COMMENT = 'COMMENT',
  COMMUNITY = 'COMMUNITY',
  MEMBER = 'MEMBER',
}

export enum ViolationCategory {
  HARASSMENT = 'HARASSMENT',
  THREATS = 'THREATS',
  PRIVACY_VIOLATION = 'PRIVACY_VIOLATION',
  HEALTH_MISINFORMATION = 'HEALTH_MISINFORMATION',
  IMPERSONATION = 'IMPERSONATION',
  SPAM = 'SPAM',
  FRAUD = 'FRAUD',
  INAPPROPRIATE = 'INAPPROPRIATE',
  RULES_VIOLATION = 'RULES_VIOLATION',
  OTHER = 'OTHER',
}

export enum ReportStatus {
  SUBMITTED = 'SUBMITTED',
  TRIAGED = 'TRIAGED',
  UNDER_REVIEW = 'UNDER_REVIEW',
  ACTIONED = 'ACTIONED',
  REJECTED = 'REJECTED',
  CLOSED = 'CLOSED',
}

export enum ModerationActionType {
  WARNING = 'WARNING',
  HIDE_CONTENT = 'HIDE_CONTENT',
  REMOVE_CONTENT = 'REMOVE_CONTENT',
  LOCK_COMMENTS = 'LOCK_COMMENTS',
  RESTRICT_MEMBER = 'RESTRICT_MEMBER',
  SUSPEND_MEMBER = 'SUSPEND_MEMBER',
  BAN_MEMBER = 'BAN_MEMBER',
  SUSPEND_COMMUNITY = 'SUSPEND_COMMUNITY',
  RESTORE_CONTENT = 'RESTORE_CONTENT',
  RESTORE_MEMBER = 'RESTORE_MEMBER',
  RESTORE_COMMUNITY = 'RESTORE_COMMUNITY',
}

export enum AppealStatus {
  SUBMITTED = 'SUBMITTED',
  UNDER_REVIEW = 'UNDER_REVIEW',
  ACCEPTED = 'ACCEPTED',
  REJECTED = 'REJECTED',
}

export enum InvitationStatus {
  PENDING = 'PENDING',
  ACCEPTED = 'ACCEPTED',
  DECLINED = 'DECLINED',
  REVOKED = 'REVOKED',
  EXPIRED = 'EXPIRED',
}

export function unwrapRow<T = Record<string, unknown>>(result: unknown): T | null {
  if (!result) return null;
  if (Array.isArray(result)) {
    if (result.length === 0) return null;
    const first = result[0];
    if (Array.isArray(first)) {
      return (first[0] as T) ?? null;
    }
    return (first as T) ?? null;
  }
  return (result as T) ?? null;
}

export function unwrapRows<T = Record<string, unknown>>(result: unknown): T[] {
  if (!result) return [];
  if (Array.isArray(result)) {
    if (result.length === 0) return [];
    const first = result[0];
    if (Array.isArray(first)) {
      return first as T[];
    }
    return result as T[];
  }
  return [result as T];
}

export const COMMUNITY_EVENTS = {
  COMMUNITY_CREATED: 'community.created',
  COMMUNITY_SUBMITTED_FOR_REVIEW: 'community.submitted_for_review',
  COMMUNITY_APPROVED: 'community.approved',
  COMMUNITY_REJECTED: 'community.rejected',
  COMMUNITY_ACTIVATED: 'community.activated',
  COMMUNITY_PAUSED: 'community.paused',
  COMMUNITY_SUSPENDED: 'community.suspended',
  COMMUNITY_RESTORED: 'community.restored',
  COMMUNITY_ARCHIVED: 'community.archived',

  MEMBERSHIP_REQUESTED: 'membership.requested',
  MEMBERSHIP_APPROVED: 'membership.approved',
  MEMBERSHIP_REJECTED: 'membership.rejected',
  MEMBERSHIP_JOINED: 'membership.joined',
  MEMBERSHIP_LEFT: 'membership.left',
  MEMBERSHIP_REMOVED: 'membership.removed',
  MEMBERSHIP_BANNED: 'membership.banned',
  MEMBERSHIP_UNBANNED: 'membership.unbanned',
  MEMBERSHIP_ROLE_CHANGED: 'membership.role_changed',

  INVITATION_CREATED: 'invitation.created',
  INVITATION_ACCEPTED: 'invitation.accepted',
  INVITATION_DECLINED: 'invitation.declined',
  INVITATION_REVOKED: 'invitation.revoked',

  FOLLOW_CREATED: 'follow.created',
  FOLLOW_REMOVED: 'follow.removed',

  POST_CREATED: 'post.created',
  POST_PUBLISHED: 'post.published',
  POST_PENDING_APPROVAL: 'post.pending_approval',
  POST_APPROVED: 'post.approved',
  POST_REJECTED: 'post.rejected',
  POST_UPDATED: 'post.updated',
  POST_HIDDEN: 'post.hidden',
  POST_RESTORED: 'post.restored',
  POST_REMOVED: 'post.removed',
  POST_PINNED: 'post.pinned',
  POST_UNPINNED: 'post.unpinned',

  INTERACTION_LIKE: 'interaction.like',
  INTERACTION_UNLIKE: 'interaction.unlike',
  INTERACTION_REACTION: 'interaction.reaction',
  INTERACTION_BOOKMARK: 'interaction.bookmark',
  INTERACTION_SHARE: 'interaction.share',
  POLL_VOTED: 'poll.voted',

  SCIENTIFIC_REVIEW_REQUESTED: 'scientific_review.requested',
  SCIENTIFIC_REVIEW_ACCEPTED: 'scientific_review.accepted',
  SCIENTIFIC_REVIEW_SUGGESTION: 'scientific_review.suggestion',
  SCIENTIFIC_REVIEW_COMPLETED: 'scientific_review.completed',
  SCIENTIFIC_REVIEW_REJECTED: 'scientific_review.rejected',

  AUTHOR_POLICY_CHANGED: 'author.policy_changed',
  REVIEWER_QUALIFICATION_CHANGED: 'reviewer.qualification_changed',

  COMMENT_CREATED: 'comment.created',
  COMMENT_UPDATED: 'comment.updated',
  COMMENT_HIDDEN: 'comment.hidden',
  COMMENT_REMOVED: 'comment.removed',

  REPORT_SUBMITTED: 'report.submitted',
  REPORT_TRIAGED: 'report.triaged',
  REPORT_ASSIGNED: 'report.assigned',
  REPORT_RESOLVED: 'report.resolved',
  REPORT_REJECTED: 'report.rejected',

  MODERATION_ACTION_TAKEN: 'moderation.action_taken',
  MODERATION_APPEAL_SUBMITTED: 'moderation.appeal_submitted',
  MODERATION_APPEAL_RESOLVED: 'moderation.appeal_resolved',
} as const;
