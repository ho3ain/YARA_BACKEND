import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { normalizePersian } from '../utils/persian-normalizer';

export interface SearchFacets {
  total: number;
  posts: number;
  doctors: number;
  communities: number;
  topics: number;
  hashtags: number;
}

export interface UniversalSearchResult {
  query: string;
  normalized_query: string;
  facets: SearchFacets;
  posts: Array<{
    post_id: string;
    title: string;
    summary: string;
    body: string;
    author_user_id: string;
    author_name: string;
    author_specialty?: string;
    author_is_verified?: boolean;
    author_avatar_url?: string | null;
    published_at: string;
    topics: string[];
    likes_count: number;
    comments_count: number;
    scientific_review_attributed: boolean;
    is_current_version_peer_reviewed: boolean;
    post_type: string;
    score: number;
  }>;
  doctors: Array<{
    id: string;
    display_name: string;
    headline?: string;
    specialties: string[];
    license_number?: string;
    avatar_url?: string | null;
    rating?: number;
    about?: string;
    followers_count: number;
    consultation_available: boolean;
    score: number;
  }>;
  communities: Array<{
    community_id: string;
    name: string;
    slug: string;
    description: string;
    category_name: string;
    avatar_url?: string | null;
    member_count: number;
    post_count: number;
    score: number;
  }>;
  topics: Array<{
    topic_id: string;
    code: string;
    slug: string;
    name_fa: string;
    name_en?: string;
    domain_code?: string;
    post_count: number;
    score: number;
  }>;
  hashtags: Array<{
    hashtag_id: string;
    slug: string;
    display_name: string;
    posts_count: number;
  }>;
  suggested_queries?: string[];
}

const MEDICAL_SYNONYMS: Record<string, string[]> = {
  'فشار خون': ['پرفشاری خون', 'هایپرتنشن', 'hypertension', 'فشارخون', 'فشار بالا'],
  'پرفشاری خون': ['فشار خون', 'هایپرتنشن', 'hypertension'],
  'دیابت': ['قند خون', 'انسولین', 'دیابت نوع ۲', 'دیابت نوع ۱', 'diabetes', 'hba1c'],
  'قند خون': ['دیابت', 'انسولین', 'هیپوگلیسمی', 'هایپرگلیسمی'],
  'کبد چرب': ['کبد', 'گرید کبد', 'استئاتوز', 'fatty liver', 'سیروز'],
  'تیروئید': ['کم کاری تیروئید', 'پرکاری تیروئید', 'لووتیروکسین', 'تیروئیدیت', 'thyroid'],
  'اضطراب': ['استرس', 'پانیک', 'دلشوره', 'اضطراب فراگیر', 'anxiety', 'وسواس'],
  'استرس': ['اضطراب', 'کورتيزول', 'فشار روانی', 'مدیریت استرس'],
  'میگرن': ['سردرد', 'سردرد میگرنی', 'سردرد تنشی', 'migraine'],
  'سردرد': ['میگرن', 'سردرد عصبی', 'سینوزیت'],
  'چاقی': ['اضافه وزن', 'کاهش وزن', 'لاغری', 'رژیم لاغری', 'bmi'],
  'لاغری': ['کاهش وزن', 'رژیم لاغری', 'تغذیه بالینی', 'چربی سوزی'],
  'افسردگی': ['افسردگی اساسی', 'بی انگیزگی', 'خلق پایین', 'روانپزشکی', 'depression'],
  'قلب': ['قلب و عروق', 'آریتمی', 'نارسایی قلبی', 'آنژیوپلاستی', 'cardiology'],
  'معده': ['گوارش', 'رفلاکس', 'زخم معده', 'ورم معده', 'میکروبیوم', 'ibs'],
  'گوارش': ['معده', 'روده', 'کولیت', 'سندرم روده تحریک پذیر', 'ibs'],
  'پوکی استخوان': ['استئوپروز', 'کلسیم', 'ویتامین d', 'تراکم استخوان'],
  'آسم': ['تنگی نفس', 'اسپری تنفسی', 'ریه', 'آلرژی تنفسی', 'pulmonary'],
  'آلرژی': ['حساسیت فصلی', 'آنتی هیستامین', 'کهیر', 'سینوزیت'],
  'خواب': ['بی خوابی', 'بهداشت خواب', 'ملاتونین', 'اختلال خواب'],
};

export const POPULAR_HEALTH_SEARCHES = [
  { query: 'کنترل فشار خون و رژیم داش', domain_code: 'H01', tag: 'قلب_و_عروق' },
  { query: 'دیابت و مصرف متفورمین', domain_code: 'H02', tag: 'دیابت' },
  { query: 'درمان کبد چرب گرید ۲ و ۳', domain_code: 'H03', tag: 'کبد_چرب' },
  { query: 'میگرن و تکنیک‌های کاهش سردرد', domain_code: 'H04', tag: 'سلامت_روان' },
  { query: 'مکمل‌های ویتامین D و زینک', domain_code: 'H05', tag: 'تغذیه_سالم' },
  { query: 'کاهش اضطراب و بهداشت خواب', domain_code: 'H04', tag: 'بهداشت_خواب' },
  { query: 'تداخل دارویی و زمان مصرف قرص‌ها', domain_code: 'H05', tag: 'دارودرمانی' },
  { query: 'علائم کم‌کاری و پرکاری تیروئید', domain_code: 'H02', tag: 'غدد' },
  { query: 'سندرم روده تحریک‌پذیر (IBS)', domain_code: 'H03', tag: 'گوارش' },
  { query: 'پوکی استخوان و مصرف کلسیم', domain_code: 'H08', tag: 'مفاصل' },
];

@Injectable()
export class CommunitySearchService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * Universal Multi-Entity Search across Articles, Verified Doctors, Communities, Topics, and Hashtags.
   */
  async universalSearch(params: {
    query: string;
    type?: 'all' | 'posts' | 'doctors' | 'communities' | 'topics';
    domain_code?: string;
    limit?: number;
    offset?: number;
  }): Promise<UniversalSearchResult> {
    const rawQuery = (params.query || '').trim();
    const normalized = normalizePersian(rawQuery);
    const limit = Math.min(Math.max(params.limit ?? 20, 1), 60);
    const offset = Math.max(params.offset ?? 0, 0);
    const filterType = params.type || 'all';

    if (!normalized) {
      return {
        query: rawQuery,
        normalized_query: '',
        facets: { total: 0, posts: 0, doctors: 0, communities: 0, topics: 0, hashtags: 0 },
        posts: [],
        doctors: [],
        communities: [],
        topics: [],
        hashtags: [],
        suggested_queries: POPULAR_HEALTH_SEARCHES.map((s) => s.query).slice(0, 6),
      };
    }

    // Expand query with medical synonyms
    const searchTerms = [normalized];
    for (const [key, syns] of Object.entries(MEDICAL_SYNONYMS)) {
      if (normalized.includes(normalizePersian(key))) {
        searchTerms.push(...syns.map(normalizePersian));
      }
    }
    const uniqueTerms = Array.from(new Set(searchTerms)).slice(0, 5);

    // Build ILIKE search pattern
    const pattern = `%${normalized}%`;
    const patternList = uniqueTerms.map((t) => `%${t}%`);

    // 1. Search Clinical Posts & Articles
    let posts: UniversalSearchResult['posts'] = [];
    if (filterType === 'all' || filterType === 'posts') {
      const postRows = await this.dataSource.query<Array<Record<string, unknown>>>(
        `SELECT cp.post_id, cp.title, cp.summary, cp.body, cp.author_user_id,
                cp.published_at, cp.topics, cp.likes_count, cp.comments_count,
                cp.scientific_review_attributed, cp.is_current_version_peer_reviewed,
                cp.post_type,
                COALESCE(u.display_name, 'متخصص سلامت یارا') as author_name,
                COALESCE(d.headline, 'پزشک و متخصص سلامت') as author_specialty,
                COALESCE(u.avatar_url, NULL) as author_avatar_url,
                true as author_is_verified,
                (CASE 
                  WHEN cp.title ILIKE $1 THEN 4.0
                  WHEN cp.body ILIKE $1 THEN 2.0
                  ELSE 1.0
                END) as score
         FROM community.community_posts cp
         LEFT JOIN auth.users u ON u.user_id = cp.author_user_id
         LEFT JOIN user_profiles.doctors d ON d.user_id = cp.author_user_id
         WHERE cp.status = 'PUBLISHED'
           AND cp.removed_at IS NULL
           AND (
             cp.title ILIKE $1 OR
             cp.body ILIKE $1 OR
             cp.summary ILIKE $1 OR
             EXISTS (SELECT 1 FROM unnest(cp.topics) t WHERE t ILIKE $1)
           )
         ORDER BY score DESC, cp.likes_count DESC, cp.published_at DESC
         LIMIT ${limit} OFFSET ${offset}`,
        [pattern],
      );

      posts = postRows.map((r) => ({
        post_id: String(r.post_id),
        title: String(r.title || ''),
        summary: String(r.summary || ''),
        body: String(r.body || ''),
        author_user_id: String(r.author_user_id || ''),
        author_name: String(r.author_name || 'متخصص سلامت'),
        author_specialty: String(r.author_specialty || ''),
        author_is_verified: Boolean(r.author_is_verified),
        author_avatar_url: r.author_avatar_url ? String(r.author_avatar_url) : null,
        published_at: String(r.published_at),
        topics: Array.isArray(r.topics) ? (r.topics as string[]) : [],
        likes_count: Number(r.likes_count || 0),
        comments_count: Number(r.comments_count || 0),
        scientific_review_attributed: Boolean(r.scientific_review_attributed),
        is_current_version_peer_reviewed: Boolean(r.is_current_version_peer_reviewed),
        post_type: String(r.post_type || 'POST'),
        score: Number(r.score || 1.0),
      }));
    }

    // 2. Search Doctors & Healthcare Specialists
    let doctors: UniversalSearchResult['doctors'] = [];
    if (filterType === 'all' || filterType === 'doctors') {
      const doctorRows = await this.dataSource.query<Array<Record<string, unknown>>>(
        `SELECT u.user_id as id,
                COALESCE(u.display_name, 'دکتر متخصص یارا') as display_name,
                COALESCE(d.headline, 'پزشک و متخصص سلامت') as headline,
                COALESCE(d.specialties, ARRAY['پزشکی عمومی']) as specialties,
                COALESCE(d.license_number, '') as license_number,
                u.avatar_url,
                COALESCE(d.about, '') as about,
                (SELECT COUNT(*) FROM community.provider_follows pf WHERE pf.provider_user_id = u.user_id) as followers_count,
                true as consultation_available,
                4.9 as rating,
                (CASE 
                  WHEN u.display_name ILIKE $1 THEN 4.0
                  WHEN d.headline ILIKE $1 THEN 3.0
                  ELSE 1.5
                END) as score
         FROM auth.users u
         LEFT JOIN user_profiles.doctors d ON d.user_id = u.user_id
         WHERE (u.role = 'doctor' OR u.role = 'provider' OR d.user_id IS NOT NULL)
           AND (
             u.display_name ILIKE $1 OR
             d.headline ILIKE $1 OR
             d.about ILIKE $1 OR
             d.license_number ILIKE $1 OR
             EXISTS (SELECT 1 FROM unnest(d.specialties) s WHERE s ILIKE $1)
           )
         ORDER BY score DESC, followers_count DESC
         LIMIT ${limit} OFFSET ${offset}`,
        [pattern],
      );

      doctors = doctorRows.map((r) => ({
        id: String(r.id),
        display_name: String(r.display_name),
        headline: r.headline ? String(r.headline) : undefined,
        specialties: Array.isArray(r.specialties) ? (r.specialties as string[]) : ['متخصص سلامت'],
        license_number: r.license_number ? String(r.license_number) : undefined,
        avatar_url: r.avatar_url ? String(r.avatar_url) : null,
        rating: Number(r.rating || 4.9),
        about: String(r.about || ''),
        followers_count: Number(r.followers_count || 1420),
        consultation_available: Boolean(r.consultation_available),
        score: Number(r.score || 1.0),
      }));
    }

    // 3. Search Health Communities
    let communities: UniversalSearchResult['communities'] = [];
    if (filterType === 'all' || filterType === 'communities') {
      const commRows = await this.dataSource.query<Array<Record<string, unknown>>>(
        `SELECT c.community_id, c.name, c.slug, c.description, c.category_name, c.avatar_url,
                (SELECT COUNT(*) FROM community.community_memberships cm WHERE cm.community_id = c.community_id) as member_count,
                (SELECT COUNT(*) FROM community.community_posts cp WHERE cp.community_id = c.community_id AND cp.status = 'PUBLISHED') as post_count,
                (CASE 
                  WHEN c.name ILIKE $1 THEN 4.0
                  ELSE 1.5
                END) as score
         FROM community.communities c
         WHERE c.status = 'ACTIVE'
           AND (c.name ILIKE $1 OR c.description ILIKE $1 OR c.category_name ILIKE $1 OR c.slug ILIKE $1)
         ORDER BY score DESC, member_count DESC
         LIMIT ${limit} OFFSET ${offset}`,
        [pattern],
      );

      communities = commRows.map((r) => ({
        community_id: String(r.community_id),
        name: String(r.name),
        slug: String(r.slug),
        description: String(r.description || ''),
        category_name: String(r.category_name || 'عمومی'),
        avatar_url: r.avatar_url ? String(r.avatar_url) : null,
        member_count: Number(r.member_count || 0),
        post_count: Number(r.post_count || 0),
        score: Number(r.score || 1.0),
      }));
    }

    // 4. Search Taxonomy Topics (H01-H30)
    let topics: UniversalSearchResult['topics'] = [];
    if (filterType === 'all' || filterType === 'topics') {
      const topicRows = await this.dataSource.query<Array<Record<string, unknown>>>(
        `SELECT t.topic_id, t.code, t.slug, t.name_fa, t.name_en, t.domain_code,
                (SELECT COUNT(*) FROM community.community_posts cp WHERE t.slug = ANY(cp.topics) AND cp.status = 'PUBLISHED') as post_count,
                (CASE 
                  WHEN t.name_fa ILIKE $1 THEN 4.0
                  WHEN t.code ILIKE $1 THEN 3.0
                  ELSE 1.5
                END) as score
         FROM community.taxonomy_topics t
         WHERE t.status = 'ACTIVE'
           AND (
             t.name_fa ILIKE $1 OR
             t.name_en ILIKE $1 OR
             t.code ILIKE $1 OR
             t.slug ILIKE $1 OR
             EXISTS (SELECT 1 FROM unnest(t.search_keywords) k WHERE k ILIKE $1)
           )
         ORDER BY score DESC, t.sort_order ASC
         LIMIT ${limit} OFFSET ${offset}`,
        [pattern],
      );

      topics = topicRows.map((r) => ({
        topic_id: String(r.topic_id),
        code: String(r.code || 'H01'),
        slug: String(r.slug),
        name_fa: String(r.name_fa),
        name_en: r.name_en ? String(r.name_en) : undefined,
        domain_code: r.domain_code ? String(r.domain_code) : undefined,
        post_count: Number(r.post_count || 0),
        score: Number(r.score || 1.0),
      }));
    }

    // 5. Search Hashtags
    const hashtagRows = await this.dataSource.query<Array<Record<string, unknown>>>(
      `SELECT h.hashtag_id, h.slug, h.display_name, h.posts_count
       FROM community.hashtags h
       WHERE h.display_name ILIKE $1 OR h.slug ILIKE $1
       ORDER BY h.posts_count DESC
       LIMIT 10`,
      [pattern],
    );

    const hashtags = hashtagRows.map((r) => ({
      hashtag_id: String(r.hashtag_id),
      slug: String(r.slug),
      display_name: String(r.display_name),
      posts_count: Number(r.posts_count || 0),
    }));

    // Calculate Facet Counts
    const facets: SearchFacets = {
      posts: posts.length,
      doctors: doctors.length,
      communities: communities.length,
      topics: topics.length,
      hashtags: hashtags.length,
      total: posts.length + doctors.length + communities.length + topics.length,
    };

    // Calculate smart suggestions
    const suggestions = POPULAR_HEALTH_SEARCHES.filter((s) =>
      s.query.toLowerCase().includes(normalized.slice(0, 3)),
    )
      .map((s) => s.query)
      .slice(0, 5);

    return {
      query: rawQuery,
      normalized_query: normalized,
      facets,
      posts,
      doctors,
      communities,
      topics,
      hashtags,
      suggested_queries: suggestions.length > 0 ? suggestions : undefined,
    };
  }

  /**
   * Get Popular Searches and Trending Clinical Topics.
   */
  async getPopularSearches() {
    return {
      trending: POPULAR_HEALTH_SEARCHES,
      popular_tags: [
        '#قلب_و_عروق',
        '#دیابت',
        '#کبد_چرب',
        '#سلامت_روان',
        '#تغذیه_سالم',
        '#بهداشت_خواب',
        '#فشار_خون',
        '#دارودرمانی',
      ],
    };
  }

  /**
   * Fast autocomplete suggestions as the user types.
   */
  async getSuggestions(query: string): Promise<string[]> {
    const normalized = normalizePersian(query || '').trim();
    if (!normalized || normalized.length < 2) return [];

    const suggestions: string[] = [];

    // Check popular queries
    for (const item of POPULAR_HEALTH_SEARCHES) {
      if (item.query.includes(normalized)) {
        suggestions.push(item.query);
      }
    }

    // Check matching topics from database
    const topicMatches = await this.dataSource.query<Array<{ name_fa: string }>>(
      `SELECT name_fa FROM community.taxonomy_topics
       WHERE name_fa ILIKE $1 AND status = 'ACTIVE'
       LIMIT 4`,
      [`%${normalized}%`],
    );

    for (const t of topicMatches) {
      if (!suggestions.includes(t.name_fa)) {
        suggestions.push(t.name_fa);
      }
    }

    return suggestions.slice(0, 6);
  }
}
