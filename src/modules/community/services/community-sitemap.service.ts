import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

export interface SitemapEntry {
  url: string;
  lastmod: string;
  changefreq: 'daily' | 'weekly' | 'monthly';
  priority: number;
}

export interface SlugRedirect {
  oldSlug: string;
  newSlug: string;
  targetPostId: string;
  statusCode: 301 | 302;
  createdAt: string;
}

const SITE_ORIGIN = 'https://yara.health';

@Injectable()
export class CommunitySitemapService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * Generates standard XML sitemap for search engines (Google, Bing).
   * Includes ONLY qualified, PUBLISHED long-form Articles.
   * Drafts, Pending Approval, Hidden, Removed, and transient posts are strictly excluded.
   */
  async generateSitemapXml(): Promise<string> {
    const articles = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT post_id, title, updated_at, created_at
       FROM community.community_posts
       WHERE status = 'PUBLISHED' AND post_type = 'ARTICLE'
       ORDER BY updated_at DESC`,
    );

    const urls: SitemapEntry[] = [
      {
        url: `${SITE_ORIGIN}/articles`,
        lastmod: new Date().toISOString(),
        changefreq: 'daily',
        priority: 1.0,
      },
    ];

    for (const art of articles) {
      const postId = art.post_id as string;
      const lastModDate = new Date((art.updated_at as string) || (art.created_at as string)).toISOString();
      urls.push({
        url: `${SITE_ORIGIN}/articles/${postId}`,
        lastmod: lastModDate,
        changefreq: 'weekly',
        priority: 0.8,
      });
    }

    const xmlUrls = urls
      .map(
        (u) => `  <url>
    <loc>${u.url}</loc>
    <lastmod>${u.lastmod}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority.toFixed(1)}</priority>
  </url>`,
      )
      .join('\n');

    return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${xmlUrls}
</urlset>`;
  }

  /**
   * Checks slug redirection.
   */
  async lookupRedirect(slug: string): Promise<SlugRedirect | null> {
    return null;
  }
}
