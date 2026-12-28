/**
 * YARA Care Platform — Phase 7 & 8 Manual Testing Data Seeder.
 *
 * Seeds comprehensive, realistic, Persian-localized accounts, consultation cases,
 * conversations, encrypted messages, structured EMR clinical records, attachments,
 * referrals, follow-ups, care communities, and in-app notifications.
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

const MEDICAL_DATA_KEY =
  process.env.MEDICAL_DATA_KEY ||
  '17f3a9c1e5b8d2a604c9e7b1f3d6a8c2e91f4b7d0e3a6c8f1529b4e7d0a3c6f8';

// Helper: Encrypt message content with AES-256-GCM
function encryptMessage(plaintext) {
  const key = Buffer.from(MEDICAL_DATA_KEY, 'hex');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  // payload: iv (12) + tag (16) + ciphertext
  return Buffer.concat([iv, tag, encrypted]).toString('base64');
}

async function main() {
  console.log('🔄 Connecting to PostgreSQL at', DB_CONFIG.host, DB_CONFIG.database);
  const client = new Client(DB_CONFIG);
  await client.connect();

  try {
    await client.query('BEGIN');

    console.log('📦 1. Seeding User Accounts (Patient, Doctor, Pharmacist, Admin)...');
    const defaultPassword = 'Password123!';

    const users = [
      {
        id: '10000000-0000-0000-0000-000000000001',
        email: 'patient@yara.care',
        phone: '+989121111111',
        role: 'patient',
        first_name: 'علی',
        last_name: 'رضایی',
      },
      {
        id: '10000000-0000-0000-0000-000000000002',
        email: 'patient2@yara.care',
        phone: '+989121111112',
        role: 'patient',
        first_name: 'سارا',
        last_name: 'محمدی',
      },
      {
        id: '20000000-0000-0000-0000-000000000001',
        email: 'dr.rezaei@yara.care',
        phone: '+989122222221',
        role: 'doctor',
        first_name: 'حمیدرضا',
        last_name: 'رضایی',
        license: 'MED-110022',
        specialty: 'متخصص قلب و عروق',
      },
      {
        id: '20000000-0000-0000-0000-000000000002',
        email: 'dr.tehrani@yara.care',
        phone: '+989122222222',
        role: 'doctor',
        first_name: 'مریم',
        last_name: 'تهرانی',
        license: 'MED-334455',
        specialty: 'متخصص مغز و اعصاب',
      },
      {
        id: '30000000-0000-0000-0000-000000000001',
        email: 'pharmacist@yara.care',
        phone: '+989123333331',
        role: 'pharmacist',
        first_name: 'فرزاد',
        last_name: 'شریفی',
        license: 'PHA-998877',
      },
      {
        id: '90000000-0000-0000-0000-000000000001',
        email: 'admin@yara.care',
        phone: '+989129999991',
        role: 'admin',
        first_name: 'مدیر',
        last_name: 'سیستم',
      },
    ];

    for (const u of users) {
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = await bcrypt.hash(defaultPassword + salt, 12);

      // Clean up any stale record with this phone number or email having a different auto-generated UUID
      await client.query(
        `DELETE FROM auth.users WHERE (phone_number = $1 OR email = $2) AND user_id != $3`,
        [u.phone, u.email, u.id],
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
        [u.id, u.email, u.phone, hash, salt, u.role],
      );

      if (u.role === 'patient') {
        await client.query(
          `INSERT INTO user_profiles.patients (patient_id, user_id, first_name, last_name, is_self, status)
           VALUES ($1, $1, $2, $3, true, 'active')
           ON CONFLICT (patient_id) DO UPDATE SET first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name`,
          [u.id, u.first_name, u.last_name],
        );
      } else if (u.role === 'doctor') {
        await client.query(
          `INSERT INTO user_profiles.doctors (user_id, first_name, last_name, license_number, verification_status)
           VALUES ($1, $2, $3, $4, 'APPROVED')
           ON CONFLICT (user_id) DO UPDATE SET first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name, verification_status = 'APPROVED'`,
          [u.id, u.first_name, u.last_name, u.license],
        );

        // Also seed into public_professionals
        await client.query(
          `INSERT INTO user_profiles.public_professionals (
             profile_id, owner_user_id, published, published_role,
             headline, about, city, specialties, skills, languages
           ) VALUES (
             $1, $1, true, 'doctor',
             $2, 'دارای بورد تخصصی و سابقه مشاوره آنلاین در پلتفرم یارا',
             'تهران', ARRAY[$3]::text[], ARRAY['مشاوره آنلاین', 'تفسیر آزمایش']::text[], ARRAY['fa', 'en']::text[]
           ) ON CONFLICT (profile_id) DO UPDATE SET published = true`,
          [u.id, `${u.specialty} - دکتر ${u.first_name} ${u.last_name}`, u.specialty],
        );
      } else if (u.role === 'pharmacist') {
        await client.query(
          `INSERT INTO user_profiles.pharmacists (user_id, first_name, last_name, license_number)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (user_id) DO UPDATE SET first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name`,
          [u.id, u.first_name, u.last_name, u.license],
        );
      }
    }

    console.log('🏙️ 1.5. Seeding Medical Specialties & Iranian Cities (Directory Options)...');
    await client.query(`
      CREATE TABLE IF NOT EXISTS user_profiles.professional_directory_options (
        kind varchar(16) NOT NULL,
        option_key varchar(100) NOT NULL,
        label varchar(120) NOT NULL,
        value varchar(100) NOT NULL,
        sort_order int DEFAULT 0,
        is_active boolean DEFAULT true,
        CONSTRAINT PK_professional_directory_options PRIMARY KEY (kind, option_key)
      );
    `);

    const MEDICAL_SPECIALTIES = [
      { key: 'general_practitioner', label: 'پزشک عمومی', value: 'پزشک عمومی', sort_order: 1 },
      { key: 'internal_medicine', label: 'بیماری‌های داخلی', value: 'بیماری‌های داخلی', sort_order: 2 },
      { key: 'cardiology', label: 'قلب و عروق', value: 'قلب و عروق', sort_order: 3 },
      { key: 'neurology', label: 'مغز و اعصاب (نورولوژی)', value: 'مغز و اعصاب', sort_order: 4 },
      { key: 'neurosurgery', label: 'جراحی مغز و اعصاب', value: 'جراحی مغز و اعصاب', sort_order: 5 },
      { key: 'dermatology', label: 'پوست، مو و زیبایی', value: 'پوست و مو', sort_order: 6 },
      { key: 'obstetrics_gynecology', label: 'زنان، زایمان و نازایی', value: 'زنان و زایمان', sort_order: 7 },
      { key: 'pediatrics', label: 'کودکان و نوزادان (اطفال)', value: 'کودکان و نوزادان', sort_order: 8 },
      { key: 'orthopedics', label: 'ارتوپدی و جراحی استخوان و مفاصل', value: 'ارتوپدی', sort_order: 9 },
      { key: 'ent', label: 'گوش، حلق و بینی (ENT)', value: 'گوش، حلق و بینی', sort_order: 10 },
      { key: 'ophthalmology', label: 'چشم‌پزشکی', value: 'چشم‌پزشکی', sort_order: 11 },
      { key: 'gastroenterology', label: 'گوارش و کبد', value: 'گوارش و کبد', sort_order: 12 },
      { key: 'endocrinology', label: 'غدد درون‌ریز و متابولیسم', value: 'غدد و متابولیسم', sort_order: 13 },
      { key: 'psychiatry', label: 'روان‌پزشکی (اعصاب و روان)', value: 'روان‌پزشکی', sort_order: 14 },
      { key: 'psychology', label: 'روان‌شناسی و مشاوره', value: 'روان‌شناسی', sort_order: 15 },
      { key: 'urology', label: 'اورولوژی (کلیه و مجاری ادراری)', value: 'اورولوژی', sort_order: 16 },
      { key: 'nephrology', label: 'نفرولوژی (بیماری‌های کلیه)', value: 'نفرولوژی', sort_order: 17 },
      { key: 'pulmonology', label: 'ریه و دستگاه تنفسی', value: 'ریه', sort_order: 18 },
      { key: 'rheumatology', label: 'روماتولوژی (مفاصل و استخوان)', value: 'روماتولوژی', sort_order: 19 },
      { key: 'hematology_oncology', label: 'خون و انکولوژی (سرطان‌شناسی)', value: 'خون و انکولوژی', sort_order: 20 },
      { key: 'infectious_diseases', label: 'عفونی و گرمسیری', value: 'بیماری‌های عفونی', sort_order: 21 },
      { key: 'immunology_allergy', label: 'ایمونولوژی، آسم و آلرژی', value: 'آلرژی و ایمونولوژی', sort_order: 22 },
      { key: 'general_surgery', label: 'جراحی عمومی', value: 'جراحی عمومی', sort_order: 23 },
      { key: 'plastic_surgery', label: 'جراحی پلاستیک و زیبایی', value: 'جراحی پلاستیک', sort_order: 24 },
      { key: 'cardiovascular_surgery', label: 'جراحی قلب و عروق', value: 'جراحی قلب', sort_order: 25 },
      { key: 'maxillofacial_surgery', label: 'جراحی دهان، فک و صورت', value: 'جراحی فک و صورت', sort_order: 26 },
      { key: 'anesthesiology', label: 'بیهوشی و مراقبت‌های ویژه (ICU)', value: 'بیهوشی', sort_order: 27 },
      { key: 'physical_medicine', label: 'طب فیزیکی و توانبخشی', value: 'طب فیزیکی', sort_order: 28 },
      { key: 'pathology', label: 'پاتولوژی و آسیب‌شناسی', value: 'پاتولوژی', sort_order: 29 },
      { key: 'radiology', label: 'رادیولوژی و تصویربرداری پزشکی', value: 'رادیولوژی', sort_order: 30 },
      { key: 'nutrition', label: 'تغذیه و رژیم‌درمانی', value: 'تغذیه و رژیم‌درمانی', sort_order: 31 },
      { key: 'dentistry', label: 'دندانپزشکی', value: 'دندانپزشکی', sort_order: 32 },
      { key: 'traditional_medicine', label: 'طب سنتی ایرانی', value: 'طب سنتی', sort_order: 33 },
      { key: 'emergency_medicine', label: 'طب اورژانس', value: 'طب اورژانس', sort_order: 34 },
      { key: 'medical_genetics', label: 'ژنتیک پزشکی', value: 'ژنتیک پزشکی', sort_order: 35 },
      { key: 'occupational_medicine', label: 'طب کار و بیماری‌های شغلی', value: 'طب کار', sort_order: 36 },
      { key: 'geriatrics', label: 'طب سالمندی', value: 'طب سالمندی', sort_order: 37 },
      { key: 'nuclear_medicine', label: 'پزشکی هسته‌ای', value: 'پزشکی هسته‌ای', sort_order: 38 },
      { key: 'sports_medicine', label: 'پزشکی ورزشی', value: 'پزشکی ورزشی', sort_order: 39 },
      { key: 'pain_management', label: 'فلوشیپ فوق تخصصی درد', value: 'فلوشیپ درد', sort_order: 40 },
    ];

    const IRAN_CITIES = [
      { key: 'tehran', label: 'تهران', value: 'تهران', sort_order: 1 },
      { key: 'mashhad', label: 'مشهد', value: 'مشهد', sort_order: 2 },
      { key: 'isfahan', label: 'اصفهان', value: 'اصفهان', sort_order: 3 },
      { key: 'karaj', label: 'کرج', value: 'کرج', sort_order: 4 },
      { key: 'shiraz', label: 'شیراز', value: 'شیراز', sort_order: 5 },
      { key: 'tabriz', label: 'تبریز', value: 'تبریز', sort_order: 6 },
      { key: 'ahvaz', label: 'اهواز', value: 'اهواز', sort_order: 7 },
      { key: 'qom', label: 'قم', value: 'قم', sort_order: 8 },
      { key: 'kermanshah', label: 'کرمانشاه', value: 'کرمانشاه', sort_order: 9 },
      { key: 'rasht', label: 'رشت', value: 'رشت', sort_order: 10 },
      { key: 'urmia', label: 'ارومیه', value: 'ارومیه', sort_order: 11 },
      { key: 'zahedan', label: 'زاهدان', value: 'زاهدان', sort_order: 12 },
      { key: 'hamadan', label: 'همدان', value: 'همدان', sort_order: 13 },
      { key: 'kerman', label: 'کرمان', value: 'کرمان', sort_order: 14 },
      { key: 'yazd', label: 'یزد', value: 'یزد', sort_order: 15 },
      { key: 'ardabil', label: 'اردبیل', value: 'اردبیل', sort_order: 16 },
      { key: 'bandar_abbas', label: 'بندرعباس', value: 'بندرعباس', sort_order: 17 },
      { key: 'arak', label: 'اراک', value: 'اراک', sort_order: 18 },
      { key: 'zanjan', label: 'زنجان', value: 'زنجان', sort_order: 19 },
      { key: 'sanandaj', label: 'سنندج', value: 'سنندج', sort_order: 20 },
      { key: 'qazvin', label: 'قزوین', value: 'قزوین', sort_order: 21 },
      { key: 'khorramabad', label: 'خرم‌آباد', value: 'خرم‌آباد', sort_order: 22 },
      { key: 'gorgan', label: 'گرگان', value: 'گرگان', sort_order: 23 },
      { key: 'sari', label: 'ساری', value: 'ساری', sort_order: 24 },
      { key: 'bojnurd', label: 'بجنورد', value: 'بجنورد', sort_order: 25 },
      { key: 'bushehr', label: 'بوشهر', value: 'بوشهر', sort_order: 26 },
      { key: 'birjand', label: 'بیرجند', value: 'بیرجند', sort_order: 27 },
      { key: 'ilam', label: 'ایلام', value: 'ایلام', sort_order: 28 },
      { key: 'shahrekord', label: 'شهرکرد', value: 'شهرکرد', sort_order: 29 },
      { key: 'semnan', label: 'سمنان', value: 'سمنان', sort_order: 30 },
      { key: 'yasuj', label: 'یاسوج', value: 'یاسوج', sort_order: 31 },
      { key: 'kish', label: 'کیش', value: 'کیش', sort_order: 32 },
      { key: 'qeshm', label: 'قشم', value: 'قشم', sort_order: 33 },
      { key: 'kashan', label: 'کاشان', value: 'کاشان', sort_order: 34 },
      { key: 'dezful', label: 'دزفول', value: 'دزفول', sort_order: 35 },
      { key: 'neyshabur', label: 'نیشابور', value: 'نیشابور', sort_order: 36 },
      { key: 'babol', label: 'بابل', value: 'بابل', sort_order: 37 },
      { key: 'amol', label: 'آمل', value: 'آمل', sort_order: 38 },
      { key: 'qaemshahr', label: 'قائم‌شهر', value: 'قائم‌شهر', sort_order: 39 },
      { key: 'borujerd', label: 'بروجرد', value: 'بروجرد', sort_order: 40 },
      { key: 'abadan', label: 'آبادان', value: 'آبادان', sort_order: 41 },
      { key: 'sirjan', label: 'سیرجان', value: 'سیرجان', sort_order: 42 },
      { key: 'khoy', label: 'خوی', value: 'خوی', sort_order: 43 },
      { key: 'saveh', label: 'ساوه', value: 'ساوه', sort_order: 44 },
      { key: 'malayer', label: 'ملایر', value: 'ملایر', sort_order: 45 },
      { key: 'maragheh', label: 'مراغه', value: 'مراغه', sort_order: 46 },
      { key: 'mahabad', label: 'مهاباد', value: 'مهاباد', sort_order: 47 },
      { key: 'saqqez', label: 'سقز', value: 'سقز', sort_order: 48 },
      { key: 'zabol', label: 'زابل', value: 'زابل', sort_order: 49 },
      { key: 'rafsanjan', label: 'رفسنجان', value: 'رفسنجان', sort_order: 50 },
      { key: 'shahroud', label: 'شاهرود', value: 'شاهرود', sort_order: 51 },
      { key: 'shahriar', label: 'شهریار', value: 'شهریار', sort_order: 52 },
      { key: 'qods', label: 'شهر قدس', value: 'شهر قدس', sort_order: 53 },
      { key: 'eslamshahr', label: 'اسلامشهر', value: 'اسلامشهر', sort_order: 54 },
      { key: 'marvdasht', label: 'مرودشت', value: 'مرودشت', sort_order: 55 },
      { key: 'torbat_heydariyeh', label: 'تربت حیدریه', value: 'تربت حیدریه', sort_order: 56 },
      { key: 'sabzevar', label: 'سبزوار', value: 'سبزوار', sort_order: 57 },
      { key: 'lahijan', label: 'لاهیجان', value: 'لاهیجان', sort_order: 58 },
      { key: 'anzali', label: 'بندر انزلی', value: 'بندر انزلی', sort_order: 59 },
      { key: 'gonbad_e_kavus', label: 'گنبد کاووس', value: 'گنبد کاووس', sort_order: 60 },
      { key: 'marand', label: 'مرند', value: 'مرند', sort_order: 61 },
      { key: 'miandoab', label: 'میاندوآب', value: 'میاندوآب', sort_order: 62 },
      { key: 'khorramshahr', label: 'خرمشهر', value: 'خرمشهر', sort_order: 63 },
      { key: 'mahshahr', label: 'بندر ماهشهر', value: 'بندر ماهشهر', sort_order: 64 },
      { key: 'masjed_soleyman', label: 'مسجد سلیمان', value: 'مسجد سلیمان', sort_order: 65 },
      { key: 'behbahan', label: 'بهبهان', value: 'بهبهان', sort_order: 66 },
      { key: 'shushtar', label: 'شوشتر', value: 'شوشتر', sort_order: 67 },
      { key: 'andimeshk', label: 'اندیمشک', value: 'اندیمشک', sort_order: 68 },
      { key: 'izeh', label: 'ایذه', value: 'ایذه', sort_order: 69 },
      { key: 'dorud', label: 'دورود', value: 'دورود', sort_order: 70 },
      { key: 'kouhdasht', label: 'کوهدشت', value: 'کوهدشت', sort_order: 71 },
      { key: 'aligudarz', label: 'الیگودرز', value: 'الیگودرز', sort_order: 72 },
      { key: 'abadeh', label: 'آباده', value: 'آباده', sort_order: 73 },
      { key: 'jahrom', label: 'جهرم', value: 'جهرم', sort_order: 74 },
      { key: 'fasa', label: 'فسا', value: 'فسا', sort_order: 75 },
      { key: 'lar', label: 'لار', value: 'لار', sort_order: 76 },
      { key: 'kazeroon', label: 'کازرون', value: 'کازرون', sort_order: 77 },
      { key: 'shahinshahr', label: 'شاهین‌شهر', value: 'شاهین‌شهر', sort_order: 78 },
      { key: 'najafabad', label: 'نجف‌آباد', value: 'نجف‌آباد', sort_order: 79 },
      { key: 'khomeinishahr', label: 'خمینی‌شهر', value: 'خمینی‌شهر', sort_order: 80 },
      { key: 'fuladshahr', label: 'فولادشهر', value: 'فولادشهر', sort_order: 81 },
      { key: 'mobarakeh', label: 'مبارکه', value: 'مبارکه', sort_order: 82 },
      { key: 'shahrekord_city', label: 'بروجن', value: 'بروجن', sort_order: 83 },
      { key: 'bandar_lengeh', label: 'بندر لنگه', value: 'بندر لنگه', sort_order: 84 },
      { key: 'minab', label: 'میناب', value: 'میناب', sort_order: 85 },
      { key: 'chabahar', label: 'چابهار', value: 'چابهار', sort_order: 86 },
      { key: 'iranshahr', label: 'ایرانشهر', value: 'ایرانشهر', sort_order: 87 },
      { key: 'tonekabon', label: 'تنکابن', value: 'تنکابن', sort_order: 88 },
      { key: 'ramsar', label: 'رامسر', value: 'رامسر', sort_order: 89 },
      { key: 'chalus', label: 'چالوس', value: 'چالوس', sort_order: 90 },
      { key: 'noshahr', label: 'نوشهر', value: 'نوشهر', sort_order: 91 },
      { key: 'damghan', label: 'دامغان', value: 'دامغان', sort_order: 92 },
      { key: 'garmsar', label: 'گرمسار', value: 'گرمسار', sort_order: 93 },
      { key: 'khalkhal', label: 'خلخال', value: 'خلخال', sort_order: 94 },
      { key: 'meshginshahr', label: 'مشگین‌شهر', value: 'مشگین‌شهر', sort_order: 95 },
      { key: 'baneh', label: 'بانه', value: 'بانه', sort_order: 96 },
      { key: 'marivan', label: 'مریوان', value: 'مریوان', sort_order: 97 },
      { key: 'qorveh', label: 'قروه', value: 'قروه', sort_order: 98 },
      { key: 'bijar', label: 'بیجار', value: 'بیجار', sort_order: 99 },
      { key: 'sarpol_zahab', label: 'سرپل ذهاب', value: 'سرپل ذهاب', sort_order: 100 },
      { key: 'esfarayen', label: 'اسفراین', value: 'اسفراین', sort_order: 101 },
      { key: 'shirvan', label: 'شیروان', value: 'شیروان', sort_order: 102 },
      { key: 'tabas', label: 'طبس', value: 'طبس', sort_order: 103 },
      { key: 'ferdows', label: 'فردوس', value: 'فردوس', sort_order: 104 },
      { key: 'qayen', label: 'قائن', value: 'قائن', sort_order: 105 },
    ];

    for (const spec of MEDICAL_SPECIALTIES) {
      await client.query(
        `INSERT INTO user_profiles.professional_directory_options (kind, option_key, label, value, sort_order, is_active)
         VALUES ('specialty', $1, $2, $3, $4, true)
         ON CONFLICT (kind, option_key) DO UPDATE SET label = EXCLUDED.label, value = EXCLUDED.value, sort_order = EXCLUDED.sort_order`,
        [spec.key, spec.label, spec.value, spec.sort_order],
      );
    }

    for (const city of IRAN_CITIES) {
      await client.query(
        `INSERT INTO user_profiles.professional_directory_options (kind, option_key, label, value, sort_order, is_active)
         VALUES ('city', $1, $2, $3, $4, true)
         ON CONFLICT (kind, option_key) DO UPDATE SET label = EXCLUDED.label, value = EXCLUDED.value, sort_order = EXCLUDED.sort_order`,
        [city.key, city.label, city.value, city.sort_order],
      );
    }

    console.log('🩺 2. Seeding Service Types & Pricing Configs...');
    await client.query(
      `INSERT INTO service_case.service_types
         (domain, key, name_fa, version, active, validation_status, approval_status)
       VALUES
         ('medical_services', 'in_person_visit', 'ویزیت حضوری در مطب', 1, true, 'validated', 'engineering_validated'),
         ('medical_services', 'in_person', 'ویزیت حضوری', 1, true, 'validated', 'engineering_validated'),
         ('medical_services', 'doctor_consultation', 'مشاوره تخصصی پزشک', 1, true, 'validated', 'engineering_validated'),
         ('medical_services', 'specialist_review', 'بررسی تخصصی و آزمایش', 1, true, 'validated', 'engineering_validated'),
         ('pharmacist_services', 'text_consultation', 'مشاوره متنی داروساز', 1, true, 'validated', 'engineering_validated'),
         ('consultation', 'cardiology-teleconsult', 'مشاوره آنلاین قلب و عروق', 1, true, 'validated', 'engineering_validated'),
         ('consultation', 'neurology-teleconsult', 'مشاوره آنلاین مغز و اعصاب', 1, true, 'validated', 'engineering_validated'),
         ('consultation', 'general-consult', 'مشاوره عمومی و بررسی آزمایشات', 1, true, 'validated', 'engineering_validated')
       ON CONFLICT (domain, key, version) DO UPDATE SET
         active = true, validation_status = 'validated', approval_status = 'engineering_validated'`,
    );

    const allSt = await client.query(`SELECT service_type_id, key FROM service_case.service_types`);
    const stMap = {};
    for (const r of allSt.rows) {
      stMap[r.key] = r.service_type_id;

      // Seed default active pricing config for each service type
      const priceAmount = r.key.includes('specialist')
        ? 4500000
        : r.key.includes('in_person')
        ? 3500000
        : r.key.includes('text')
        ? 1500000
        : 3000000;

      await client.query(
        `INSERT INTO service_case.pricing_configs
           (service_type_id, version, amount_minor, currency, commission_bps, active, validation_status, approval_status)
         VALUES ($1, 1, $2, 'IRR', 1500, true, 'validated', 'engineering_validated')
         ON CONFLICT (service_type_id, version) DO UPDATE SET
           amount_minor = EXCLUDED.amount_minor, active = true, validation_status = 'validated', approval_status = 'engineering_validated'`,
        [r.service_type_id, priceAmount],
      );

      // Seed scheduling policy
      await client.query(
        `INSERT INTO booking.service_scheduling_policies
           (service_type_id, version, duration_minutes, buffer_before_minutes, buffer_after_minutes, capacity, hold_ttl_minutes, payment_timing, active, validation_status, approval_status)
         VALUES ($1, 1, 30, 0, 10, 1, 15, 'prepayment', true, 'validated', 'engineering_validated')
         ON CONFLICT (service_type_id, version) DO UPDATE SET
           active = true, validation_status = 'validated', approval_status = 'engineering_validated'`,
        [r.service_type_id],
      );
    }

    console.log('📁 3. Seeding Consultation Cases, Conversations & EMR Records...');
    const patientId = '10000000-0000-0000-0000-000000000001';
    const doctor1Id = '20000000-0000-0000-0000-000000000001';
    const doctor2Id = '20000000-0000-0000-0000-000000000002';

    // Case 1: In Consultation (Active)
    const case1Id = '40000000-0000-0000-0000-000000000001';
    await client.query(
      `INSERT INTO service_case.service_cases (
         case_id, case_number, domain, service_type_id, service_type_key, service_type_version,
         patient_user_id, owner_user_id, assigned_provider_user_id, status, requester_type
       ) VALUES (
         $1, 'CASE-ACT-1001', 'consultation', $2, 'cardiology-teleconsult', 1,
         $3, $3, $4, 'in_consultation', 'self'
       ) ON CONFLICT (case_id) DO UPDATE SET status = 'in_consultation'`,
      [case1Id, stMap['cardiology-teleconsult'] || Object.values(stMap)[0], patientId, doctor1Id],
    );

    // Conversation for Case 1
    const conv1Id = '50000000-0000-0000-0000-000000000001';
    await client.query(
      `INSERT INTO service_case.conversations (conversation_id, case_id, status)
       VALUES ($1, $2, 'ACTIVE')
       ON CONFLICT (conversation_id) DO UPDATE SET status = 'ACTIVE'`,
      [conv1Id, case1Id],
    );

    // Messages for Conversation 1
    const messages = [
      {
        id: '60000000-0000-0000-0000-000000000001',
        sender: patientId,
        role: 'patient',
        seq: 1,
        text: 'سلام دکتر، من در چند روز اخیر بعد از فعالیت ورزشی احساس تپش قلب و سرگیجه خفیف داشتم.',
      },
      {
        id: '60000000-0000-0000-0000-000000000002',
        sender: doctor1Id,
        role: 'pharmacist', // mapped to pharmacist/doctor per role check
        seq: 2,
        text: 'سلام علی عزیز. مدارک نوار قلب یا آزمایش خون اخیر اگر دارید لطفاً از بخش پیوست‌ها ارسال بفرمایید.',
      },
      {
        id: '60000000-0000-0000-0000-000000000003',
        sender: patientId,
        role: 'patient',
        seq: 3,
        text: 'تصویر نوار قلب و آزمایش الکترولیت‌ها رو در پیوست‌ها بارگذاری کردم.',
      },
    ];

    for (const m of messages) {
      await client.query(
        `INSERT INTO service_case.messages (
           message_id, conversation_id, case_id, sender_user_id, sender_role,
           message_type, content_encrypted, conversation_seq, delivery_state, sent_at
         ) VALUES (
           $1, $2, $3, $4, $5, 'text', $6, $7, 'READ', now()
         ) ON CONFLICT (message_id) DO NOTHING`,
        [m.id, conv1Id, case1Id, m.sender, m.role, encryptMessage(m.text), m.seq],
      );
    }

    // Attachments for Case 1
    const att1Id = '70000000-0000-0000-0000-000000000001';
    const att2Id = '70000000-0000-0000-0000-000000000002';
    await client.query(
      `INSERT INTO service_case.attachments (
         attachment_id, case_id, owner_user_id, storage_key,
         declared_mime_type, detected_mime_type, size_bytes, sha256, scan_state
       ) VALUES
         ($1, $3, $4, 'quarantined/ecg_strip.png', 'image/png', 'image/png', 1048576, 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890', 'clean'),
         ($2, $3, $4, 'quarantined/blood_test.pdf', 'application/pdf', 'application/pdf', 524288, '1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef', 'quarantined')
       ON CONFLICT (attachment_id) DO NOTHING`,
      [att1Id, att2Id, case1Id, patientId],
    );

    // EMR Clinical Record for Case 1 (Draft)
    const rec1Id = '80000000-0000-0000-0000-000000000001';
    await client.query(
      `INSERT INTO clinical.clinical_records (
         record_id, service_case_id, author_user_id, author_role, version, status,
         reason_for_visit, provider_assessment, recommendations
       ) VALUES (
         $1, $2, $3, 'doctor', 1, 'DRAFT',
         'تپش قلب و احساس سبکی سر پس از ورزش سنگین',
         'ریتم سینوسی نرمال، کاهش خفیف پتاسیم سرم و کم‌آبی',
         'هیدراتاسیون کافی، مصرف مایعات الکترولیت‌دار و پایش علائم به مدت ۷ روز'
       ) ON CONFLICT (record_id) DO NOTHING`,
      [rec1Id, case1Id, doctor1Id],
    );

    // Findings and Care Plans for Record 1
    await client.query(
      `INSERT INTO clinical.clinical_findings (
         finding_id, record_id, finding_type, description, source, recorded_by
       ) VALUES (
         '81000000-0000-0000-0000-000000000001', $1, 'SIGN',
         'فشار خون ۱۲۰/۸۰ میلی‌متر جیوه، ضربان قلب ۷۶ در دقیقه در حالت استراحت', 'PROVIDER_OBSERVED', $2
       ) ON CONFLICT (finding_id) DO NOTHING`,
      [rec1Id, doctor1Id],
    );

    await client.query(
      `INSERT INTO clinical.care_plans (
         plan_id, record_id, item_type, description, status, created_by
       ) VALUES (
         '82000000-0000-0000-0000-000000000001', $1, 'MONITORING',
         'ثبت روزانه ضربان قلب ناشتا و عصر در اپلیکیشن یارا به مدت ۷ روز', 'ACTIVE', $2
       ) ON CONFLICT (plan_id) DO NOTHING`,
      [rec1Id, doctor1Id],
    );

    // Follow-up for Case 1
    await client.query(
      `INSERT INTO service_case.follow_ups (
         follow_up_id, service_case_id, created_by, follow_up_type, notes, status, scheduled_for
       ) VALUES (
         '83000000-0000-0000-0000-000000000001', $1, $2, 'STATUS_CHECK',
         'بررسی نتیجه پایش ضربان قلب پس از ۷ روز', 'SCHEDULED', now() + interval '7 days'
       ) ON CONFLICT (follow_up_id) DO NOTHING`,
      [case1Id, doctor1Id],
    );

    // Specialist Referral for Case 1 to Doctor 2 (Neurology)
    await client.query(
      `INSERT INTO service_case.case_referrals (
         referral_id, case_id, actor_user_id, target_domain, target_provider_user_id,
         priority, summary, reason, policy_version, status
       ) VALUES (
         '84000000-0000-0000-0000-000000000001', $1, $2, 'NEUROLOGY', $3,
         'routine', 'جهت بررسی اختصاصی سبکی سر وضعیتی و سیستم اتونوم',
         'بررسی تکمیلی سرگیجه وضعیتی', 1, 'ACCEPTED'
       ) ON CONFLICT (referral_id) DO NOTHING`,
      [case1Id, doctor1Id, doctor2Id],
    );

    // Case 2: Completed Consultation with Finalized EMR
    const case2Id = '40000000-0000-0000-0000-000000000002';
    await client.query(
      `INSERT INTO service_case.service_cases (
         case_id, case_number, domain, service_type_id, service_type_key, service_type_version,
         patient_user_id, owner_user_id, assigned_provider_user_id, status, requester_type,
         resolved_at
       ) VALUES (
         $1, 'CASE-FIN-2002', 'consultation', $2, 'general-consult', 1,
         $3, $3, $4, 'completed', 'self', now() - interval '2 days'
       ) ON CONFLICT (case_id) DO UPDATE SET status = 'completed'`,
      [case2Id, stMap['general-consult'] || Object.values(stMap)[0], patientId, doctor1Id],
    );

    const rec2Id = '80000000-0000-0000-0000-000000000002';
    await client.query(
      `INSERT INTO clinical.clinical_records (
         record_id, service_case_id, author_user_id, author_role, version, status,
         reason_for_visit, provider_assessment, recommendations, finalized_at
       ) VALUES (
         $1, $2, $3, 'doctor', 1, 'FINALIZED',
         'بررسی چکاپ سالیانه و تفسیر آزمایش خون',
         'فاکتورهای متابولیک، آنزیم‌های کبدی و چربی خون در محدوده کاملاً طبیعی',
         'ادامه رژیم غذایی سالم و فعالیت بدنی منظم', now() - interval '2 days'
       ) ON CONFLICT (record_id) DO NOTHING`,
      [rec2Id, case2Id, doctor1Id],
    );

    console.log('🏛️ 4. Seeding Care Community Hubs & Posts...');
    const comm1Id = '90000000-0000-0000-0000-000000000001';
    await client.query(
      `INSERT INTO community.communities (
         community_id, provider_user_id, name, slug, description, category, access_mode, status
       ) VALUES (
         $1, $2, 'انجمن سلامت قلب و عروق یارا', 'heart-health-hub',
         'جامعه تخصصی بحث، آموزش و تبادل نظر درباره پیشگیری و مراقبت بیماری‌های قلبی',
         'CARDIOLOGY', 'PUBLIC', 'ACTIVE'
       ) ON CONFLICT (community_id) DO UPDATE SET status = 'ACTIVE'`,
      [comm1Id, doctor1Id],
    );

    // Membership for patient
    await client.query(
      `INSERT INTO community.community_memberships (community_id, user_id, role, status)
       VALUES ($1, $2, 'MEMBER', 'ACTIVE')
       ON CONFLICT (community_id, user_id) DO NOTHING`,
      [comm1Id, patientId],
    );

    // Posts in Community 1
    const post1Id = '91000000-0000-0000-0000-000000000001';
    await client.query(
      `INSERT INTO community.community_posts (
         post_id, community_id, author_user_id, author_role, post_type,
         title, body, status, is_pinned
       ) VALUES (
         $1, $2, $3, 'OWNER', 'EDUCATIONAL_POST',
         'راهنمای پایش فشار خون و ضربان قلب استاندارد در منزل',
         'برای اندازه‌گیری دقیق، حداقل ۵ دقیقه قبل از سنجش در حالت استراحت بنشینید و از کاف استاندارد استفاده کنید...',
         'PUBLISHED', true
       ) ON CONFLICT (post_id) DO NOTHING`,
      [post1Id, comm1Id, doctor1Id],
    );

    console.log('🔔 5. Seeding Notifications Center Inbox...');
    const notifs = [
      {
        id: '92000000-0000-0000-0000-000000000001',
        user: patientId,
        subject: 'پرونده بالینی و توصیه‌های مشاوره شما ثبت شد',
        body: 'دکتر حمیدرضا رضایی خلاصه پرونده و پلن مراقبتی مشاوره فعال شما را ثبت نمود.',
        status: 'sent',
        channel: 'in_app',
        type: 'REMINDER',
        meta: { caseId: case1Id, type: 'CLINICAL_RECORD' },
      },
      {
        id: '92000000-0000-0000-0000-000000000002',
        user: patientId,
        subject: 'ارجاع به متخصص مغز و اعصاب صادر شد',
        body: 'ارجاع پزشکی شما به دکتر مریم تهرانی با اولویت روتین در سامانه ثبت گردید.',
        status: 'sent',
        channel: 'in_app',
        type: 'REMINDER',
        meta: { caseId: case1Id, type: 'REFERRAL' },
      },
      {
        id: '92000000-0000-0000-0000-000000000003',
        user: patientId,
        subject: 'مطلب آموزشی جدید در انجمن سلامت قلب',
        body: 'مطلب جدید "راهنمای پایش فشار خون" توسط دکتر رضایی منتشر شد.',
        status: 'read',
        channel: 'in_app',
        type: 'SYSTEM',
        meta: { communityId: comm1Id, postId: post1Id },
      },
    ];

    for (const n of notifs) {
      await client.query(
        `INSERT INTO notification.notifications (
           notification_id, user_id, patient_id, channel, custom_subject, custom_body,
           status, type, metadata
         ) VALUES (
           $1, $2, $2, $3, $4, $5, $6, $7, $8
         ) ON CONFLICT (notification_id) DO NOTHING`,
        [n.id, n.user, n.channel, n.subject, n.body, n.status, n.type, JSON.stringify(n.meta)],
      );
    }

    await client.query('COMMIT');
    console.log('✅ Manual Testing Seed Data Created Successfully!');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Error during database seeding:', err);
    throw err;
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
