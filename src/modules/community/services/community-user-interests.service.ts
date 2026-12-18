import { Injectable } from '@nestjs/common';
import { UserTopicPreferenceType, PreferenceSource } from '../constants/community.constants';
import { CommunityTopicsService, TopicItem } from './community-topics.service';

export type UserTopicAffinityStance = 'INTERESTED' | 'NEUTRAL' | 'NOT_INTERESTED' | 'MUTED' | 'HIDDEN';

export interface UserTopicPreferenceRecord {
  preference_id: string;
  user_id: string;
  topic_id: string;
  is_followed: boolean;
  affinity_stance: UserTopicAffinityStance;
  preference_type: UserTopicPreferenceType;
  source: PreferenceSource;
  priority: number;
  created_at: Date;
  updated_at: Date;
  topic?: TopicItem;
}

export interface UserPreferenceTransitionLog {
  log_id: string;
  user_id: string;
  topic_id: string;
  previous_is_followed: boolean;
  previous_stance: UserTopicAffinityStance;
  new_is_followed: boolean;
  new_stance: UserTopicAffinityStance;
  action_trigger: string;
  occurred_at: Date;
}

export interface OnboardingSubmissionDto {
  selected_topic_ids: string[];
  selected_subtopic_ids?: string[];
  skipped?: boolean;
}

export interface UserInterestsSummary {
  user_id: string;
  onboarding_completed: boolean;
  onboarding_skipped: boolean;
  followed_topics: TopicItem[];
  interested_topics: TopicItem[];
  not_interested_topics: TopicItem[];
  muted_topics: TopicItem[];
  total_explicit_interests: number;
  updated_at: Date;
}

@Injectable()
export class CommunityUserInterestsService {
  // Key: `${userId}:${topicId}` -> UserTopicPreferenceRecord
  private userPreferences: Map<string, UserTopicPreferenceRecord> = new Map();
  // State transition history audit log
  private transitionLogs: UserPreferenceTransitionLog[] = [];
  // Key: userId -> { completed: boolean, skipped: boolean, completed_at: Date }
  private onboardingStatusMap: Map<string, { completed: boolean; skipped: boolean; completed_at?: Date }> = new Map();

  constructor(private readonly topicsService: CommunityTopicsService) {}

  // ── 1. Onboarding State Machine ───────────────────────────────────
  async getOnboardingStatus(userId: string): Promise<{ completed: boolean; skipped: boolean }> {
    const status = this.onboardingStatusMap.get(userId);
    if (!status) {
      return { completed: false, skipped: false };
    }
    return { completed: status.completed, skipped: status.skipped };
  }

  async getOnboardingData(): Promise<{
    main_topics: TopicItem[];
    tree: TopicItem[];
    recommended_count: number;
  }> {
    const roots = await this.topicsService.listTopics({
      parent_id: null,
      show_in_onboarding: true,
      status: undefined,
    });
    const tree = await this.topicsService.getTopicTree(false);

    return {
      main_topics: roots,
      tree,
      recommended_count: Math.min(3, roots.length),
    };
  }

  async completeOnboarding(userId: string, dto: OnboardingSubmissionDto): Promise<UserInterestsSummary> {
    if (dto.skipped) {
      this.onboardingStatusMap.set(userId, { completed: false, skipped: true, completed_at: new Date() });
      return this.getUserInterests(userId);
    }

    const topicIds = Array.from(
      new Set([...(dto.selected_topic_ids || []), ...(dto.selected_subtopic_ids || [])])
    );

    // Save selected topics as explicit FOLLOW and INTERESTED
    for (const tid of topicIds) {
      try {
        await this.followTopic(userId, tid, PreferenceSource.ONBOARDING);
      } catch {
        // Skip invalid topic ids gracefully
      }
    }

    this.onboardingStatusMap.set(userId, { completed: true, skipped: false, completed_at: new Date() });
    return this.getUserInterests(userId);
  }

  async skipOnboarding(userId: string): Promise<{ success: boolean }> {
    this.onboardingStatusMap.set(userId, { completed: false, skipped: true, completed_at: new Date() });
    return { success: true };
  }

  // ── 2. Atomic Preference Transitions with State Audit Trail ───────
  private recordTransition(
    userId: string,
    topicId: string,
    prevFollowed: boolean,
    prevStance: UserTopicAffinityStance,
    newFollowed: boolean,
    newStance: UserTopicAffinityStance,
    trigger: string
  ) {
    this.transitionLogs.unshift({
      log_id: `pref-log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      user_id: userId,
      topic_id: topicId,
      previous_is_followed: prevFollowed,
      previous_stance: prevStance,
      new_is_followed: newFollowed,
      new_stance: newStance,
      action_trigger: trigger,
      occurred_at: new Date(),
    });

    if (this.transitionLogs.length > 1000) {
      this.transitionLogs.pop();
    }
  }

  async followTopic(
    userId: string,
    topicId: string,
    source: PreferenceSource = PreferenceSource.DIRECT_SELECTION
  ): Promise<UserTopicPreferenceRecord> {
    const topic = await this.topicsService.getTopicById(topicId);
    const key = `${userId}:${topicId}`;
    const existing = this.userPreferences.get(key);

    const prevFollowed = existing?.is_followed ?? false;
    const prevStance = existing?.affinity_stance ?? 'NEUTRAL';

    const now = new Date();
    const item: UserTopicPreferenceRecord = {
      preference_id: existing?.preference_id || `pref-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      user_id: userId,
      topic_id: topicId,
      is_followed: true,
      affinity_stance: 'INTERESTED',
      preference_type: UserTopicPreferenceType.FOLLOW,
      source,
      priority: 2,
      created_at: existing?.created_at || now,
      updated_at: now,
      topic,
    };

    this.userPreferences.set(key, item);
    this.recordTransition(userId, topicId, prevFollowed, prevStance, true, 'INTERESTED', 'FOLLOW_TOPIC');
    return item;
  }

  async unfollowTopic(userId: string, topicId: string): Promise<{ success: boolean }> {
    const key = `${userId}:${topicId}`;
    const existing = this.userPreferences.get(key);
    if (!existing) return { success: true };

    const prevFollowed = existing.is_followed;
    const prevStance = existing.affinity_stance;

    existing.is_followed = false;
    existing.preference_type = UserTopicPreferenceType.INTERESTED;
    existing.affinity_stance = 'NEUTRAL';
    existing.updated_at = new Date();

    this.userPreferences.set(key, existing);
    this.recordTransition(userId, topicId, prevFollowed, prevStance, false, 'NEUTRAL', 'UNFOLLOW_TOPIC');
    return { success: true };
  }

  async muteTopic(
    userId: string,
    topicId: string,
    source: PreferenceSource = PreferenceSource.PREFERENCES
  ): Promise<UserTopicPreferenceRecord> {
    const topic = await this.topicsService.getTopicById(topicId);
    const key = `${userId}:${topicId}`;
    const existing = this.userPreferences.get(key);

    const prevFollowed = existing?.is_followed ?? false;
    const prevStance = existing?.affinity_stance ?? 'NEUTRAL';

    const now = new Date();
    const item: UserTopicPreferenceRecord = {
      preference_id: existing?.preference_id || `pref-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      user_id: userId,
      topic_id: topicId,
      is_followed: false, // Muting removes active feed subscription
      affinity_stance: 'MUTED',
      preference_type: UserTopicPreferenceType.MUTED,
      source,
      priority: 0,
      created_at: existing?.created_at || now,
      updated_at: now,
      topic,
    };

    this.userPreferences.set(key, item);
    this.recordTransition(userId, topicId, prevFollowed, prevStance, false, 'MUTED', 'MUTE_TOPIC');
    return item;
  }

  async unmuteTopic(userId: string, topicId: string): Promise<{ success: boolean; restored_stance: UserTopicAffinityStance }> {
    const key = `${userId}:${topicId}`;
    const existing = this.userPreferences.get(key);

    if (existing && existing.affinity_stance === 'MUTED') {
      const prevFollowed = existing.is_followed;
      existing.affinity_stance = 'NEUTRAL';
      existing.preference_type = UserTopicPreferenceType.INTERESTED;
      existing.updated_at = new Date();
      this.userPreferences.set(key, existing);
      this.recordTransition(userId, topicId, prevFollowed, 'MUTED', false, 'NEUTRAL', 'UNMUTE_TOPIC');
      return { success: true, restored_stance: 'NEUTRAL' };
    }

    return { success: true, restored_stance: 'NEUTRAL' };
  }

  async markNotInterested(
    userId: string,
    topicId: string,
    source: PreferenceSource = PreferenceSource.EXPLORE_FEED
  ): Promise<UserTopicPreferenceRecord> {
    const topic = await this.topicsService.getTopicById(topicId);
    const key = `${userId}:${topicId}`;
    const existing = this.userPreferences.get(key);

    const prevFollowed = existing?.is_followed ?? false;
    const prevStance = existing?.affinity_stance ?? 'NEUTRAL';

    const now = new Date();
    const item: UserTopicPreferenceRecord = {
      preference_id: existing?.preference_id || `pref-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      user_id: userId,
      topic_id: topicId,
      is_followed: false,
      affinity_stance: 'NOT_INTERESTED',
      preference_type: UserTopicPreferenceType.NOT_INTERESTED,
      source,
      priority: 0,
      created_at: existing?.created_at || now,
      updated_at: now,
      topic,
    };

    this.userPreferences.set(key, item);
    this.recordTransition(userId, topicId, prevFollowed, prevStance, false, 'NOT_INTERESTED', 'MARK_NOT_INTERESTED');
    return item;
  }

  async getUserInterests(userId: string): Promise<UserInterestsSummary> {
    const userPrefs = Array.from(this.userPreferences.values()).filter((p) => p.user_id === userId);
    const obStatus = await this.getOnboardingStatus(userId);

    const followed: TopicItem[] = [];
    const interested: TopicItem[] = [];
    const notInterested: TopicItem[] = [];
    const muted: TopicItem[] = [];

    for (const p of userPrefs) {
      try {
        const topic = await this.topicsService.getTopicById(p.topic_id);
        if (p.is_followed) followed.push(topic);
        if (p.affinity_stance === 'INTERESTED' && !p.is_followed) interested.push(topic);
        if (p.affinity_stance === 'NOT_INTERESTED') notInterested.push(topic);
        if (p.affinity_stance === 'MUTED') muted.push(topic);
      } catch {
        // Skip orphaned preference
      }
    }

    return {
      user_id: userId,
      onboarding_completed: obStatus.completed,
      onboarding_skipped: obStatus.skipped,
      followed_topics: followed,
      interested_topics: interested,
      not_interested_topics: notInterested,
      muted_topics: muted,
      total_explicit_interests: followed.length + interested.length,
      updated_at: new Date(),
    };
  }

  async resetUserInterests(userId: string): Promise<{ success: boolean; cleared_count: number }> {
    let cleared = 0;
    for (const [key, p] of this.userPreferences.entries()) {
      if (p.user_id === userId) {
        this.userPreferences.delete(key);
        cleared++;
      }
    }
    this.onboardingStatusMap.delete(userId);
    return { success: true, cleared_count: cleared };
  }

  async getPreferenceHistory(userId: string): Promise<UserPreferenceTransitionLog[]> {
    return this.transitionLogs.filter((l) => l.user_id === userId);
  }
}
