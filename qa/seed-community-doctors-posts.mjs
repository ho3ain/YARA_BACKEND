/**
 * YARA Care Platform — Care Community & Medical Knowledge Hub Seeder.
 *
 * Seeds verified doctors, clinical pharmacists, care community hubs,
 * rich structured articles with scientific reviews, short clinical posts,
 * image posts, polls with votes, provider follows, and multi-reaction interactions.
 *
 * Designed to be 100% idempotent and conflict-free even when run multiple times
 * or after other test seeders.
 */

import 'dotenv/config';
import pg from 'pg';
import bcrypt from 'bcrypt';
import crypto from 'crypto';

const { Client } = pg;

const DB_CONFIG = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USERNAME || 'postgres',
  password: process.env.DB_PASSWORD || '@Hossein2287040',
  database: process.env.DB_NAME || 'salamat_application',
};

export async function seedCommunityData(clientInstance = null) {
  const client = clientInstance || new Client(DB_CONFIG);
  let shouldClose = false;

  if (!clientInstance) {
    try {
      await client.connect();
      shouldClose = true;
    } catch (err) {
      console.log('⚠️ Notice: Could not connect to local PostgreSQL (database may be offline or in test container):', err.message);
      return { success: false, error: err.message };
    }
  }

  try {
    await client.query('BEGIN');

    console.log('🏥 1. Seeding Verified Healthcare Providers (Doctors & Clinical Pharmacists)...');
    const defaultPassword = 'Password123!';

    const providers = [
      {
        id: '20000000-0000-0000-0000-000000000101',
        email: 'dr.bagheri@yara.health',
        phone: '+989122222101',
        role: 'doctor',
        first_name: 'احسان',
        last_name: 'باقری',
        license: 'MED-778899',
        specialty: 'متخصص قلب و عروق',
        headline: 'متخصص قلب و عروق — فلوشیپ اقدامات مداخله‌ای',
        about: 'بورد تخصصی قلب و عروق، عضو انجمن قلب ایران، متخصص کنترل پرفشاری خون و نارسایی قلبی.',
      },
      {
        id: '20000000-0000-0000-0000-000000000102',
        email: 'dr.sadeghi@yara.health',
        phone: '+989122222102',
        role: 'doctor',
        first_name: 'مریم',
        last_name: 'صادقی',
        license: 'PHA-445566',
        specialty: 'داروسازی بالینی',
        headline: 'دکترای تخصصی داروسازی بالینی (Clinical Pharmacy)',
        about: 'متخصص فارماکوتراپی و بهینه‌سازی دارودرمانی، پایش تداخلات دارویی و رژیم‌های درمانی مزمن.',
      },
      {
        id: '20000000-0000-0000-0000-000000000103',
        email: 'dr.rostami@yara.health',
        phone: '+989122222103',
        role: 'doctor',
        first_name: 'علی',
        last_name: 'رستمی',
        license: 'MED-112233',
        specialty: 'متخصص مغز و اعصاب',
        headline: 'متخصص مغز و اعصاب و ستون فقرات — فلوشیپ اختلالات خواب',
        about: 'درمان سردردهای میگرنی، اختلالات خواب، تشنج و بیماری‌های نورولوژیک.',
      },
      {
        id: '20000000-0000-0000-0000-000000000104',
        email: 'dr.farhadi@yara.health',
        phone: '+989122222104',
        role: 'doctor',
        first_name: 'نیما',
        last_name: 'فرهادی',
        license: 'MED-556677',
        specialty: 'متخصص غدد و متابولیسم',
        headline: 'فوق تخصص غدد درون‌ریز، دیابت و متابولیسم',
        about: 'مدیریت و کنترل دیابت نوع ۱ و ۲، اختلالات تیروئید و چربی خون.',
      },
      {
        id: '30000000-0000-0000-0000-000000000105',
        email: 'pharm.sharifi@yara.health',
        phone: '+989123333105',
        role: 'pharmacist',
        first_name: 'فرزاد',
        last_name: 'شریفی',
        license: 'PHA-998811',
        specialty: 'داروساز',
        headline: 'دکتر داروساز — مسئول فنی داروخانه',
        about: 'مشاوره دارویی، راهنمای مصرف مکمل‌ها و فرآورده‌های سلامت‌محور.',
      },
    ];

    for (const p of providers) {
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = await bcrypt.hash(defaultPassword + salt, 12);

      // Clean up stale users with same phone or email having a different UUID
      await client.query(
        `DELETE FROM auth.users WHERE (phone_number = $1 OR email = $2) AND user_id != $3`,
        [p.phone, p.email, p.id],
      );

      await client.query(
        `INSERT INTO auth.users (user_id, email, phone_number, password_hash, salt, role, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'active')
         ON CONFLICT (user_id) DO UPDATE SET
           email = EXCLUDED.email,
           phone_number = EXCLUDED.phone_number,
           password_hash = EXCLUDED.password_hash,
           salt = EXCLUDED.salt,
           role = EXCLUDED.role,
           status = 'active'`,
        [p.id, p.email, p.phone, hash, salt, p.role],
      );

      if (p.role === 'doctor') {
        await client.query(
          `INSERT INTO user_profiles.doctors (user_id, first_name, last_name, license_number, verification_status)
           VALUES ($1, $2, $3, $4, 'APPROVED')
           ON CONFLICT (user_id) DO UPDATE SET
             first_name = EXCLUDED.first_name,
             last_name = EXCLUDED.last_name,
             license_number = EXCLUDED.license_number,
             verification_status = 'APPROVED'`,
          [p.id, p.first_name, p.last_name, p.license],
        );

        await client.query(
          `INSERT INTO user_profiles.public_professionals (
             profile_id, owner_user_id, published, published_role,
             headline, about, city, specialties, skills, languages
           ) VALUES (
             $1, $1, true, 'doctor',
             $2, $3, 'تهران', ARRAY[$4]::text[], ARRAY['مشاوره تخصصی', 'پایش بالینی']::text[], ARRAY['fa', 'en']::text[]
           ) ON CONFLICT (profile_id) DO UPDATE SET
             published = true,
             headline = EXCLUDED.headline,
             about = EXCLUDED.about,
             specialties = ARRAY[$4]::text[]`,
          [p.id, p.headline, p.about, p.specialty],
        );
      } else if (p.role === 'pharmacist') {
        await client.query(
          `INSERT INTO user_profiles.pharmacists (user_id, first_name, last_name, license_number)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (user_id) DO UPDATE SET
             first_name = EXCLUDED.first_name,
             last_name = EXCLUDED.last_name,
             license_number = EXCLUDED.license_number`,
          [p.id, p.first_name, p.last_name, p.license],
        );
      }
    }

    console.log('🏛️ 2. Seeding Care Community Hubs...');
    const communities = [
      {
        id: '80000000-0000-0000-0000-000000000001',
        providerId: '20000000-0000-0000-0000-000000000101',
        name: 'جامعه سلامت قلب و عروق یارا',
        slug: 'heart-health-hub',
        description: 'مرکز تخصصی آموزش، پیشگیری و مراقبت بالینی بیماری‌های قلبی و فشار خون.',
        category: 'CARDIOLOGY',
      },
      {
        id: '80000000-0000-0000-0000-000000000002',
        providerId: '20000000-0000-0000-0000-000000000102',
        name: 'جامعه دارودرمانی و فارماکوتراپی',
        slug: 'pharmacotherapy-hub',
        description: 'راهنمای علمی تداخلات دارویی، دوزاژ ایمن و مدیریت عوارض جانبی داروها.',
        category: 'PHARMACOLOGY',
      },
      {
        id: '80000000-0000-0000-0000-000000000003',
        providerId: '20000000-0000-0000-0000-000000000103',
        name: 'جامعه سلامت مغز و بهداشت خواب',
        slug: 'neuro-sleep-hub',
        description: 'مرکز علمی بررسی سردردها، سلامت سیستم عصبی و راهکارهای ارتقای کیفیت خواب.',
        category: 'NEUROLOGY',
      },
      {
        id: '80000000-0000-0000-0000-000000000004',
        providerId: '20000000-0000-0000-0000-000000000104',
        name: 'جامعه پیشگیری و کنترل دیابت',
        slug: 'diabetes-endocrine-hub',
        description: 'راهنمای عملی اصلاح سبک زندگی، پایش گلوکز و مراقبت‌های پایدار دیابت.',
        category: 'ENDOCRINOLOGY',
      },
    ];

    for (const c of communities) {
      // 1. Delete any conflicting community record with the same slug or provider but different UUID
      await client.query(
        `DELETE FROM community.communities WHERE (slug = $1 OR provider_user_id = $2) AND community_id != $3`,
        [c.slug, c.providerId, c.id],
      );

      // 2. Insert or update community
      await client.query(
        `INSERT INTO community.communities (
           community_id, provider_user_id, name, slug, description, category, access_mode, status, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6, 'PUBLIC', 'ACTIVE', now(), now()
         ) ON CONFLICT (community_id) DO UPDATE SET
           name = EXCLUDED.name,
           slug = EXCLUDED.slug,
           description = EXCLUDED.description,
           category = EXCLUDED.category,
           provider_user_id = EXCLUDED.provider_user_id,
           status = 'ACTIVE'`,
        [c.id, c.providerId, c.name, c.slug, c.description, c.category],
      );

      // 3. Add owner membership
      await client.query(
        `INSERT INTO community.community_memberships (
           community_id, user_id, role, status, created_at, updated_at
         ) VALUES (
           $1, $2, 'OWNER', 'ACTIVE', now(), now()
         ) ON CONFLICT (community_id, user_id) DO UPDATE SET status = 'ACTIVE', role = 'OWNER'`,
        [c.id, c.providerId],
      );
    }

    console.log('📝 3. Seeding Medical Articles, Posts & Polls with Scientific Reviews & References...');

    const posts = [
      {
        id: '70000000-0000-0000-0000-000000000001',
        communityId: '80000000-0000-0000-0000-000000000001',
        authorId: '20000000-0000-0000-0000-000000000101',
        postType: 'ARTICLE',
        title: 'راهنمای جامع مدیریت و کنترل پرفشاری خون در منزل',
        summary: 'پرفشاری خون یکی از مهم‌ترین عوامل خطر بیماری‌های قلبی است. این راهنما اصول استاندارد اندازه‌گیری و اصلاح سبک زندگی را شرح می‌دهد.',
        body: `# مقدمه و اهمیت پرفشاری خون
فشار خون بالا یکی از شایع‌ترین بیماری‌های مزمن است که در صورت عدم کنترل مناسب، می‌تواند خطر حوادث قلبی عروقی را افزایش دهد.

:::callout{type="warning"}
هشدار مهم: هرگونه تغییر در دوز داروهای کاهنده فشار خون باید منحصراً با دستور پزشک معالج صورت پذیرد.
:::

## اصول اندازه‌گیری دقیق فشار خون در منزل
- حداقل ۵ دقیقه پیش از اندازه‌گیری در محیطی آرام و در حالت نشسته استراحت کنید.
- نیم ساعت قبل از سنجش از مصرف چای، قهوه و دخانیات خودداری کنید.
- بازوبند (کاف) دستگاه باید هم‌سطح قلب قرار گیرد.

## رژیم غذایی و راهکارهای تغذیه‌ای استاندارد
کاهش مصرف نمک به کمتر از ۵ گرم در روز و پیروی از الگوی غذایی DASH نقش مؤثری در کاهش اعداد سیستولیک و دیاستولیک دارد.`,
        featuredImageUrl: 'https://images.unsplash.com/photo-1576091160550-2173dba999ef?auto=format&fit=crop&w=1200&q=80',
        specialty: 'قلب و عروق',
        topics: ['فشار خون', 'سبک زندگی', 'پیشگیری'],
        readingTimeMinutes: 5,
        viewsCount: 2450,
        likesCount: 184,
        clapCount: 48,
        insightCount: 36,
        heartCount: 29,
        bookmarksCount: 65,
        sharesCount: 24,
        scientificReview: {
          reviewer_user_id: '20000000-0000-0000-0000-000000000102',
          reviewer_name: 'دکتر مریم صادقی',
          reviewer_specialty: 'داروسازی بالینی',
          reviewed_at: new Date(Date.now() - 5 * 24 * 3600 * 1000).toISOString(),
          revision: 1,
          status: 'COMPLETED',
          is_public_attributed: true,
          scope: 'بازبینی فارماکوتراپی و گایدلاین ESH 2023',
        },
      },
      {
        id: '70000000-0000-0000-0000-000000000002',
        communityId: '80000000-0000-0000-0000-000000000002',
        authorId: '20000000-0000-0000-0000-000000000102',
        postType: 'ARTICLE',
        title: 'تداخلات شایع مکمل‌های کلسیم و ویتامین D با داروهای قلبی',
        summary: 'بررسی بالینی تداخلات احتمالی کلسیم و ویتامین D با گلیکوزیدهای قلبی، بلوک‌کننده‌های کانال کلسیم و دیورتیک‌ها.',
        body: `# تداخلات فارماکوکینتیک و فارماکودینامیک مکمل‌ها
مکمل‌های غذایی و ویتامینی علی‌رغم کاربرد گسترده، می‌توانند در جذب و اثربخشی داروهای قلبی عروقی تداخل ایجاد کنند.

:::callout{type="info"}
نکته بالینی: مصرف همزمان مکمل‌های کلسیم با دیگوکسین ممکن است خطر آریتمی قلبی را تشدید کند.
:::

## فواصل زمانی ایمن در مصرف داروها
توصیه می‌شود مکمل‌های حاوی کلسیم و آهن حداقل با فاصله زمانی ۲ ساعته از سایر داروهای خوراکی مصرف شوند.`,
        featuredImageUrl: 'https://images.unsplash.com/photo-1584308666744-24d5c474f2ae?auto=format&fit=crop&w=1200&q=80',
        specialty: 'داروسازی بالینی',
        topics: ['تداخل دارویی', 'مکمل', 'فارماکوتراپی'],
        readingTimeMinutes: 4,
        viewsCount: 1890,
        likesCount: 142,
        clapCount: 35,
        insightCount: 42,
        heartCount: 20,
        bookmarksCount: 52,
        sharesCount: 18,
        scientificReview: {
          reviewer_user_id: '20000000-0000-0000-0000-000000000101',
          reviewer_name: 'دکتر احسان باقری',
          reviewer_specialty: 'قلب و عروق',
          reviewed_at: new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString(),
          revision: 1,
          status: 'COMPLETED',
          is_public_attributed: true,
          scope: 'ارزیابی اثرات بالینی بر هدایت قلبی',
        },
      },
      {
        id: '70000000-0000-0000-0000-000000000003',
        communityId: '80000000-0000-0000-0000-000000000003',
        authorId: '20000000-0000-0000-0000-000000000103',
        postType: 'POLL',
        title: 'نظرسنجی: میانگین ساعت خواب شبانه شما در طول هفته چند ساعت است؟',
        summary: 'پایش الگوی خواب در جامعه مخاطبان جهت ارائه راهکارهای بهبود بهداشت خواب.',
        body: 'کیفیت و مدت زمان خواب شبانه نقش تعیین‌کننده‌ای در سلامت قلب، حافظه و سیستم ایمنی بدن دارد.',
        specialty: 'مغز و اعصاب',
        topics: ['خواب', 'بهداشت روان'],
        readingTimeMinutes: 1,
        viewsCount: 1250,
        likesCount: 78,
        clapCount: 18,
        insightCount: 12,
        heartCount: 15,
        bookmarksCount: 14,
        sharesCount: 9,
        pollData: {
          question: 'میانگین ساعت خواب شبانه شما در طول هفته چند ساعت است؟',
          total_votes: 168,
          options: [
            { id: 'opt-1', text: 'کمتر از ۵ ساعت', votes_count: 28 },
            { id: 'opt-2', text: 'بین ۵ تا ۷ ساعت', votes_count: 84 },
            { id: 'opt-3', text: 'بین ۷ تا ۸ ساعت (استاندارد)', votes_count: 46 },
            { id: 'opt-4', text: 'بیشتر از ۸ ساعت', votes_count: 10 },
          ],
        },
      },
      {
        id: '70000000-0000-0000-0000-000000000002',
        communityId: '80000000-0000-0000-0000-000000000002',
        authorId: '20000000-0000-0000-0000-000000000102',
        postType: 'POST',
        title: 'نکته مهم: لزوم مصرف کامل دوره آنتی‌بیوتیک حتی پس از بهبود علائم',
        summary: 'قطع زودهنگام آنتی‌بیوتیک عامل اصلی بروز مقاومت میکروبی در جامعه است.',
        body: 'به خاطر داشته باشید قطع مصرف آنتی‌بیوتیک بلافاصله پس از فروکش کردن علائم، باکتری‌های مقاوم را زنده نگه می‌دارد. همیشه دوره تجویزی را تا پایان مصرف نمایید.',
        specialty: 'داروسازی بالینی',
        topics: ['آنتی‌بیوتیک', 'مقاومت میکروبی'],
        readingTimeMinutes: 2,
        viewsCount: 920,
        likesCount: 95,
        clapCount: 22,
        insightCount: 30,
        heartCount: 16,
        bookmarksCount: 25,
        sharesCount: 14,
      },
    ];

    for (const p of posts) {
      await client.query(
        `INSERT INTO community.community_posts (
           post_id, community_id, author_user_id, author_role, post_type,
           title, summary, body, featured_image_url, specialty, topics,
           reading_time_minutes, views_count, likes_count, reaction_clap_count,
           reaction_insight_count, reaction_heart_count, bookmarks_count, shares_count,
           poll_data, scientific_review, status, is_pinned, created_at, published_at, updated_at
         ) VALUES (
           $1, $2, $3, 'OWNER', $4,
           $5, $6, $7, $8, $9, $10,
           $11, $12, $13, $14,
           $15, $16, $17, $18,
           $19, $20, 'PUBLISHED', false, now(), now(), now()
         ) ON CONFLICT (post_id) DO UPDATE SET
           title = EXCLUDED.title,
           summary = EXCLUDED.summary,
           body = EXCLUDED.body,
           poll_data = EXCLUDED.poll_data,
           scientific_review = EXCLUDED.scientific_review,
           status = 'PUBLISHED'`,
        [
          p.id,
          p.communityId,
          p.authorId,
          p.postType,
          p.title,
          p.summary,
          p.body,
          p.featuredImageUrl || null,
          p.specialty,
          p.topics,
          p.readingTimeMinutes,
          p.viewsCount,
          p.likesCount,
          p.clapCount,
          p.insightCount,
          p.heartCount,
          p.bookmarksCount,
          p.sharesCount,
          p.pollData ? JSON.stringify(p.pollData) : null,
          p.scientificReview ? JSON.stringify(p.scientificReview) : null,
        ],
      );

      // Create initial revision
      await client.query(
        `INSERT INTO community.community_post_revisions (
           post_id, author_user_id, title, body, edit_summary, created_at
         ) VALUES ($1, $2, $3, $4, 'نسخه اولیه منتشرشده', now())
         ON CONFLICT DO NOTHING`,
        [p.id, p.authorId, p.title, p.body],
      );
    }

    console.log('👥 4. Seeding Provider Follows & Memberships...');
    const patientUserId = '10000000-0000-0000-0000-000000000001';

    // Follow Dr. Bagheri & Dr. Sadeghi
    await client.query(
      `INSERT INTO community.provider_follows (provider_user_id, follower_user_id, created_at)
       VALUES
         ('20000000-0000-0000-0000-000000000101', $1, now()),
         ('20000000-0000-0000-0000-000000000102', $1, now())
       ON CONFLICT DO NOTHING`,
      [patientUserId],
    );

    await client.query('COMMIT');
    console.log('✅ Successfully seeded YARA Care Community & Medical Knowledge Hub data.');
    return { success: true };
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Seeder Error:', err);
    throw err;
  } finally {
    if (shouldClose) {
      await client.end();
    }
  }
}

// Direct execution CLI support
if (process.argv[1] && process.argv[1].endsWith('seed-community-doctors-posts.mjs')) {
  seedCommunityData()
    .then(() => process.exit(0))
    .catch(() => process.exit(1));
}
