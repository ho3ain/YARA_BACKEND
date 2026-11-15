import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { COMMUNITY_RLS_CONTEXT } from '../constants/community.constants';
import { UpdateCommunityNotificationPreferencesDto } from '../dtos/notification-preference.dto';

@Injectable()
export class CommunityNotificationService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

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

  async getPreferences(
    userId: string,
    communityId?: string,
  ): Promise<{
    announcements_enabled: boolean;
    educational_enabled: boolean;
    comments_enabled: boolean;
    mentions_enabled: boolean;
  }> {
    return this.withActor(userId, async (manager) => {
      const rows = await manager.query<
        Array<{
          announcements_enabled: boolean;
          educational_enabled: boolean;
          comments_enabled: boolean;
          mentions_enabled: boolean;
        }>
      >(
        `SELECT announcements_enabled, educational_enabled, comments_enabled, mentions_enabled
         FROM community.notification_preferences
         WHERE user_id = $1 AND (community_id = $2 OR ($2 IS NULL AND community_id IS NULL))
         LIMIT 1`,
        [userId, communityId ?? null],
      );

      if (rows.length > 0) {
        return rows[0];
      }

      // Default preferences: all enabled
      return {
        announcements_enabled: true,
        educational_enabled: true,
        comments_enabled: true,
        mentions_enabled: true,
      };
    });
  }

  async updatePreferences(
    userId: string,
    communityId: string | null,
    dto: UpdateCommunityNotificationPreferencesDto,
  ): Promise<{
    announcements_enabled: boolean;
    educational_enabled: boolean;
    comments_enabled: boolean;
    mentions_enabled: boolean;
  }> {
    return this.withActor(userId, async (manager) => {
      const existing = await this.getPreferences(userId, communityId ?? undefined);

      const announcements =
        dto.announcements_enabled !== undefined
          ? dto.announcements_enabled
          : existing.announcements_enabled;
      const educational =
        dto.educational_enabled !== undefined
          ? dto.educational_enabled
          : existing.educational_enabled;
      const comments =
        dto.comments_enabled !== undefined
          ? dto.comments_enabled
          : existing.comments_enabled;
      const mentions =
        dto.mentions_enabled !== undefined
          ? dto.mentions_enabled
          : existing.mentions_enabled;

      await manager.query(
        `INSERT INTO community.notification_preferences
           (user_id, community_id, announcements_enabled, educational_enabled, comments_enabled, mentions_enabled, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, now())
         ON CONFLICT (user_id, community_id)
         DO UPDATE SET
           announcements_enabled = EXCLUDED.announcements_enabled,
           educational_enabled = EXCLUDED.educational_enabled,
           comments_enabled = EXCLUDED.comments_enabled,
           mentions_enabled = EXCLUDED.mentions_enabled,
           updated_at = now()`,
        [userId, communityId, announcements, educational, comments, mentions],
      );

      return {
        announcements_enabled: announcements,
        educational_enabled: educational,
        comments_enabled: comments,
        mentions_enabled: mentions,
      };
    });
  }
}
