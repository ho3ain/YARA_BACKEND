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
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { CommunityRankingService } from './services/community-ranking.service';
import { CommunityHashtagsService } from './services/community-hashtags.service';
import { CommunityPublishersService } from './services/community-publishers.service';
import { CommunityPreferencesService } from './services/community-preferences.service';
import { CommunityPostService } from './services/community-post.service';
import { FeedFeedbackType, HashtagStatus } from './entities/feed-entities';
import { EmojiReactionType } from './constants/community.constants';

@ApiTags('Community Feed')
@ApiBearerAuth()
@Controller('community')
@UseGuards(JwtAccessGuard, RolesGuard)
export class CommunityFeedController {
  constructor(
    private readonly ranking: CommunityRankingService,
    private readonly hashtags: CommunityHashtagsService,
    private readonly publishers: CommunityPublishersService,
    private readonly preferences: CommunityPreferencesService,
    private readonly postService: CommunityPostService,
  ) {}

  // ── Feed Tabs ────────────────────────────────────────────────────────
  @Get('feed/for-you')
  async getForYouFeed(
    @AuthUser() user: AuthenticatedUser,
    @Query('limit') limit?: number,
    @Query('cursor') cursor?: string,
  ) {
    return this.ranking.getForYouFeed(user.user_id, limit ? Number(limit) : 20, cursor);
  }

  @Get('feed/following')
  async getFollowingFeed(
    @AuthUser() user: AuthenticatedUser,
    @Query('limit') limit?: number,
    @Query('cursor') cursor?: string,
  ) {
    return this.ranking.getFollowingFeed(user.user_id, limit ? Number(limit) : 20, cursor);
  }

  @Get('feed/latest')
  async getLatestFeed(
    @AuthUser() user: AuthenticatedUser,
    @Query('limit') limit?: number,
    @Query('cursor') cursor?: string,
  ) {
    return this.ranking.getLatestFeed(user.user_id, limit ? Number(limit) : 20, cursor);
  }

  // ── Onboarding ───────────────────────────────────────────────────────
  @Get('feed/onboarding')
  async getOnboardingData(@AuthUser() user: AuthenticatedUser) {
    return this.preferences.getOnboardingData(user.user_id);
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
}
