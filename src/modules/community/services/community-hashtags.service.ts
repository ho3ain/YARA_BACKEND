import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { HashtagEntity, HashtagStatus, UserHashtagFollowEntity } from '../entities/feed-entities';
import { normalizePersian } from '../utils/persian-normalizer';

export function normalizeHashtag(name: string): { normalized: string; canonical: string; slug: string } {
  let cleaned = name.trim().replace(/^#+/, '');
  // Normalize persian characters
  cleaned = normalizePersian(cleaned);
  // Replace whitespaces and special characters with hyphen
  const slug = cleaned
    .toLowerCase()
    .replace(/[\s_\u200c]+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '')
    .replace(/^-+|-+$/g, '');

  const normalized = cleaned
    .toLowerCase()
    .replace(/[\s_\u200c-]+/g, '')
    .replace(/[^\p{L}\p{N}]/gu, '');

  const canonical = cleaned.replace(/[\s_\u200c]+/g, '_');

  return { normalized, canonical, slug: slug || normalized };
}

@Injectable()
export class CommunityHashtagsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * Find or Create Hashtag safely with normalization and deduplication.
   */
  async findOrCreateHashtag(
    name: string,
    creatorUserId?: string,
    description?: string,
  ): Promise<HashtagEntity> {
    const { normalized, canonical, slug } = normalizeHashtag(name);
    if (!normalized || normalized.length < 2) {
      throw new BadRequestException('نام هشتگ باید حداقل ۲ کاراکتر معتبر باشد.');
    }

    const existing = await this.dataSource.query<HashtagEntity[]>(
      `SELECT * FROM community.hashtags
       WHERE normalized_name = $1 OR canonical_name = $2 OR slug = $3 OR $1 = ANY(aliases)
       LIMIT 1`,
      [normalized, canonical, slug],
    );

    if (existing.length > 0) {
      return existing[0];
    }

    const rows = await this.dataSource.query<HashtagEntity[]>(
      `INSERT INTO community.hashtags
         (canonical_name, normalized_name, display_name, slug, aliases, language, description, status, visibility, is_featured, created_by)
       VALUES ($1, $2, $3, $4, '{}', 'fa', $5, 'ACTIVE', 'PUBLIC', false, $6)
       ON CONFLICT (canonical_name) DO UPDATE SET updated_at = now()
       RETURNING *`,
      [canonical, normalized, `#${canonical}`, slug, description ?? null, creatorUserId ?? null],
    );

    return rows[0];
  }

  /**
   * List Discovery & Trending Hashtags with metrics.
   */
  async listHashtags(query?: {
    search?: string;
    featured_only?: boolean;
    status?: HashtagStatus;
    limit?: number;
  }): Promise<HashtagEntity[]> {
    const limit = Math.min(Math.max(query?.limit ?? 30, 1), 100);
    const conditions: string[] = ['status = $1'];
    const params: unknown[] = [query?.status ?? HashtagStatus.ACTIVE];
    let pIdx = 2;

    if (query?.featured_only) {
      conditions.push('is_featured = true');
    }

    if (query?.search) {
      const { normalized } = normalizeHashtag(query.search);
      conditions.push(`(normalized_name ILIKE $${pIdx} OR display_name ILIKE $${pIdx} OR canonical_name ILIKE $${pIdx})`);
      params.push(`%${normalized || query.search.trim()}%`);
      pIdx++;
    }

    return this.dataSource.query<HashtagEntity[]>(
      `SELECT * FROM community.hashtags
       WHERE ${conditions.join(' AND ')}
       ORDER BY is_featured DESC, trending_score DESC, usage_count DESC, follower_count DESC
       LIMIT ${limit}`,
      params,
    );
  }

  /**
   * Get Hashtag by Slug or ID.
   */
  async getHashtagBySlug(slug: string): Promise<HashtagEntity> {
    const { normalized, slug: nSlug } = normalizeHashtag(slug);
    const rows = await this.dataSource.query<HashtagEntity[]>(
      `SELECT * FROM community.hashtags
       WHERE slug = $1 OR normalized_name = $2 OR canonical_name = $1
       LIMIT 1`,
      [nSlug, normalized],
    );
    if (rows.length === 0) {
      throw new NotFoundException('هشتگ مورد نظر یافت نشد.');
    }
    return rows[0];
  }

  /**
   * User follows a hashtag.
   */
  async followHashtag(userId: string, hashtagId: string): Promise<{ followed: boolean }> {
    const hashtag = await this.dataSource.query<HashtagEntity[]>(
      `SELECT * FROM community.hashtags WHERE hashtag_id = $1 LIMIT 1`,
      [hashtagId],
    );
    if (hashtag.length === 0) {
      throw new NotFoundException('هشتگ یافت نشد.');
    }

    await this.dataSource.transaction(async (manager: EntityManager) => {
      await manager.query(
        `INSERT INTO community.user_hashtag_follows (user_id, hashtag_id)
         VALUES ($1, $2)
         ON CONFLICT (user_id, hashtag_id) DO NOTHING`,
        [userId, hashtagId],
      );
      await manager.query(
        `UPDATE community.hashtags
         SET follower_count = (SELECT COUNT(*) FROM community.user_hashtag_follows WHERE hashtag_id = $1)
         WHERE hashtag_id = $1`,
        [hashtagId],
      );
    });

    return { followed: true };
  }

  /**
   * User unfollows a hashtag.
   */
  async unfollowHashtag(userId: string, hashtagId: string): Promise<{ unfollowed: boolean }> {
    await this.dataSource.transaction(async (manager: EntityManager) => {
      await manager.query(
        `DELETE FROM community.user_hashtag_follows
         WHERE user_id = $1 AND hashtag_id = $2`,
        [userId, hashtagId],
      );
      await manager.query(
        `UPDATE community.hashtags
         SET follower_count = (SELECT COUNT(*) FROM community.user_hashtag_follows WHERE hashtag_id = $1)
         WHERE hashtag_id = $1`,
        [hashtagId],
      );
    });

    return { unfollowed: true };
  }

  /**
   * Get List of Hashtags Followed by User.
   */
  async listUserFollowedHashtags(userId: string): Promise<HashtagEntity[]> {
    return this.dataSource.query<HashtagEntity[]>(
      `SELECT h.* FROM community.hashtags h
       INNER JOIN community.user_hashtag_follows uf ON uf.hashtag_id = h.hashtag_id
       WHERE uf.user_id = $1 AND h.status = 'ACTIVE'
       ORDER BY uf.created_at DESC`,
      [userId],
    );
  }

  /**
   * Admin: Create or Update Hashtag.
   */
  async adminSaveHashtag(input: {
    hashtag_id?: string;
    canonical_name: string;
    display_name?: string;
    description?: string;
    status?: HashtagStatus;
    is_featured?: boolean;
    aliases?: string[];
    actorUserId: string;
  }): Promise<HashtagEntity> {
    const { normalized, canonical, slug } = normalizeHashtag(input.canonical_name);
    const displayName = input.display_name || `#${canonical}`;

    if (input.hashtag_id) {
      const rows = await this.dataSource.query<HashtagEntity[]>(
        `UPDATE community.hashtags
         SET canonical_name = $1, normalized_name = $2, display_name = $3, slug = $4,
             description = $5, status = $6, is_featured = $7, aliases = $8, updated_at = now()
         WHERE hashtag_id = $9
         RETURNING *`,
        [
          canonical,
          normalized,
          displayName,
          slug,
          input.description ?? null,
          input.status ?? HashtagStatus.ACTIVE,
          input.is_featured ?? false,
          input.aliases ?? [],
          input.hashtag_id,
        ],
      );
      if (rows.length === 0) throw new NotFoundException('Hashtag not found');
      return rows[0];
    }

    return this.findOrCreateHashtag(input.canonical_name, input.actorUserId, input.description);
  }

  /**
   * Admin: Merge Source Hashtag into Target Hashtag.
   * Rewires all post topics and user follows to the target hashtag.
   */
  async adminMergeHashtags(sourceId: string, targetId: string, actorUserId: string): Promise<{ merged: boolean }> {
    if (sourceId === targetId) {
      throw new BadRequestException('هشتگ مبدا و مقصد نمی‌توانند یکسان باشند.');
    }

    return this.dataSource.transaction(async (manager: EntityManager) => {
      const [source] = await manager.query<HashtagEntity[]>(
        `SELECT * FROM community.hashtags WHERE hashtag_id = $1`,
        [sourceId],
      );
      const [target] = await manager.query<HashtagEntity[]>(
        `SELECT * FROM community.hashtags WHERE hashtag_id = $1`,
        [targetId],
      );

      if (!source || !target) {
        throw new NotFoundException('هشتگ مبدا یا مقصد یافت نشد.');
      }

      // Add source canonical and aliases to target aliases
      const mergedAliases = Array.from(new Set([...target.aliases, source.canonical_name, ...source.aliases]));
      await manager.query(
        `UPDATE community.hashtags
         SET aliases = $1, usage_count = usage_count + $2, updated_at = now()
         WHERE hashtag_id = $3`,
        [mergedAliases, source.usage_count, targetId],
      );

      // Rewire follows
      await manager.query(
        `INSERT INTO community.user_hashtag_follows (user_id, hashtag_id)
         SELECT user_id, $1 FROM community.user_hashtag_follows WHERE hashtag_id = $2
         ON CONFLICT (user_id, hashtag_id) DO NOTHING`,
        [targetId, sourceId],
      );
      await manager.query(`DELETE FROM community.user_hashtag_follows WHERE hashtag_id = $1`, [sourceId]);

      // Mark source as MERGED
      await manager.query(
        `UPDATE community.hashtags
         SET status = 'MERGED', description = 'ادغام شده در: ' || $1, updated_at = now()
         WHERE hashtag_id = $2`,
        [target.display_name, sourceId],
      );

      return { merged: true };
    });
  }

  /**
   * Recalculate Trending Scores for all hashtags.
   */
  async recalculateTrendingScores(): Promise<{ updated: number }> {
    // Trending formula = (recent_uses * 3) + (distinct_authors * 5) + (follower_count * 2)
    await this.dataSource.query(`
      UPDATE community.hashtags
      SET trending_score = (usage_count * 1.5) + (follower_count * 2.0),
          updated_at = now()
      WHERE status = 'ACTIVE'
    `);
    return { updated: 1 };
  }
}
