/**
 * YARA — Manual-testing DB seed for doctor appointment booking.
 *
 * Creates fully authorized, product-approved doctors plus real future booking
 * slots for every doctor in the FEAT-003 D-7 list (TASK-BE-002), plus the
 * listed pharmacist accounts, in PostgreSQL so a reviewer can manually simulate:
 *   GET  /booking/providers/:providerUserId/services
 *   GET  /booking/providers/:providerUserId/availability?service_type_key=in_person_visit
 *   POST /booking/holds
 *
 * Everything is deterministic (fixed UUIDs) and idempotent. Every row is
 * upserted with an explicit SELECT + INSERT/UPDATE (no conflict-target clauses),
 * so partial/missing unique indexes never break the run. The seed follows the
 * provider trust workflow enforced by DB triggers (submitted -> verified
 * claims, approval authority via `app.user_id`, version bumps) and is meant
 * ONLY for a local / staging manual-test database — it explicitly approves the
 * catalog and trust chain rows that migrations 2051/2052 intentionally leave
 * pending. Never run it on production.
 *
 * Usage:
 *   node qa/seed-doctor-booking-slots.mjs
 *   node qa/seed-doctor-booking-slots.mjs --cleanup --yes
 */

import 'dotenv/config';
import pg from 'pg';
import bcrypt from 'bcrypt';

const { Client } = pg;

export const DOCTOR_BOOKING_SEED = {
  password: 'Password123!',
  doctor: {
    user_id: '70000000-0000-0000-0000-000000000701',
    email: 'dr.booking@yara.health',
    phone: '+989127777701',
    first_name: 'علیرضا',
    last_name: 'عمرانی',
    license_number: 'MED-BOOK-701',
  },
  admin: {
    user_id: '70000000-0000-0000-0000-000000000703',
    email: 'admin.booking@yara.health',
    phone: '+989127777703',
  },
  patient: {
    user_id: '70000000-0000-0000-0000-000000000702',
    email: 'patient.booking@yara.health',
    phone: '+989127777702',
    first_name: 'سارا',
    last_name: 'رستمی',
  },
  // FEAT-003 D-7 care staff. Both Sharifi accounts are kept as separate
  // deterministic accounts (separate emails), exactly as in the source
  // seeds (seed-community-doctors-posts.mjs / seed-manual-testing.mjs).
  pharmacists: [
    {
      user_id: '30000000-0000-0000-0000-000000000105',
      email: 'pharm.sharifi@yara.health',
      phone: '+989123333105',
      first_name: 'فرزاد',
      last_name: 'شریفی',
      license_number: 'PHA-998811',
    },
    {
      user_id: '30000000-0000-0000-0000-000000000001',
      email: 'pharmacist@yara.care',
      phone: '+989123333331',
      first_name: 'فرزاد',
      last_name: 'شریفی',
      license_number: 'PHA-998877',
    },
  ],
  service: {
    service_type_id: '80000000-0000-0000-0000-000000000801',
    domain: 'medical_services',
    key: 'in_person_visit',
    name_fa: 'ویزیت حضوری در مطب',
    amount_minor: 3500000,
    commission_bps: 1500,
    duration_minutes: 30,
    buffer_after_minutes: 10,
    hold_ttl_minutes: 15,
  },
  application_id: '90000000-0000-0000-0000-000000000901',
  submission_revision: 1,
  catalog_entry_ids: [
    'a1000000-0000-0000-0000-000000000a01',
    'a1000000-0000-0000-0000-000000000a02',
  ],
  evidence_document_ids: [
    'a2000000-0000-0000-0000-000000000a01',
    'a2000000-0000-0000-0000-000000000a02',
  ],
  location_id: 'b1000000-0000-0000-0000-000000000b01',
  slot_days_ahead: 7,
  slots_per_day: 4,
  /**
   * Rich public doctor profiles so the directory and every doctor profile
   * screen can be tested end-to-end (identity, about, resume, awards, reviews,
   * services and booking). The first four IDs match the existing community
   * doctor seed so running both seeders stays consistent.
   */
  publicProfiles: [
    {
      user_id: '70000000-0000-0000-0000-000000000701',
      profile_id: 'c7000000-0000-0000-0000-000000000c01',
      email: 'dr.booking@yara.health',
      phone: '+989127777701',
      first_name: 'علیرضا',
      last_name: 'عمرانی',
      license_number: 'MED-BOOK-701',
      headline: 'متخصص قلب و عروق — ویزیت حضوری و مشاوره تخصصی',
      about:
        'متخصص قلب و عروق با سابقه بالینی در مراکز درمانی تهران. تمرکز بر پیشگیری و درمان پرفشاری خون، نارسایی قلبی و آریتمی‌ها بر اساس گایدلاین‌های روز.',
      city: 'تهران',
      practice_address: 'تهران، خیابان ولیعصر، پلاک ۱۲۳۴، مطب دکتر عمرانی',
      specialties: ['قلب و عروق', 'پرفشاری خون', 'آریتمی'],
      skills: ['اکوکاردیوگرافی', 'نوار قلب', 'مدیریت دارودرمانی قلبی'],
      languages: ['فارسی', 'انگلیسی'],
      experience: [
        {
          title: 'متخصص قلب و عروق',
          organization: 'بیمارستان قلب تهران',
          period: '۱۳۹۸ – اکنون',
          description: 'ویزیت سرپایی، پایش بیماران قلبی و اجرای programs پیشگیری.',
        },
        {
          title: 'فلوشیپ اقدامات مداخله‌ای قلب',
          organization: 'مرکز آموزشی درمانی شریعتی',
          period: '۱۳۹۵ – ۱۳۹۸',
          description: 'آموزش و participation در آنژیوپلاستی و کاتتریزاسیون قلبی.',
        },
      ],
      education: [
        {
          title: 'دوره تخصصی قلب و عروق',
          organization: 'دانشگاه علوم پزشکی تهران',
          period: '۱۳۹۱ – ۱۳۹۵',
          description: 'بورد تخصصی قلب و عروق.',
        },
        {
          title: 'دکترای پزشکی عمومی',
          organization: 'دانشگاه علوم پزشکی ایران',
          period: '۱۳۸۵ – ۱۳۹۱',
          description: 'فارغ‌التحصیل پزشکی عمومی.',
        },
      ],
      awards: [
        {
          title: 'پژوهشگر برتر بالینی',
          organization: 'انجمن قلب ایران',
          period: '۱۴۰۱',
          description: 'برای پژوهش در زمینه کنترل پرفشاری خون.',
        },
      ],
    },
    {
      user_id: '20000000-0000-0000-0000-000000000101',
      profile_id: 'c7000000-0000-0000-0000-000000000c02',
      email: 'dr.bagheri@yara.health',
      phone: '+989122222101',
      first_name: 'احسان',
      last_name: 'باقری',
      license_number: 'MED-778899',
      headline: 'متخصص قلب و عروق — فلوشیپ اقدامات مداخله‌ای',
      about:
        'بورد تخصصی قلب و عروق، عضو انجمن قلب ایران، متخصص کنترل پرفشاری خون و نارسایی قلبی.',
      city: 'تهران',
      practice_address: 'تهران، خیابان کریم‌خان زند، پلاک ۵۵',
      specialties: ['قلب و عروق', 'مداخلات قلبی', 'نارسایی قلبی'],
      skills: ['آنژیوپلاستی', 'اکوکاردیوگرافی', 'پایش فشار خون'],
      languages: ['فارسی', 'انگلیسی'],
      experience: [
        {
          title: 'متخصص مداخلات قلبی',
          organization: 'بیمارستان قلب تهران',
          period: '۱۳۹۶ – اکنون',
          description: 'انجام آنژیوپلاستی و پیگیری بیماران قلبی.',
        },
      ],
      education: [
        {
          title: 'فلوشیپ مداخلات قلبی',
          organization: 'دانشگاه علوم پزشکی تهران',
          period: '۱۳۹۳ – ۱۳۹۶',
          description: 'پایان دوره فلوشیپ اقدامات مداخله‌ای.',
        },
      ],
      awards: [
        {
          title: 'جایزه پژوهش بالینی',
          organization: 'انجمن قلب ایران',
          period: '۱۴۰۰',
          description: 'مطالعه کیفیت زندگی پس از مداخله قلبی.',
        },
      ],
    },
    {
      // Matches the community-doctor seed (dr.sadeghi) so every doctor that
      // already exists in YARA has a complete, testable public profile.
      user_id: '20000000-0000-0000-0000-000000000102',
      profile_id: 'c7000000-0000-0000-0000-000000000c05',
      email: 'dr.sadeghi@yara.health',
      phone: '+989122222102',
      first_name: 'مریم',
      last_name: 'صادقی',
      license_number: 'PHA-445566',
      headline: 'دکترای تخصصی داروسازی بالینی — فارماکوتراپی و بهینه‌سازی دارودرمانی',
      about:
        'متخصص فارماکوتراپی و بهینه‌سازی دارودرمانی، پایش تداخلات دارویی و رژیم‌های درمانی مزمن با تمرکز بر ایمنی دارویی سالمندان و بیماران چنددارویی.',
      city: 'تهران',
      practice_address: 'تهران، خیابان انقلاب، ساختمان پزشکان فارابی، طبقه ۲',
      specialties: ['داروسازی بالینی', 'فارماکوتراپی', 'مدیریت دارودرمانی'],
      skills: ['بازبینی نسخه و تداخلات دارویی', 'پایش دارودرمانی مزمن', 'مشاوره مصرف دارو'],
      languages: ['فارسی', 'انگلیسی'],
      experience: [
        {
          title: 'داروساز بالینی ارشد',
          organization: 'بیمارستان شریعتی',
          period: '۱۳۹۷ – اکنون',
          description: 'پایش دارودرمانی بیماران بستری و سرپایی و کمیته فارماکوتراپی.',
        },
        {
          title: 'مشاور دارویی کلینیک چنددارویی',
          organization: 'مرکز سلامت تهران',
          period: '۱۳۹۳ – ۱۳۹۷',
          description: 'بازبینی نسخه‌های چنددارویی و آموزش بیمار برای مصرف ایمن.',
        },
      ],
      education: [
        {
          title: 'دکترای تخصصی داروسازی بالینی (PharmD تخصصی)',
          organization: 'دانشگاه علوم پزشکی تهران',
          period: '۱۳۹۰ – ۱۳۹۳',
          description: 'تخصص فارماکوتراپی و داروسازی بالینی.',
        },
        {
          title: 'دکترای داروسازی عمومی',
          organization: 'دانشگاه علوم پزشکی ایران',
          period: '۱۳۸۴ – ۱۳۹۰',
          description: 'فارغ‌التحصیل داروسازی عمومی.',
        },
      ],
      awards: [
        {
          title: 'داروساز بالینی برتر سال',
          organization: 'انجمن داروسازان بالینی ایران',
          period: '۱۴۰۱',
          description: 'برای برنامه کاهش تداخلات دارویی در بیماران چنددارویی.',
        },
      ],
    },
    {
      user_id: '20000000-0000-0000-0000-000000000103',
      profile_id: 'c7000000-0000-0000-0000-000000000c03',
      email: 'dr.rostami@yara.health',
      phone: '+989122222103',
      first_name: 'علی',
      last_name: 'رستمی',
      license_number: 'MED-112233',
      headline: 'متخصص مغز و اعصاب — فلوشیپ اختلالات خواب',
      about:
        'درمان سردردهای میگرنی، اختلالات خواب، تشنج و بیماری‌های نورولوژیک با رویکرد جامع و پایش طولانی‌مدت.',
      city: 'تهران',
      practice_address: 'تهران، خیابان مطهری، پلاک ۸۸',
      specialties: ['مغز و اعصاب', 'سردرد و میگرن', 'اختلالات خواب'],
      skills: ['EEG', 'بررسی اختلالات خواب', 'درمان میگرن'],
      languages: ['فارسی', 'انگلیسی'],
      experience: [
        {
          title: 'متخصص مغز و اعصاب',
          organization: 'بیمارستان کسری',
          period: '۱۳۹۴ – اکنون',
          description: 'ویزیت نورولوژی و کلینیک سردرد.',
        },
      ],
      education: [
        {
          title: 'دوره تخصصی نورولوژی',
          organization: 'دانشگاه علوم پزشکی شهید بهشتی',
          period: '۱۳۸۹ – ۱۳۹۴',
          description: 'بورد تخصصی مغز و اعصاب.',
        },
        {
          title: 'دکترای پزشکی عمومی',
          organization: 'دانشگاه علوم پزشکی تهران',
          period: '۱۳۸۲ – ۱۳۸۹',
          description: 'فارغ‌التحصیل پزشکی عمومی.',
        },
      ],
      awards: [
        {
          title: 'پژوهشگر برتر اختلالات خواب',
          organization: 'انجمن مغز و اعصاب ایران',
          period: '۱۴۰۲',
          description: 'برای پژوهش بالینی در درمان شناختی رفتاری بی‌خوابی.',
        },
      ],
    },
    {
      user_id: '20000000-0000-0000-0000-000000000104',
      profile_id: 'c7000000-0000-0000-0000-000000000c04',
      email: 'dr.farhadi@yara.health',
      phone: '+989122222104',
      first_name: 'نیما',
      last_name: 'فرهادی',
      license_number: 'MED-556677',
      headline: 'فوق تخصص غدد درون‌ریز، دیابت و متابولیسم',
      about:
        'مدیریت و کنترل دیابت نوع ۱ و ۲، اختلالات تیروئید و چربی خون با برنامه درمانی شخصی‌سازی‌شده.',
      city: 'تهران',
      practice_address: 'تهران، خیابان نیاوران، پلاک ۲۱',
      specialties: ['غدد و متابولیسم', 'دیابت', 'تیروئید'],
      skills: ['پایش قند خون', 'مدیریت انسولین', 'تغذیه درمانی دیابت'],
      languages: ['فارسی', 'انگلیسی'],
      experience: [
        {
          title: 'فوق تخصص غدد',
          organization: 'بیمارستان شریعتی',
          period: '۱۳۹۵ – اکنون',
          description: 'کلینیک دیابت و اختلالات متابولیک.',
        },
      ],
      education: [
        {
          title: 'فلوشیپ غدد درون‌ریز و متابولیسم',
          organization: 'دانشگاه علوم پزشکی تهران',
          period: '۱۳۹۲ – ۱۳۹۵',
          description: 'بورد فوق تخصصی غدد.',
        },
        {
          title: 'دکترای پزشکی عمومی',
          organization: 'دانشگاه علوم پزشکی ایران',
          period: '۱۳۸۴ – ۱۳۹۱',
          description: 'فارغ‌التحصیل پزشکی عمومی.',
        },
      ],
      awards: [
        {
          title: 'پژوهشگر برتر دیابت',
          organization: 'انجمن غدد ایران',
          period: '۱۴۰۱',
          description: 'برای برنامه پایش و کنترل دیابت در مراقبت اولیه.',
        },
      ],
    },
    {
      // Identity/specialty facts from seed-manual-testing.mjs (dr.rezaei);
      // remaining profile text is deterministic manual-test seed data.
      user_id: '20000000-0000-0000-0000-000000000001',
      profile_id: 'c7000000-0000-0000-0000-000000000c06',
      email: 'dr.rezaei@yara.care',
      phone: '+989122222221',
      first_name: 'حمیدرضا',
      last_name: 'رضایی',
      license_number: 'MED-110022',
      headline: 'متخصص قلب و عروق',
      about:
        'دارای بورد تخصصی و سابقه مشاوره آنلاین در پلتفرم یارا؛ تمرکز بر پایش بیماران قلبی و کنترل فشار خون.',
      city: 'تهران',
      practice_address: 'تهران، مطب دکتر رضایی (داده تست دستی)',
      specialties: ['قلب و عروق'],
      skills: ['مشاوره تخصصی', 'پایش بالینی'],
      languages: ['فارسی', 'انگلیسی'],
      experience: [
        {
          title: 'متخصص قلب و عروق',
          organization: 'مرکز درمانی تهران (تست دستی)',
          period: '۱۳۹۵ – اکنون',
          description: 'ویزیت سرپایی و پیگیری بیماران قلبی (داده تست دستی).',
        },
      ],
      education: [
        {
          title: 'دوره تخصصی قلب و عروق',
          organization: 'دانشگاه علوم پزشکی تهران (تست دستی)',
          period: '۱۳۹۰ – ۱۳۹۵',
          description: 'بورد تخصصی قلب و عروق (داده تست دستی).',
        },
      ],
      awards: [
        {
          title: 'جایزه پژوهشی (تست دستی)',
          organization: 'انجمن قلب ایران (تست دستی)',
          period: '۱۴۰۱',
          description: 'داده تست دستی.',
        },
      ],
    },
    {
      // Identity/specialty facts from seed-manual-testing.mjs (dr.tehrani);
      // remaining profile text is deterministic manual-test seed data.
      user_id: '20000000-0000-0000-0000-000000000002',
      profile_id: 'c7000000-0000-0000-0000-000000000c07',
      email: 'dr.tehrani@yara.care',
      phone: '+989122222222',
      first_name: 'مریم',
      last_name: 'تهرانی',
      license_number: 'MED-334455',
      headline: 'متخصص مغز و اعصاب',
      about:
        'دارای بورد تخصصی و سابقه مشاوره آنلاین در پلتفرم یارا؛ تمرکز بر بیماری‌های نورولوژیک و پایش طولانی‌مدت.',
      city: 'تهران',
      practice_address: 'تهران، مطب دکتر تهرانی (داده تست دستی)',
      specialties: ['مغز و اعصاب'],
      skills: ['مشاوره تخصصی', 'پایش بالینی'],
      languages: ['فارسی', 'انگلیسی'],
      experience: [
        {
          title: 'متخصص مغز و اعصاب',
          organization: 'مرکز درمانی تهران (تست دستی)',
          period: '۱۳۹۵ – اکنون',
          description: 'ویزیت نورولوژی و پیگیری بیماران (داده تست دستی).',
        },
      ],
      education: [
        {
          title: 'دوره تخصصی مغز و اعصاب',
          organization: 'دانشگاه علوم پزشکی تهران (تست دستی)',
          period: '۱۳۹۰ – ۱۳۹۵',
          description: 'بورد تخصصی مغز و اعصاب (داده تست دستی).',
        },
      ],
      awards: [
        {
          title: 'جایزه پژوهشی (تست دستی)',
          organization: 'انجمن مغز و اعصاب ایران (تست دستی)',
          period: '۱۴۰۱',
          description: 'داده تست دستی.',
        },
      ],
    },
  ],
};

/**
 * The seed is for local/staging manual-test databases only (TASK-BE-002
 * rule): refuse to run when NODE_ENV is exactly 'production'. Checked
 * before any connection is opened.
 */
export function assertSeedEnvironmentAllowed(env = process.env) {
  if (env.NODE_ENV === 'production') {
    throw new Error(
      'Refusing to run the doctor booking seed in production (NODE_ENV=production). ' +
        'This seed is for local/staging manual-test databases only.',
    );
  }
}

const pad12 = (n) => String(n).padStart(12, '0');

/**
 * Deterministic per-doctor row ids (TASK-BE-002). Index 0 is the original
 * seed doctor and keeps its legacy ids exactly, so existing manual-test
 * databases keep resolving the same rows. Every later doctor gets its own
 * non-overlapping block (application/submission/claims/evidence/
 * authorization/location/windows), all derived from the block base so
 * reruns re-select the same rows instead of inserting duplicates.
 */
export function doctorSeedIds(index, cfg = DOCTOR_BOOKING_SEED) {
  if (index === 0) {
    return {
      application_id: cfg.application_id,
      submission_id: '90000000-0000-0000-0000-000000000902',
      evidence_document_ids: cfg.evidence_document_ids,
      claim_base_suffixes: { identity: 911, credential: 912 },
      authorization_id: 'f1000000-0000-0000-0000-000000000f01',
      location_id: cfg.location_id,
      window_ids: [
        'e2000000-0000-0000-0000-000000000e02',
        'e2000000-0000-0000-0000-000000000e03',
        'e2000000-0000-0000-0000-000000000e04',
        'e2000000-0000-0000-0000-000000000e05',
        'e2000000-0000-0000-0000-000000000e06',
        'e2000000-0000-0000-0000-000000000e07',
      ],
    };
  }
  const block = 1000 + index * 100;
  return {
    application_id: `90000000-0000-0000-0000-${pad12(block + 1)}`,
    submission_id: `90000000-0000-0000-0000-${pad12(block + 2)}`,
    evidence_document_ids: [
      `a2000000-0000-0000-0000-${pad12(block + 21)}`,
      `a2000000-0000-0000-0000-${pad12(block + 22)}`,
    ],
    claim_base_suffixes: { identity: block + 11, credential: block + 12 },
    authorization_id: `f1000000-0000-0000-0000-${pad12(block + 31)}`,
    location_id: `b1000000-0000-0000-0000-${pad12(block + 41)}`,
    window_ids: [52, 53, 54, 55, 56, 57].map(
      (n) => `e2000000-0000-0000-0000-${pad12(block + n)}`,
    ),
  };
}

/**
 * Every FEAT-003 D-7 doctor account that must be bookable: the original
 * seed doctor plus every rich public-profile doctor (community-seed
 * doctors and the manual-testing doctors). One deterministic entry per
 * person; the entry carries the same identity/practice fields the
 * public-profile step writes, plus its deterministic trust/booking ids.
 */
export function bookingDoctorSeedEntries(cfg = DOCTOR_BOOKING_SEED) {
  return cfg.publicProfiles.map((doc, index) => ({
    ...doc,
    seedIds: doctorSeedIds(index, cfg),
    location_title:
      index === 0
        ? 'مطب دکتر عمرانی'
        : `مطب دکتر ${doc.first_name} ${doc.last_name}`,
  }));
}

const DB_CONFIG = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USERNAME || 'postgres',
  // Never hardcode a database password; set DB_PASSWORD in YARA_BACKEND/.env
  // or pass it in the shell environment.
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'salamat_application',
};

async function exists(client, table, where, params) {
  const res = await client.query(
    `SELECT 1 FROM ${table} WHERE ${where} LIMIT 1`,
    params,
  );
  return res.rowCount > 0;
}

async function upsertUser(client, user, role) {
  const salt = 'yara-booking-seed-salt';
  const hash = await bcrypt.hash(DOCTOR_BOOKING_SEED.password + salt, 12);
  const params = [user.user_id, user.email, user.phone, hash, salt, role];
  if (await exists(client, 'auth.users', 'user_id = $1', [user.user_id])) {
    await client.query(
      `UPDATE auth.users
          SET email = $2, phone_number = $3, password_hash = $4,
              salt = $5, role = $6, status = 'active'
        WHERE user_id = $1`,
      params,
    );
  } else {
    await client.query(
      `INSERT INTO auth.users (user_id, email, phone_number, password_hash, salt, role, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'active')`,
      params,
    );
  }
}

/** Future slot instants in Asia/Tehran (09:00, 10:00, 11:00, 12:00). */
export function buildSlotTimes(now = new Date(), config = DOCTOR_BOOKING_SEED) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const today = formatter.format(now);
  const slots = [];
  for (let day = 0; day <= config.slot_days_ahead; day += 1) {
    const base = new Date(`${today}T00:00:00Z`);
    base.setUTCDate(base.getUTCDate() + day);
    const ymd = base.toISOString().slice(0, 10);
    // Asia/Tehran is UTC+3:30 year-round (no DST).
    for (let i = 0; i < config.slots_per_day; i += 1) {
      const hour = 9 + i;
      const localStart = `${ymd}T${String(hour).padStart(2, '0')}:00:00+03:30`;
      const localEnd = `${ymd}T${String(hour + 1).padStart(2, '0')}:00:00+03:30`;
      const startsAt = new Date(localStart);
      if (startsAt.getTime() <= now.getTime() + 30 * 60_000) continue;
      slots.push({
        starts_at: startsAt,
        ends_at: new Date(localEnd),
      });
    }
  }
  return slots;
}

export async function seedDoctorBookingSlots(clientInstance = null) {
  assertSeedEnvironmentAllowed();
  const client = clientInstance || new Client(DB_CONFIG);
  let shouldClose = false;
  if (!clientInstance) {
    await client.connect();
    shouldClose = true;
  }
  const cfg = DOCTOR_BOOKING_SEED;
  let step = 'connect';
  const at = async (name, fn) => {
    step = name;
    return fn();
  };

  try {
    await client.query('BEGIN');

    // 1. Users: `super_admin` holds both provider.review.approve and
    // provider.authorization.manage required by the trust-boundary triggers.
    await at('users', async () => {
      await upsertUser(client, cfg.admin, 'super_admin');
      await upsertUser(client, cfg.patient, 'patient');
      // Doctor accounts are upserted in the per-doctor loop (step 5) and
      // again by the public-profiles step, so reruns stay SELECT-first.
    });

    // Act as the approver for every trigger that checks app.user_id.
    await at('app.user_id', () =>
      client.query('SELECT set_config($1, $2, true)', ['app.user_id', cfg.admin.user_id]),
    );

    await at('role_permissions', () =>
      client.query(
        `INSERT INTO auth.role_permissions (role, permission_id)
         SELECT 'super_admin', permission_id FROM auth.permissions
         WHERE code IN ('provider.review.approve', 'provider.review.read', 'provider.review.work', 'provider.authorization.manage', 'provider.catalog.manage')
           AND NOT EXISTS (
             SELECT 1 FROM auth.role_permissions rp WHERE rp.role = 'super_admin' AND rp.permission_id = auth.permissions.permission_id
           )`,
      ),
    );

    await at('patients', async () => {
      const res = await client.query(
        'SELECT patient_id FROM user_profiles.patients WHERE user_id = $1 OR patient_id = $2 LIMIT 1',
        [cfg.patient.user_id, 'c1000000-0000-0000-0000-000000000c01'],
      );
      if (res.rowCount > 0) {
        await client.query(
          `UPDATE user_profiles.patients
              SET user_id = $2, first_name = $3, last_name = $4, status = 'active'
            WHERE patient_id = $1`,
          [res.rows[0].patient_id, cfg.patient.user_id, cfg.patient.first_name, cfg.patient.last_name],
        );
      } else {
        await client.query(
          `INSERT INTO user_profiles.patients
             (patient_id, user_id, first_name, last_name, is_self, status)
           VALUES ($1, $2, $3, $4, true, 'active')`,
          [
            'c1000000-0000-0000-0000-000000000c01',
            cfg.patient.user_id,
            cfg.patient.first_name,
            cfg.patient.last_name,
          ],
        );
      }
    });

    // D-7 care staff: deterministic pharmacist accounts + profile rows.
    // The in_person_visit requirement is provider_type='doctor' and the
    // services endpoint joins on that type, so pharmacists intentionally
    // do NOT receive doctor authorizations or doctor slots here (that
    // would fake a service the API never returns). Their accounts exist
    // so pharmacist flows can be tested against the same seeded people.
    await at('pharmacists', async () => {
      for (const pharmacist of cfg.pharmacists) {
        await upsertUser(client, pharmacist, 'pharmacist');
        if (
          await exists(client, 'user_profiles.pharmacists', 'user_id = $1', [
            pharmacist.user_id,
          ])
        ) {
          await client.query(
            `UPDATE user_profiles.pharmacists
                SET first_name = $2, last_name = $3, license_number = $4
              WHERE user_id = $1`,
            [
              pharmacist.user_id,
              pharmacist.first_name,
              pharmacist.last_name,
              pharmacist.license_number,
            ],
          );
        } else {
          await client.query(
            `INSERT INTO user_profiles.pharmacists
               (user_id, first_name, last_name, license_number)
             VALUES ($1, $2, $3, $4)`,
            [
              pharmacist.user_id,
              pharmacist.first_name,
              pharmacist.last_name,
              pharmacist.license_number,
            ],
          );
        }
      }
    });

    // 2. Approved governance policies (immutable: skip when already approved).
    await at('governance_policies', async () => {
      for (const key of ['review', 'expiry', 'location', 'public_profile']) {
        if (
          await exists(
            client,
            'user_profiles.provider_governance_policies',
            "key = $1 AND status = 'approved'",
            [key],
          )
        ) {
          continue;
        }
        await client.query(
          `INSERT INTO user_profiles.provider_governance_policies
             (key, version, config, status, approved_by, approval_reference, approved_at)
           VALUES ($1, 1, '{}'::jsonb, 'approved', $2, $3, now())`,
          [key, cfg.admin.user_id, `MANUAL_TEST_BOOKING_SEED_${key.toUpperCase()}`],
        );
      }
    });

    // 3. Catalog entries. provider_reference_boundary requires
    // version = version + 1 on every UPDATE, so an already-correct entry is
    // left untouched instead of failing REFERENCE_VERSION_REQUIRED on rerun.
    const resolvedCatalogIds = {};
    const resolvedCatalogVersions = {};
    await at('catalog', async () => {
      const catalog = [
        { id: cfg.catalog_entry_ids[0], key: 'manual_test_identity', label: 'احراز هویت پزشک' },
        { id: cfg.catalog_entry_ids[1], key: 'manual_test_license', label: 'پروانه پزشکی' },
      ];
      for (const entry of catalog) {
        const res = await client.query(
          `SELECT entry_id, version, status, source_reference FROM user_profiles.provider_catalog WHERE kind = 'qualification' AND key = $1 LIMIT 1`,
          [entry.key],
        );
        if (res.rowCount > 0) {
          const current = res.rows[0];
          if (current.status !== 'active' || current.source_reference !== 'MANUAL_TEST_BOOKING_SEED') {
            await client.query(
              `UPDATE user_profiles.provider_catalog
                  SET status = 'active', source_reference = 'MANUAL_TEST_BOOKING_SEED',
                      version = version + 1
                WHERE entry_id = $1`,
              [current.entry_id],
            );
            resolvedCatalogVersions[entry.key] = current.version + 1;
          } else {
            resolvedCatalogVersions[entry.key] = current.version;
          }
          resolvedCatalogIds[entry.key] = current.entry_id;
        } else {
          const inserted = await client.query(
            `INSERT INTO user_profiles.provider_catalog
               (entry_id, kind, key, provider_type, label_fa, label_en, status, version, source_reference)
             VALUES ($1, 'qualification', $2, 'doctor', $3, $3, 'active', 1, 'MANUAL_TEST_BOOKING_SEED')
             RETURNING entry_id`,
            [entry.id, entry.key, entry.label],
          );
          resolvedCatalogIds[entry.key] = inserted.rows[0].entry_id;
          resolvedCatalogVersions[entry.key] = 1;
        }
      }
    });
    const credentialCatalogId = resolvedCatalogIds['manual_test_license'];
    const credentialCatalogVersion = resolvedCatalogVersions['manual_test_license'] || 1;

    // 4. Product-approved service type, pricing config, scheduling policy and
    // provider service requirement — explicitly approved ONLY for manual tests
    // (see migration 2051). Must exist before authorizations are written.
    let serviceTypeId = cfg.service.service_type_id;
    await at('service_types', async () => {
      if (
        await exists(
          client,
          'service_case.service_types',
          'domain = $1 AND key = $2 AND version = 1',
          [cfg.service.domain, cfg.service.key],
        )
      ) {
        await client.query(
          `UPDATE service_case.service_types
              SET active = true,
                  effective_from = COALESCE(effective_from, now()),
                  validation_status = 'validated',
                  approval_status = 'product_approved'
            WHERE domain = $1 AND key = $2 AND version = 1`,
          [cfg.service.domain, cfg.service.key],
        );
      } else {
        await client.query(
          `INSERT INTO service_case.service_types
             (service_type_id, domain, key, name_fa, version, active, effective_from,
              validation_status, schema_version, approval_status)
           VALUES ($1, $2, $3, $4, 1, true, now(), 'validated', 1, 'product_approved')`,
          [cfg.service.service_type_id, cfg.service.domain, cfg.service.key, cfg.service.name_fa],
        );
      }
      const st = await client.query(
        'SELECT service_type_id FROM service_case.service_types WHERE domain = $1 AND key = $2 AND version = 1',
        [cfg.service.domain, cfg.service.key],
      );
      serviceTypeId = st.rows[0].service_type_id;
    });

    await at('pricing_configs', async () => {
      if (
        await exists(
          client,
          'service_case.pricing_configs',
          'service_type_id = $1 AND version = 1',
          [serviceTypeId],
        )
      ) {
        await client.query(
          `UPDATE service_case.pricing_configs
              SET amount_minor = $2, active = true,
                  effective_from = COALESCE(effective_from, now()),
                  validation_status = 'validated', approval_status = 'product_approved'
            WHERE service_type_id = $1 AND version = 1`,
          [serviceTypeId, cfg.service.amount_minor],
        );
      } else {
        await client.query(
          `INSERT INTO service_case.pricing_configs
             (service_type_id, version, amount_minor, currency, commission_bps,
              active, effective_from, validation_status, schema_version, approval_status)
           VALUES ($1, 1, $2, 'IRR', $3, true, now(), 'validated', 1, 'product_approved')`,
          [serviceTypeId, cfg.service.amount_minor, cfg.service.commission_bps],
        );
      }
    });

    await at('scheduling_policies', async () => {
      if (
        await exists(
          client,
          'booking.service_scheduling_policies',
          'service_type_id = $1 AND version = 1',
          [serviceTypeId],
        )
      ) {
        await client.query(
          `UPDATE booking.service_scheduling_policies
              SET duration_minutes = $2, buffer_after_minutes = $3, hold_ttl_minutes = $4,
                  active = true,
                  effective_from = COALESCE(effective_from, now()),
                  validation_status = 'validated', approval_status = 'product_approved'
            WHERE service_type_id = $1 AND version = 1`,
          [
            serviceTypeId,
            cfg.service.duration_minutes,
            cfg.service.buffer_after_minutes,
            cfg.service.hold_ttl_minutes,
          ],
        );
      } else {
        await client.query(
          `INSERT INTO booking.service_scheduling_policies
             (policy_id, service_type_id, version, duration_minutes, buffer_before_minutes,
              buffer_after_minutes, capacity, hold_ttl_minutes, payment_timing,
              active, effective_from, validation_status, approval_status, created_by, approved_by)
           VALUES ('d1000000-0000-0000-0000-000000000d01', $1, 1, $2, 0, $3, 1, $4,
                   'prepayment', true, now(), 'validated', 'product_approved', $5, $5)`,
          [
            serviceTypeId,
            cfg.service.duration_minutes,
            cfg.service.buffer_after_minutes,
            cfg.service.hold_ttl_minutes,
            cfg.admin.user_id,
          ],
        );
      }
    });

    let requirementVersion = 1;
    await at('service_requirements', async () => {
      const currentRes = await client.query(
        `SELECT version, provider_type, consultation_mode, required_entry_ids, status
           FROM user_profiles.provider_service_requirements
          WHERE service_type_id = $1 LIMIT 1`,
        [serviceTypeId],
      );
      if (currentRes.rowCount > 0) {
        const current = currentRes.rows[0];
        const requiredIds = current.required_entry_ids ?? [];
        const unchanged =
          current.provider_type === 'doctor' &&
          current.consultation_mode === 'in_person' &&
          current.status === 'active' &&
          requiredIds.length === 1 &&
          requiredIds[0] === credentialCatalogId;
        if (!unchanged) {
          // provider_reference_boundary requires version + 1 on UPDATE.
          await client.query(
            `UPDATE user_profiles.provider_service_requirements
                SET provider_type = 'doctor', consultation_mode = 'in_person',
                    required_entry_ids = ARRAY[$2]::uuid[], status = 'active',
                    version = version + 1
              WHERE service_type_id = $1`,
            [serviceTypeId, credentialCatalogId],
          );
          requirementVersion = current.version + 1;
        } else {
          requirementVersion = current.version;
        }
      } else {
        await client.query(
          `INSERT INTO user_profiles.provider_service_requirements
             (requirement_id, service_type_id, provider_type, description, required_entry_ids,
              consultation_mode, duration_minutes, source_reference, status, version)
           VALUES ('e1000000-0000-0000-0000-000000000e01', $1, 'doctor',
                   'ویزیت حضوری در مطب (تست دستی)', ARRAY[$2]::uuid[],
                   'in_person', $3, 'MANUAL_TEST_BOOKING_SEED', 'active', 1)`,
          [serviceTypeId, credentialCatalogId, cfg.service.duration_minutes],
        );
        requirementVersion = 1;
      }
    });

    // 5. Per-doctor trust chain + booking readiness (TASK-BE-002, D-7).
    // Every D-7 doctor receives the same workflow the seed originally
    // applied to the main doctor only: APPROVED doctor row, approved
    // application + submission, submitted -> verified claims, authorized
    // service authorization, operational profile, location and weekly
    // windows. Public profiles (step 6b) and slots (step 7) follow.
    const bookingDoctors = bookingDoctorSeedEntries(cfg);

    const ensureApprovedDoctor = async (person) => {
      await upsertUser(client, person, 'doctor');
      if (await exists(client, 'user_profiles.doctors', 'user_id = $1', [person.user_id])) {
        await client.query(
          `UPDATE user_profiles.doctors
              SET first_name = $2, last_name = $3, license_number = $4,
                  verification_status = 'APPROVED', verified_by = $5
            WHERE user_id = $1`,
          [
            person.user_id,
            person.first_name,
            person.last_name,
            person.license_number,
            cfg.admin.user_id,
          ],
        );
      } else {
        await client.query(
          `INSERT INTO user_profiles.doctors
             (user_id, first_name, last_name, license_number, verification_status, verified_at, verified_by)
           VALUES ($1, $2, $3, $4, 'APPROVED', now(), $5)`,
          [
            person.user_id,
            person.first_name,
            person.last_name,
            person.license_number,
            cfg.admin.user_id,
          ],
        );
      }
    };

    for (const person of bookingDoctors) {
      const ids = person.seedIds;
      await at('doctors', () => ensureApprovedDoctor(person));

      // Application (guardrails: SELECT by user first, deterministic id).
      let applicationId = ids.application_id;
      await at('applications', async () => {
        const res = await client.query(
          'SELECT application_id FROM user_profiles.provider_applications WHERE user_id = $1 LIMIT 1',
          [person.user_id],
        );
        if (res.rowCount > 0) {
          applicationId = res.rows[0].application_id;
          await client.query(
            `UPDATE user_profiles.provider_applications
                SET version = version + 1, state = 'APPROVED', revision = $2,
                    approved_revision = $2, eligibility_status = 'active'
              WHERE application_id = $1`,
            [applicationId, cfg.submission_revision],
          );
        } else {
          await client.query(
            `INSERT INTO user_profiles.provider_applications
               (application_id, user_id, provider_type, state, version, revision, approved_revision,
                eligibility_status, draft_encrypted, license_fingerprint)
             VALUES ($1, $2, 'doctor', 'APPROVED', 1, $3, $3, 'active', 'manual-test-seed-draft', $4)`,
            [ids.application_id, person.user_id, cfg.submission_revision, person.license_number],
          );
        }
      });

      await at('submissions', async () => {
        if (
          await exists(
            client,
            'user_profiles.provider_submissions',
            'application_id = $1 AND revision = $2',
            [applicationId, cfg.submission_revision],
          )
        ) {
          return;
        }
        await client.query(
          `INSERT INTO user_profiles.provider_submissions
             (submission_id, application_id, user_id, revision, payload_encrypted, fingerprint)
           VALUES ($1, $2, $3, $4, 'manual-test-seed-submission', 'manual-test-seed-fingerprint')`,
          [ids.submission_id, applicationId, person.user_id, cfg.submission_revision],
        );
      });

      const resolvedClaimIds = {};
      await at('claims', async () => {
        const specs = [
          {
            dimension: 'identity',
            catalog: null,
            catalogVersion: null,
            document_id: ids.evidence_document_ids[0],
            baseSuffix: ids.claim_base_suffixes.identity,
          },
          {
            dimension: 'credential',
            catalog: credentialCatalogId,
            catalogVersion: credentialCatalogVersion,
            document_id: ids.evidence_document_ids[1],
            baseSuffix: ids.claim_base_suffixes.credential,
          },
        ];
        const insertAndVerify = async (claimId, spec) => {
          // provider_claim_insert_boundary: every claim starts as submitted
          // evidence, with its immutable private document_ids already attached.
          await client.query(
            `INSERT INTO user_profiles.provider_claims
               (claim_id, user_id, application_id, revision, dimension, catalog_entry_id, catalog_version,
                value_encrypted, status, provenance, version, document_ids)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'manual-test-seed-claim', 'submitted', 'self_declared', 0,
                     ARRAY[$8]::uuid[])`,
            [
              claimId,
              person.user_id,
              applicationId,
              cfg.submission_revision,
              spec.dimension,
              spec.catalog,
              spec.catalogVersion,
              spec.document_id,
            ],
          );
          // provider_claim_boundary: human review by app.user_id and version + 1.
          // The evidence column is deliberately NOT touched here (immutable).
          await client.query(
            `UPDATE user_profiles.provider_claims
                SET status = 'verified',
                    provenance = 'human_reviewed',
                    reviewed_by = $2,
                    valid_from = now() - interval '1 day',
                    expires_at = now() + interval '10 years',
                    version = version + 1
              WHERE claim_id = $1`,
            [claimId, cfg.admin.user_id],
          );
        };
        for (const spec of specs) {
          let resolvedId = null;
          // A claim row left behind by an older seed run can carry evidence or
          // catalog metadata that differs from this run. Those columns are
          // immutable (CLAIM_EVIDENCE_IMMUTABLE), so such a row can never be
          // patched: delete it when the database role allows, otherwise fall
          // through to the next deterministic claim id for this dimension.
          for (let generation = 0; generation < 4 && !resolvedId; generation += 1) {
            const candidateId = `90000000-0000-0000-0000-${String(
              spec.baseSuffix + generation * 10,
            ).padStart(12, '0')}`;
            const current = await client.query(
              `SELECT user_id, application_id, revision, dimension, catalog_entry_id,
                      catalog_version, value_encrypted, status, provenance,
                      reviewed_by, valid_from, expires_at, document_ids
                 FROM user_profiles.provider_claims WHERE claim_id = $1 LIMIT 1`,
              [candidateId],
            );
            if (current.rowCount === 0) {
              await insertAndVerify(candidateId, spec);
              resolvedId = candidateId;
              break;
            }
            const row = current.rows[0];
            const docs = row.document_ids;
            const immutableMatches =
              row.user_id === person.user_id &&
              row.application_id === applicationId &&
              row.revision === cfg.submission_revision &&
              row.dimension === spec.dimension &&
              (row.catalog_entry_id ?? null) === (spec.catalog ?? null) &&
              (row.catalog_version ?? null) === (spec.catalogVersion ?? null) &&
              row.value_encrypted === 'manual-test-seed-claim' &&
              Array.isArray(docs) &&
              docs.length === 1 &&
              String(docs[0]).toLowerCase() === spec.document_id.toLowerCase();
            if (immutableMatches) {
              const twoYearsFromNow = Date.now() + 2 * 365 * 24 * 60 * 60 * 1000;
              const needsReview =
                row.status !== 'verified' ||
                row.provenance !== 'human_reviewed' ||
                row.reviewed_by !== cfg.admin.user_id ||
                !row.valid_from ||
                new Date(row.valid_from).getTime() > Date.now() ||
                !row.expires_at ||
                new Date(row.expires_at).getTime() < twoYearsFromNow;
              if (needsReview) {
                await client.query(
                  `UPDATE user_profiles.provider_claims
                      SET status = 'verified',
                          provenance = 'human_reviewed',
                          reviewed_by = $2,
                          valid_from = now() - interval '1 day',
                          expires_at = now() + interval '10 years',
                          version = version + 1
                    WHERE claim_id = $1`,
                  [candidateId, cfg.admin.user_id],
                );
              }
              resolvedId = candidateId;
              break;
            }
            // Stale evidence: try to remove the row inside a savepoint so a
            // blocked delete (RLS without a DELETE policy, or a RESTRICT
            // reference) cannot abort the whole seed transaction.
            await client.query('SAVEPOINT stale_claim_cleanup');
            try {
              await client.query(
                'DELETE FROM user_profiles.provider_claims WHERE claim_id = $1',
                [candidateId],
              );
              await client.query('RELEASE SAVEPOINT stale_claim_cleanup');
            } catch {
              await client.query('ROLLBACK TO SAVEPOINT stale_claim_cleanup');
              await client.query('RELEASE SAVEPOINT stale_claim_cleanup');
            }
            if (!(await exists(client, 'user_profiles.provider_claims', 'claim_id = $1', [candidateId]))) {
              await insertAndVerify(candidateId, spec);
              resolvedId = candidateId;
            }
          }
          if (!resolvedId) {
            throw new Error(`could not resolve a verified ${spec.dimension} claim for doctor ${person.user_id}`);
          }
          resolvedClaimIds[spec.dimension] = resolvedId;
        }
      });

      // 6. Service authorization (triggers verify provider_is_eligible + linked claims).
      await at('service_authorizations', async () => {
        const claimIds = [resolvedClaimIds.identity, resolvedClaimIds.credential];
        const res = await client.query(
          'SELECT authorization_id, status FROM user_profiles.provider_service_authorizations WHERE user_id = $1 AND service_type_id = $2 LIMIT 1',
          [person.user_id, serviceTypeId],
        );
        const insertAuthorization = async () =>
          client.query(
            `INSERT INTO user_profiles.provider_service_authorizations
               (authorization_id, user_id, application_id, service_type_id, requirement_version,
                claim_ids, status, expires_at, approved_by, reason, version)
             VALUES ($1, $2, $3, $4, $5,
                     $6::uuid[], 'authorized', now() + interval '2 years', $7,
                     'Manual test doctor booking authorization', 1)`,
            [
              ids.authorization_id,
              person.user_id,
              applicationId,
              serviceTypeId,
              requirementVersion,
              claimIds,
              cfg.admin.user_id,
            ],
          );
        if (res.rowCount > 0 && res.rows[0].status === 'revoked') {
          // provider_grant_evidence_boundary forbids reviving a revoked grant;
          // the manual-test row is recreated instead (savepoint-guarded).
          await client.query('SAVEPOINT revoked_authorization_cleanup');
          try {
            await client.query(
              'DELETE FROM user_profiles.provider_service_authorizations WHERE authorization_id = $1',
              [res.rows[0].authorization_id],
            );
            await client.query('RELEASE SAVEPOINT revoked_authorization_cleanup');
          } catch {
            await client.query('ROLLBACK TO SAVEPOINT revoked_authorization_cleanup');
            await client.query('RELEASE SAVEPOINT revoked_authorization_cleanup');
          }
        }
        const stillThere = await client.query(
          'SELECT authorization_id FROM user_profiles.provider_service_authorizations WHERE user_id = $1 AND service_type_id = $2 LIMIT 1',
          [person.user_id, serviceTypeId],
        );
        if (stillThere.rowCount > 0) {
          await client.query(
            `UPDATE user_profiles.provider_service_authorizations
                SET version = version + 1, requirement_version = $2,
                    claim_ids = $3::uuid[], status = 'authorized',
                    expires_at = now() + interval '2 years'
              WHERE authorization_id = $1`,
            [stillThere.rows[0].authorization_id, requirementVersion, claimIds],
          );
        } else {
          await insertAuthorization();
        }
      });

      await at('operational_profiles', async () => {
        if (
          await exists(client, 'care_matching.provider_operational_profiles', 'user_id = $1', [
            person.user_id,
          ])
        ) {
          await client.query(
            `UPDATE care_matching.provider_operational_profiles
                SET accepting_requests = true,
                    allowed_modalities = '["in_person","video_consultation","text_consultation"]'::jsonb,
                    timezone = 'Asia/Tehran'
              WHERE user_id = $1`,
            [person.user_id],
          );
        } else {
          await client.query(
            `INSERT INTO care_matching.provider_operational_profiles
               (user_id, provider_type, accepting_requests, allowed_modalities, timezone)
             VALUES ($1, 'doctor', true, '["in_person","video_consultation","text_consultation"]'::jsonb, 'Asia/Tehran')`,
            [person.user_id],
          );
        }
      });

      await at('provider_locations', async () => {
        const params = [
          ids.location_id,
          person.user_id,
          person.location_title,
          person.practice_address,
        ];
        if (await exists(client, 'booking.provider_locations', 'location_id = $1', [ids.location_id])) {
          await client.query(
            `UPDATE booking.provider_locations
                SET provider_user_id = $2, title = $3, address = $4, active = true
              WHERE location_id = $1`,
            params,
          );
        } else {
          await client.query(
            `INSERT INTO booking.provider_locations
               (location_id, provider_user_id, title, address, city, phone, timezone, active)
             VALUES ($1, $2, $3, $4, $5, '02112345678', 'Asia/Tehran', true)`,
            [...params, person.city],
          );
        }
      });

      await at('availability_windows', async () => {
        for (const [windowIndex, weekday] of [0, 1, 2, 3, 4, 5].entries()) {
          const windowId = ids.window_ids[windowIndex];
          if (
            await exists(client, 'care_matching.provider_availability_windows', 'window_id = $1', [
              windowId,
            ])
          ) {
            await client.query(
              `UPDATE care_matching.provider_availability_windows
                  SET active = true, location_id = $2, provider_user_id = $3
                WHERE window_id = $1`,
              [windowId, ids.location_id, person.user_id],
            );
          } else {
            await client.query(
              `INSERT INTO care_matching.provider_availability_windows
                 (window_id, provider_user_id, weekday, start_minute, end_minute, modality, active, location_id)
               VALUES ($1, $2, $3, 540, 780, 'in_person', true, $4)`,
              [windowId, person.user_id, weekday, ids.location_id],
            );
          }
        }
      });
    }

    // 6b. Rich public doctor profiles (directory + /professionals/:id detail).
    // `identity()` requires an active doctor user with APPROVED verification,
    // and `publicProfile()` requires published=true + published_role='doctor'
    // plus an authorized provider application (already created above).
    await at('public_profiles', async () => {
      for (const doc of cfg.publicProfiles) {
        await upsertUser(client, doc, 'doctor');
        if (
          await exists(client, 'user_profiles.doctors', 'user_id = $1', [doc.user_id])
        ) {
          // A doctor row left by another seed may be unverified, which hides
          // the public profile (professional.service identity() requires
          // verification_status = 'APPROVED'). Normalize it like the
          // community-doctor seed does.
          await client.query(
            `UPDATE user_profiles.doctors
                SET first_name = $2, last_name = $3, license_number = $4,
                    verification_status = 'APPROVED',
                    verified_at = COALESCE(verified_at, now()), verified_by = $5
              WHERE user_id = $1`,
            [doc.user_id, doc.first_name, doc.last_name, doc.license_number, cfg.admin.user_id],
          );
        } else {
          await client.query(
            `INSERT INTO user_profiles.doctors
               (user_id, first_name, last_name, license_number, verification_status, verified_at, verified_by)
             VALUES ($1, $2, $3, $4, 'APPROVED', now(), $5)`,
            [doc.user_id, doc.first_name, doc.last_name, doc.license_number, cfg.admin.user_id],
          );
        }
        const params = [
          doc.profile_id,
          doc.user_id,
          doc.headline,
          doc.about,
          doc.city,
          doc.practice_address,
          doc.specialties,
          doc.skills,
          doc.languages,
          JSON.stringify(doc.experience),
          JSON.stringify(doc.education),
          JSON.stringify(doc.awards),
        ];
        const current = await client.query(
          'SELECT profile_id FROM user_profiles.public_professionals WHERE owner_user_id = $1 LIMIT 1',
          [doc.user_id],
        );
        if (current.rowCount > 0) {
          // The existing row may carry the community seed's profile_id
          // (= owner user_id), not this seed's deterministic id, so the
          // UPDATE must target the row that was actually found by owner.
          await client.query(
            `UPDATE user_profiles.public_professionals
                SET published = true, published_role = 'doctor', revision = revision + 1,
                    headline = $2, about = $3, city = $4, practice_address = $5,
                    specialties = $6::text[], skills = $7::text[], languages = $8::text[],
                    experience = $9::jsonb, education = $10::jsonb, awards = $11::jsonb
              WHERE profile_id = $1`,
            [current.rows[0].profile_id, ...params.slice(2)],
          );
        } else {
          await client.query(
            `INSERT INTO user_profiles.public_professionals
               (profile_id, owner_user_id, published, published_role, revision,
                headline, about, city, practice_address,
                specialties, skills, languages, experience, education, awards)
             VALUES ($1, $2, true, 'doctor', 1, $3, $4, $5, $6,
                     $7::text[], $8::text[], $9::text[], $10::jsonb, $11::jsonb, $12::jsonb)`,
            params,
          );
        }
      }
    });

    // 7. Future available slots for every D-7 doctor — the actual rows
    // a patient picks when booking (same slot times for each doctor).
    const slots = buildSlotTimes();
    let inserted = 0;
    await at('availability_slots', async () => {
      for (const person of bookingDoctors) {
        for (const slot of slots) {
          const params = [
            person.user_id,
            cfg.service.key,
            person.seedIds.location_id,
            slot.starts_at,
            slot.ends_at,
          ];
          const res = await client.query(
            `SELECT slot_id, status FROM care_matching.provider_availability_slots
              WHERE provider_user_id = $1 AND starts_at = $2 AND ends_at = $3 LIMIT 1`,
            [params[0], params[3], params[4]],
          );
          if (res.rowCount > 0) {
            if (!['AVAILABLE', 'EXPIRED'].includes(res.rows[0].status)) continue;
            await client.query(
              `UPDATE care_matching.provider_availability_slots
                  SET service_type_key = $2, location_id = $3, modality = 'in_person',
                      status = 'AVAILABLE', capacity_total = 1, capacity_reserved = 0
                WHERE slot_id = $1`,
              [res.rows[0].slot_id, cfg.service.key, person.seedIds.location_id],
            );
          } else {
            await client.query(
              `INSERT INTO care_matching.provider_availability_slots
                 (provider_user_id, service_type_key, location_id, modality, starts_at, ends_at,
                  status, capacity_total, capacity_reserved)
               VALUES ($1, $2, $3, 'in_person', $4, $5, 'AVAILABLE', 1, 0)`,
              params,
            );
          }
          inserted += 1;
        }
      }
    });

    await client.query('COMMIT');
    return {
      success: true,
      doctorUserId: cfg.doctor.user_id,
      patientUserId: cfg.patient.user_id,
      serviceTypeKey: cfg.service.key,
      slotsPrepared: slots.length,
      slotsInsertedOrReset: inserted,
      publicProfilesPrepared: cfg.publicProfiles.length,
      doctorsPrepared: bookingDoctors.length,
      pharmacistsPrepared: cfg.pharmacists.length,
      slotsPreparedPerDoctor: slots.length,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    const labeled = new Error(`[${step}] ${error.message}`);
    if (!clientInstance) throw labeled;
    return { success: false, error: labeled.message };
  } finally {
    if (shouldClose) await client.end();
  }
}

export async function cleanupDoctorBookingSlots(clientInstance = null) {
  assertSeedEnvironmentAllowed();
  const client = clientInstance || new Client(DB_CONFIG);
  let shouldClose = false;
  if (!clientInstance) {
    await client.connect();
    shouldClose = true;
  }
  const cfg = DOCTOR_BOOKING_SEED;
  const bookingDoctors = bookingDoctorSeedEntries(cfg);
  const doctorIds = bookingDoctors.map((doc) => doc.user_id);
  const pharmacistIds = cfg.pharmacists.map((pharmacist) => pharmacist.user_id);
  try {
    await client.query('BEGIN');
    await client.query('SELECT set_config($1, $2, true)', ['app.user_id', cfg.admin.user_id]);
    await client.query(
      `DELETE FROM user_profiles.public_professionals
        WHERE profile_id = ANY($1::uuid[]) OR owner_user_id = ANY($2::uuid[])`,
      [cfg.publicProfiles.map((doc) => doc.profile_id), doctorIds],
    );
    await client.query(
      `DELETE FROM care_matching.provider_availability_slots WHERE provider_user_id = ANY($1::uuid[])`,
      [doctorIds],
    );
    await client.query(
      `DELETE FROM care_matching.provider_availability_windows WHERE provider_user_id = ANY($1::uuid[])`,
      [doctorIds],
    );
    await client.query(`DELETE FROM booking.provider_locations WHERE location_id = ANY($1::uuid[])`, [
      bookingDoctors.map((doc) => doc.seedIds.location_id),
    ]);
    await client.query(
      `DELETE FROM care_matching.provider_operational_profiles WHERE user_id = ANY($1::uuid[])`,
      [doctorIds],
    );
    await client.query(
      `DELETE FROM user_profiles.provider_service_authorizations WHERE user_id = ANY($1::uuid[]) AND service_type_id = $2`,
      [doctorIds, cfg.service.service_type_id],
    );
    await client.query(
      `DELETE FROM user_profiles.provider_claims WHERE user_id = ANY($1::uuid[])`,
      [doctorIds],
    );
    await client.query(
      `DELETE FROM user_profiles.provider_submissions WHERE user_id = ANY($1::uuid[])`,
      [doctorIds],
    );
    await client.query(
      `DELETE FROM user_profiles.provider_applications WHERE user_id = ANY($1::uuid[])`,
      [doctorIds],
    );
    await client.query(
      `DELETE FROM user_profiles.pharmacists WHERE user_id = ANY($1::uuid[])`,
      [pharmacistIds],
    );
    await client.query(`DELETE FROM booking.service_scheduling_policies WHERE service_type_id = $1 AND created_by = $2`, [
      cfg.service.service_type_id,
      cfg.admin.user_id,
    ]);
    await client.query(`DELETE FROM auth.users WHERE user_id = ANY($1::uuid[])`, [
      [...doctorIds, cfg.patient.user_id, cfg.admin.user_id, ...pharmacistIds],
    ]);
    await client.query('COMMIT');
    return { success: true };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    if (shouldClose) await client.end();
  }
}

if (process.argv[1] && process.argv[1].endsWith('seed-doctor-booking-slots.mjs')) {
  if (process.argv.includes('--cleanup')) {
    if (!process.argv.includes('--yes')) {
      console.error('Use --cleanup --yes to confirm deleting the manual-test booking seed.');
      process.exit(1);
    }
    cleanupDoctorBookingSlots()
      .then(() => console.log('✅ Doctor booking seed removed.'))
      .catch((err) => {
        console.error('❌ Cleanup failed:', err.message);
        process.exit(1);
      });
  } else {
    seedDoctorBookingSlots()
      .then((res) => console.log('✅ Doctor booking seed ready:', res))
      .catch((err) => {
        console.error(
          '❌ Seed failed (are all migrations applied and PostgreSQL running?):',
          err.message,
        );
        process.exit(1);
      });
  }
}
