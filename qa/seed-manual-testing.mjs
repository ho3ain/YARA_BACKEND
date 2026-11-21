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

    console.log('🩺 2. Seeding Service Types...');
    const stRows = await client.query(
      `INSERT INTO service_case.service_types
         (domain, key, name_fa, version, active)
       VALUES
         ('consultation', 'cardiology-teleconsult', 'مشاوره آنلاین قلب و عروق', 1, true),
         ('consultation', 'neurology-teleconsult', 'مشاوره آنلاین مغز و اعصاب', 1, true),
         ('consultation', 'general-consult', 'مشاوره عمومی و بررسی آزمایشات', 1, true)
       ON CONFLICT DO NOTHING
       RETURNING service_type_id, key`,
    );

    const stMap = {};
    const allSt = await client.query(`SELECT service_type_id, key FROM service_case.service_types`);
    for (const r of allSt.rows) {
      stMap[r.key] = r.service_type_id;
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
