import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthUser } from '../auth/decorators/user.decorator';
import { JwtAccessGuard } from '../auth/guards/jwt-access.guard';
import { OptionalJwtAccessGuard } from '../auth/guards/optional-jwt-access.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { CommunityRankingService } from './services/community-ranking.service';
import { CommunityHashtagsService } from './services/community-hashtags.service';
import { CommunityPublishersService } from './services/community-publishers.service';
import { CommunityPreferencesService } from './services/community-preferences.service';
import { CommunityPostService } from './services/community-post.service';
import { CommunityTopicsService } from './services/community-topics.service';
import { CommunityUserInterestsService } from './services/community-user-interests.service';
import { CommunityDiscoveryEngineService } from './services/community-discovery-engine.service';
import { CommunityDiscoveryEventsService } from './services/community-discovery-events.service';
import { CommunitySponsoredService } from './services/community-sponsored.service';
import { CommunityExploreShelvesService } from './services/community-explore-shelves.service';
import { CommunitySearchService } from './services/community-search.service';
import { ProviderFollowService } from './services/provider-follow.service';
import { FeedFeedbackType } from './entities/feed-entities';
import { EmojiReactionType } from './constants/community.constants';

@ApiTags('Community Feed & Discovery')
@ApiBearerAuth()
@Controller('community')
export class CommunityFeedController {
  constructor(
    private readonly ranking: CommunityRankingService,
    private readonly hashtags: CommunityHashtagsService,
    private readonly publishers: CommunityPublishersService,
    private readonly preferences: CommunityPreferencesService,
    private readonly postService: CommunityPostService,
    private readonly topicsService: CommunityTopicsService,
    private readonly userInterestsService: CommunityUserInterestsService,
    private readonly discoveryEngine: CommunityDiscoveryEngineService,
    private readonly discoveryEvents: CommunityDiscoveryEventsService,
    private readonly sponsoredService: CommunitySponsoredService,
    private readonly shelvesService: CommunityExploreShelvesService,
    private readonly searchService: CommunitySearchService,
    private readonly followService: ProviderFollowService,
  ) {}

  // ── Universal Health Search Engine (Public / Optional Auth) ───────────
  @Get('search')
  @UseGuards(OptionalJwtAccessGuard)
  async search(
    @Query('q') query: string,
    @Query('type')
    type?:
      | 'all'
      | 'articles'
      | 'questions'
      | 'experiences'
      | 'doctors'
      | 'allied_health'
      | 'communities'
      | 'topics'
      | 'services'
      | 'posts',
    @Query('domain') domainCode?: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    return this.searchService.universalSearch({
      query,
      type,
      domain_code: domainCode,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Get('search/popular')
  @UseGuards(OptionalJwtAccessGuard)
  async getPopularSearches() {
    return this.searchService.getPopularSearches();
  }

  @Get('search/suggestions')
  @UseGuards(OptionalJwtAccessGuard)
  async getSearchSuggestions(@Query('q') query: string) {
    return this.searchService.getSuggestions(query);
  }

  // ── Explore Shelves & Layout ─────────────────────────────────────────
  @Get('discovery/layout')
  @UseGuards(OptionalJwtAccessGuard)
  async getExploreLayout(@AuthUser() user?: AuthenticatedUser) {
    const userId = user?.user_id ?? 'guest-anonymous';
    return this.shelvesService.getExploreLayout(userId);
  }

  // ── Feed Tabs ────────────────────────────────────────────────────────
  @Get('feed/for-you')
  @UseGuards(OptionalJwtAccessGuard)
  async getForYouFeed(
    @AuthUser() user?: AuthenticatedUser,
    @Query('limit') limit?: number,
    @Query('cursor') cursor?: string,
  ) {
    const userId = user?.user_id ?? 'guest-anonymous';
    return this.ranking.getForYouFeed(userId, limit ? Number(limit) : 20, cursor);
  }

  @Get('feed/following')
  @UseGuards(OptionalJwtAccessGuard)
  async getFollowingFeed(
    @AuthUser() user?: AuthenticatedUser,
    @Query('limit') limit?: number,
    @Query('cursor') cursor?: string,
  ) {
    const userId = user?.user_id ?? 'guest-anonymous';
    return this.ranking.getFollowingFeed(userId, limit ? Number(limit) : 20, cursor);
  }

  @Get('feed/latest')
  @UseGuards(OptionalJwtAccessGuard)
  async getLatestFeed(
    @AuthUser() user?: AuthenticatedUser,
    @Query('limit') limit?: number,
    @Query('cursor') cursor?: string,
  ) {
    const userId = user?.user_id ?? 'guest-anonymous';
    return this.ranking.getLatestFeed(userId, limit ? Number(limit) : 20, cursor);
  }

  // ── Onboarding ───────────────────────────────────────────────────────
  @Get('feed/onboarding')
  @UseGuards(OptionalJwtAccessGuard)
  async getOnboardingData(@AuthUser() user?: AuthenticatedUser) {
    const userId = user?.user_id ?? 'guest-anonymous';
    return this.preferences.getOnboardingData(userId);
  }

  @Post('feed/onboarding/complete')
  async completeOnboarding(
    @AuthUser() user: AuthenticatedUser,
    @Body()
    body: {
      selected_hashtag_ids?: string[];
      followed_publisher_ids?: string[];
      preferred_content_types?: string[];
    },
  ) {
    return this.preferences.completeOnboarding(user.user_id, body);
  }

  @Post('feed/onboarding/skip')
  async skipOnboarding(@AuthUser() user: AuthenticatedUser) {
    return this.preferences.skipOnboarding(user.user_id);
  }

  // ── Preferences ──────────────────────────────────────────────────────
  @Get('feed/preferences')
  async getPreferences(@AuthUser() user: AuthenticatedUser) {
    return this.preferences.getPreferences(user.user_id);
  }

  @Patch('feed/preferences')
  async updatePreferences(
    @AuthUser() user: AuthenticatedUser,
    @Body()
    body: {
      personalization_enabled?: boolean;
      preferred_content_types?: string[];
    },
  ) {
    return this.preferences.updatePreferences(user.user_id, body);
  }

  @Post('feed/preferences/reset')
  async resetPreferences(@AuthUser() user: AuthenticatedUser) {
    return this.preferences.resetPreferences(user.user_id);
  }

  // ── Hashtags ─────────────────────────────────────────────────────────
  @Get('hashtags')
  async listHashtags(
    @Query('search') search?: string,
    @Query('featured_only') featuredOnly?: string,
    @Query('limit') limit?: number,
  ) {
    return this.hashtags.listHashtags({
      search,
      featured_only: featuredOnly === 'true',
      limit: limit ? Number(limit) : 30,
    });
  }

  @Get('hashtags/:slug')
  async getHashtagDetail(@Param('slug') slug: string) {
    return this.hashtags.getHashtagBySlug(slug);
  }

  @Get('hashtags/:slug/feed')
  async getHashtagFeed(
    @AuthUser() user: AuthenticatedUser,
    @Param('slug') slug: string,
    @Query('limit') limit?: number,
  ) {
    return this.ranking.getHashtagFeed(slug, user.user_id, limit ? Number(limit) : 20);
  }

  @Post('hashtags/:id/follow')
  async followHashtag(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') hashtagId: string,
  ) {
    return this.hashtags.followHashtag(user.user_id, hashtagId);
  }

  @Delete('hashtags/:id/follow')
  async unfollowHashtag(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') hashtagId: string,
  ) {
    return this.hashtags.unfollowHashtag(user.user_id, hashtagId);
  }

  // ── Publishers ───────────────────────────────────────────────────────
  @Post('publishers/request')
  async requestPublisherPermission(
    @AuthUser() user: AuthenticatedUser,
    @Body('notes') notes?: string,
  ) {
    return this.publishers.requestPublisherPermission(user.user_id, notes);
  }

  @Get('publishers/status')
  async getMyPublisherStatus(@AuthUser() user: AuthenticatedUser) {
    return this.publishers.getPublisherStatus(user.user_id);
  }

  @Get('publishers/following')
  @UseGuards(OptionalJwtAccessGuard)
  async getFollowedPublishers(@AuthUser() user?: AuthenticatedUser) {
    const userId = user?.user_id ?? 'guest-anonymous';
    const followedIds = await this.publishers.getFollowedPublishers(userId);
    return { followed_publisher_ids: followedIds };
  }

  @Get('my/follows')
  @UseGuards(OptionalJwtAccessGuard)
  async getMyFollows(@AuthUser() user?: AuthenticatedUser) {
    const userId = user?.user_id ?? user?.sub;
    if (!userId) {
      return { items: [], followed_publisher_ids: [] };
    }

    // Keep the legacy id list for publisher clients while returning the
    // provider-follow rows consumed by App's followed-items screen.
    const [items, followedPublisherIds] = await Promise.all([
      this.followService.getFollowedProviders(userId),
      this.publishers.getFollowedPublishers(userId),
    ]);
    return { items, followed_publisher_ids: followedPublisherIds };
  }

  @Post('publishers/:id/follow')
  async followPublisher(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') publisherUserId: string,
  ) {
    return this.publishers.followPublisher(user.user_id, publisherUserId);
  }

  @Delete('publishers/:id/follow')
  async unfollowPublisher(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') publisherUserId: string,
  ) {
    return this.publishers.unfollowPublisher(user.user_id, publisherUserId);
  }

  // ── Content Interactions ──────────────────────────────────────────────
  @Post('content/:id/like')
  async toggleLike(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') postId: string,
  ) {
    return this.postService.likePost(user.user_id, postId);
  }

  @Post('content/:id/unlike')
  async unlike(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') postId: string,
  ) {
    return this.postService.unlikePost(user.user_id, postId);
  }

  @Post('content/:id/reaction')
  async setReaction(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') postId: string,
    @Body('reaction') reaction: EmojiReactionType,
  ) {
    return this.postService.reactPost(user.user_id, postId, reaction);
  }

  @Post('content/:id/bookmark')
  async toggleBookmark(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') postId: string,
  ) {
    return this.postService.bookmarkPost(user.user_id, postId);
  }

  @Post('content/:id/unbookmark')
  async unbookmark(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') postId: string,
  ) {
    return this.postService.unbookmarkPost(user.user_id, postId);
  }

  @Post('content/:id/poll/vote')
  async votePoll(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') postId: string,
    @Body('option_id') optionId: string,
  ) {
    return this.postService.votePoll(user.user_id, postId, optionId);
  }

  @Post('content/:id/hide')
  async hideContent(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') postId: string,
    @Body('reason') reason?: string,
  ) {
    return this.preferences.recordFeedback(user.user_id, postId, FeedFeedbackType.HIDE, reason);
  }

  @Post('content/:id/not-interested')
  async notInterested(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') postId: string,
    @Body('reason') reason?: string,
  ) {
    return this.preferences.recordFeedback(user.user_id, postId, FeedFeedbackType.NOT_INTERESTED, reason);
  }

  // ── Topic Taxonomy Public APIs ───────────────────────────────────────
  @Get('topics')
  async listTopics(
    @Query('parent_id') parentId?: string,
    @Query('featured_only') featuredOnly?: boolean,
    @Query('show_in_onboarding') showInOnboarding?: boolean,
    @Query('search') search?: string,
  ) {
    return this.topicsService.listTopics({
      parent_id: parentId === undefined ? undefined : parentId === 'null' ? null : parentId,
      is_featured: featuredOnly ? Boolean(featuredOnly) : undefined,
      show_in_onboarding: showInOnboarding !== undefined ? String(showInOnboarding) === 'true' : undefined,
      search,
    });
  }

  @Get('topics/tree')
  async getTopicTree() {
    return this.topicsService.getTopicTree(false);
  }

  @Get('topics/grouped')
  async getGroupedTopics() {
    return this.topicsService.getTopicsGroupedByUiCategory();
  }

  @Get('topics/search')
  async searchTopics(@Query('q') query: string) {
    return this.topicsService.listTopics({ search: query });
  }

  @Get('topics/:topicId')
  async getTopicDetail(@Param('topicId') topicId: string) {
    if (topicId.startsWith('slug:')) {
      return this.topicsService.getTopicBySlug(topicId.replace('slug:', ''));
    }
    return this.topicsService.getTopicById(topicId);
  }

  @Get('topics/:topicId/feed')
  async getTopicFeed(
    @AuthUser() user: AuthenticatedUser,
    @Param('topicId') topicId: string,
    @Query('limit') limit?: number,
    @Query('cursor') cursor?: string,
  ) {
    return this.discoveryEngine.generatePersonalizedFeed(user.user_id, {
      limit: limit ? Number(limit) : 20,
      cursor,
      topic_id: topicId,
    });
  }

  @Post('topics/:topicId/follow')
  async followTopic(
    @AuthUser() user: AuthenticatedUser,
    @Param('topicId') topicId: string,
  ) {
    return this.userInterestsService.followTopic(user.user_id, topicId);
  }

  @Delete('topics/:topicId/follow')
  async unfollowTopic(
    @AuthUser() user: AuthenticatedUser,
    @Param('topicId') topicId: string,
  ) {
    return this.userInterestsService.unfollowTopic(user.user_id, topicId);
  }

  @Post('topics/:topicId/mute')
  async muteTopic(
    @AuthUser() user: AuthenticatedUser,
    @Param('topicId') topicId: string,
  ) {
    return this.userInterestsService.muteTopic(user.user_id, topicId);
  }

  @Delete('topics/:topicId/mute')
  async unmuteTopic(
    @AuthUser() user: AuthenticatedUser,
    @Param('topicId') topicId: string,
  ) {
    return this.userInterestsService.unmuteTopic(user.user_id, topicId);
  }

  // ── User Interests APIs ──────────────────────────────────────────────
  @Get('me/interests')
  async getMyInterests(@AuthUser() user: AuthenticatedUser) {
    return this.userInterestsService.getUserInterests(user.user_id);
  }

  @Post('me/interests/reset')
  async resetMyInterests(@AuthUser() user: AuthenticatedUser) {
    return this.userInterestsService.resetUserInterests(user.user_id);
  }

  // ── Discovery & Adaptive Onboarding APIs ─────────────────────────────
  @Get('discovery/onboarding')
  async getDiscoveryOnboardingData() {
    return this.userInterestsService.getOnboardingData();
  }

  @Get('discovery/onboarding/status')
  async getDiscoveryOnboardingStatus(@AuthUser() user: AuthenticatedUser) {
    return this.userInterestsService.getOnboardingStatus(user.user_id);
  }

  @Post('discovery/onboarding')
  async completeDiscoveryOnboarding(
    @AuthUser() user: AuthenticatedUser,
    @Body() body: { selected_topic_ids: string[]; selected_subtopic_ids?: string[]; skipped?: boolean },
  ) {
    return this.userInterestsService.completeOnboarding(user.user_id, body);
  }

  @Post('discovery/onboarding/skip')
  async skipDiscoveryOnboarding(@AuthUser() user: AuthenticatedUser) {
    return this.userInterestsService.skipOnboarding(user.user_id);
  }

  @Get('discovery/feed')
  async getDiscoveryFeed(
    @AuthUser() user: AuthenticatedUser,
    @Query('limit') limit?: number,
    @Query('cursor') cursor?: string,
    @Query('topic_id') topicId?: string,
  ) {
    return this.discoveryEngine.generatePersonalizedFeed(user.user_id, {
      limit: limit ? Number(limit) : 20,
      cursor,
      topic_id: topicId,
    });
  }

  @Get('discovery/recommended-topics')
  async getRecommendedTopics(@AuthUser() user: AuthenticatedUser) {
    const interests = await this.userInterestsService.getUserInterests(user.user_id);
    const followedIds = interests.followed_topics.map((t) => t.topic_id);
    const all = await this.topicsService.listTopics({ show_in_onboarding: true });
    return all.filter((t) => !followedIds.includes(t.topic_id)).slice(0, 8);
  }

  @Post('discovery/events')
  async recordDiscoveryEvent(
    @AuthUser() user: AuthenticatedUser,
    @Body() body: any,
  ) {
    return this.discoveryEvents.recordEvent(user.user_id, body);
  }

  @Get('discovery/explanation/:contentId')
  async getDiscoveryExplanation(
    @AuthUser() user: AuthenticatedUser,
    @Param('contentId') contentId: string,
  ) {
    return {
      content_id: contentId,
      reason_code: 'TOPIC_RELEVANCE',
      description: 'پیشنهاد شده به دلیل انطباق بالا با موضوعات انتخابی شما در سلامت',
    };
  }

  // ── Sponsored Creative Delivery & Telemetry Tracking ───────────────
  @Get('discovery/sponsored')
  async getMatchedSponsoredCreatives(
    @AuthUser() user: AuthenticatedUser,
    @Query('city') city?: string,
  ) {
    const interests = await this.userInterestsService.getUserInterests(user.user_id);
    const followedIds = interests.followed_topics.map((t) => t.topic_id);
    const interestedIds = interests.interested_topics.map((t) => t.topic_id);

    return this.sponsoredService.getMatchedSponsoredCreativesForUser(user.user_id, {
      followed_topic_ids: followedIds,
      interested_topic_ids: interestedIds,
      city,
    });
  }

  @Post('discovery/sponsored/:campaignId/impression')
  async recordSponsoredImpression(
    @AuthUser() user: AuthenticatedUser,
    @Param('campaignId') campaignId: string,
    @Body() metadata?: any,
  ) {
    return this.sponsoredService.recordImpression(campaignId, user.user_id, metadata);
  }

  @Post('discovery/sponsored/:campaignId/click')
  async recordSponsoredClick(
    @AuthUser() user: AuthenticatedUser,
    @Param('campaignId') campaignId: string,
    @Body() metadata?: any,
  ) {
    return this.sponsoredService.recordClick(campaignId, user.user_id, metadata);
  }

  @Post('discovery/sponsored/:campaignId/conversion')
  async recordSponsoredConversion(
    @AuthUser() user: AuthenticatedUser,
    @Param('campaignId') campaignId: string,
  ) {
    return this.sponsoredService.recordConversion(campaignId, user.user_id);
  }
}

