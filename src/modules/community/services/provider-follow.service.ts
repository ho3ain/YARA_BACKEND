import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { COMMUNITY_RLS_CONTEXT } from '../constants/community.constants';
import { CommunityEventsService } from './community-events.service';

@Injectable()
export class ProviderFollowService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly events: CommunityEventsService,
  ) {}

  private async withActor<T>(
    actorUserId: string,
    fn: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query<Record<string, unknown>[]>(
        `SELECT set_config('app.user_id', $1, true),
                set_config('app.rls_service', $2, true)`,
        [actorUserId, COMMUNITY_RLS_CONTEXT],
      );
      return fn(manager);
    });
  }

  /**
   * Follow a Provider.
   * D24: Separate from Community Membership and Consultations.
   */
  async followProvider(
    followerUserId: string,
    providerUserId: string,
  ): Promise<{ success: boolean; follow_id: string }> {
    return this.withActor(followerUserId, async (manager) => {
      if (followerUserId === providerUserId) {
        throw new BadRequestException('Cannot follow yourself');
      }

      const [provider] = await manager.query<Array<{ user_id: string }>>(
        `SELECT user_id FROM auth.users WHERE user_id = $1 LIMIT 1`,
        [providerUserId],
      );
      if (!provider) {
        throw new NotFoundException('Provider not found');
      }

      const [inserted] = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO community.provider_follows (provider_user_id, follower_user_id, created_at)
         VALUES ($1, $2, now())
         ON CONFLICT (provider_user_id, follower_user_id) DO NOTHING
         RETURNING follow_id`,
        [providerUserId, followerUserId],
      );

      if (inserted) {
        await this.events.followCreated(manager, { providerUserId, followerUserId });
        return { success: true, follow_id: inserted.follow_id as string };
      }

      const [existing] = await manager.query<Record<string, unknown>[]>(
        `SELECT follow_id FROM community.provider_follows
         WHERE provider_user_id = $1 AND follower_user_id = $2 LIMIT 1`,
        [providerUserId, followerUserId],
      );

      return { success: true, follow_id: existing?.follow_id as string };
    });
  }

  /**
   * Unfollow a Provider.
   */
  async unfollowProvider(
    followerUserId: string,
    providerUserId: string,
  ): Promise<{ success: boolean }> {
    return this.withActor(followerUserId, async (manager) => {
      await manager.query(
        `DELETE FROM community.provider_follows
         WHERE provider_user_id = $1 AND follower_user_id = $2`,
        [providerUserId, followerUserId],
      );
      return { success: true };
    });
  }

  /**
   * Check if user is following provider.
   */
  async isFollowing(
    followerUserId: string,
    providerUserId: string,
  ): Promise<boolean> {
    return this.withActor(followerUserId, async (manager) => {
      const [row] = await manager.query<Record<string, unknown>[]>(
        `SELECT follow_id FROM community.provider_follows
         WHERE provider_user_id = $1 AND follower_user_id = $2 LIMIT 1`,
        [providerUserId, followerUserId],
      );
      return !!row;
    });
  }

  /**
   * Get list of providers followed by user.
   */
  async getFollowedProviders(
    userId: string,
  ): Promise<Record<string, unknown>[]> {
    return this.withActor(userId, async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT pf.follow_id, pf.created_at, pf.provider_user_id, pf.follower_user_id,
                COALESCE(d.first_name, '') as first_name, COALESCE(d.last_name, '') as last_name, 'Dr.' as title, '' as specialty,
                c.community_id, c.name as community_name, c.slug as community_slug
         FROM community.provider_follows pf
         LEFT JOIN user_profiles.doctors d ON d.user_id = pf.provider_user_id
         LEFT JOIN community.communities c ON c.provider_user_id = pf.provider_user_id AND c.status = 'ACTIVE'
         WHERE pf.follower_user_id = $1
         ORDER BY pf.created_at DESC`,
        [userId],
      );
      return rows;
    });
  }
}
