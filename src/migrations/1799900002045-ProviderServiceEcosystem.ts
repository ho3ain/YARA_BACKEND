import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration: Complete Provider, Licensure, Qualification, Scope of Practice & Service Ecosystem
 *
 * Implements:
 * 1. user_profiles.professions: 16 Multi-Disciplinary Healthcare Professions (strictly regulatory-aligned with INMC, INAC, INO, IRAN-EMS)
 * 2. user_profiles.provider_licenses: Official Medical/Nursing/Psychology council licenses with validity & verification
 * 3. user_profiles.provider_qualifications: Verified fellowships, subspecialties, and clinical credentials
 * 4. user_profiles.provider_scope_authorizations: Explicit authorized interventions, supervisory level, permitted delivery channels & settings
 * 5. Enhances user_profiles.provider_catalog with profession_code, subspecialties, scope_of_practice, synonyms
 * 6. service_case.interventions: Standard clinical actions, procedures & guidelines
 * 7. service_case.service_interventions: Many-to-Many linking Services to Interventions with mandatory flags
 * 8. service_case.service_delivery_modes: Orthogonal separation of Interaction Channel, Care Setting, and Supervisory Execution Model
 * 9. service_case.service_topic_linkages: Linking Services to Master Health Taxonomy (H01-H30 SSOT) with strict privacy/commercial guards
 * 10. Applies Row-Level Security (FORCE RLS) and performance indexes.
 */
export class ProviderServiceEcosystem1799900002045
  implements MigrationInterface
{
  name = 'ProviderServiceEcosystem1799900002045';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;

    // ── 1. Create Professions Table ─────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS user_profiles.professions (
        profession_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        code varchar(50) UNIQUE NOT NULL,
        name_fa varchar(150) NOT NULL,
        name_en varchar(150) NOT NULL,
        slug varchar(100) UNIQUE NOT NULL,
        icon varchar(100) DEFAULT 'Stethoscope',
        description text,
        regulatory_body varchar(200),
        sort_order int NOT NULL DEFAULT 0,
        is_active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_professions_code ON user_profiles.professions (code);
      CREATE INDEX IF NOT EXISTS ix_professions_active_order ON user_profiles.professions (is_active, sort_order);
    `);

    // ── 2. Create Provider Licenses Table ───────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS user_profiles.provider_licenses (
        license_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL,
        profession_code varchar(50) NOT NULL REFERENCES user_profiles.professions(code) ON DELETE RESTRICT,
        license_number varchar(100) NOT NULL,
        issuing_authority varchar(200) NOT NULL,
        issue_date date,
        expiry_date date,
        verification_status varchar(50) NOT NULL DEFAULT 'PENDING'
          CHECK (verification_status IN ('UNVERIFIED', 'PENDING', 'VERIFIED', 'REJECTED', 'SUSPENDED', 'REVOKED', 'EXPIRED')),
        verified_by uuid,
        verified_at timestamptz,
        verification_document_url varchar(500),
        verification_notes text,
        is_active boolean NOT NULL DEFAULT true,
        conditions_or_restrictions text,
        metadata jsonb DEFAULT '{}'::jsonb,
        version int NOT NULL DEFAULT 1,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_provider_license UNIQUE (profession_code, license_number)
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_provider_licenses_user ON user_profiles.provider_licenses (user_id, is_active, verification_status);
      CREATE INDEX IF NOT EXISTS ix_provider_licenses_number ON user_profiles.provider_licenses (license_number);
      CREATE INDEX IF NOT EXISTS ix_provider_licenses_expiry ON user_profiles.provider_licenses (expiry_date, verification_status);
    `);

    // ── 3. Enhance Provider Catalog Table ────────────────────────────────
    await q.query(`
      ALTER TABLE user_profiles.provider_catalog
      ADD COLUMN IF NOT EXISTS profession_code varchar(50) REFERENCES user_profiles.professions(code) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS subspecialties text[] DEFAULT '{}'::text[],
      ADD COLUMN IF NOT EXISTS scope_of_practice text,
      ADD COLUMN IF NOT EXISTS synonyms text[] DEFAULT '{}'::text[],
      ADD COLUMN IF NOT EXISTS translations jsonb DEFAULT '{}'::jsonb;
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_provider_catalog_profession ON user_profiles.provider_catalog (profession_code, kind, status);
    `);

    // ── 4. Create Interventions Table ───────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS service_case.interventions (
        intervention_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        code varchar(50) UNIQUE NOT NULL,
        name_fa varchar(200) NOT NULL,
        name_en varchar(200) NOT NULL,
        category varchar(100) NOT NULL,
        description text,
        clinical_guideline_ref varchar(255),
        authorized_profession_codes varchar(50)[] NOT NULL DEFAULT '{}'::varchar(50)[],
        required_qualifications text[] NOT NULL DEFAULT '{}'::text[],
        is_active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_interventions_code ON service_case.interventions (code);
      CREATE INDEX IF NOT EXISTS ix_interventions_category ON service_case.interventions (category, is_active);
    `);

    // ── 5. Create Service Interventions Join Table ──────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS service_case.service_interventions (
        link_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        service_type_id uuid NOT NULL REFERENCES service_case.service_types(service_type_id) ON DELETE CASCADE,
        intervention_id uuid NOT NULL REFERENCES service_case.interventions(intervention_id) ON DELETE CASCADE,
        is_mandatory boolean NOT NULL DEFAULT true,
        execution_order int NOT NULL DEFAULT 1,
        notes text,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_service_intervention UNIQUE (service_type_id, intervention_id)
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_service_interventions_service ON service_case.service_interventions (service_type_id, execution_order);
      CREATE INDEX IF NOT EXISTS ix_service_interventions_intervention ON service_case.service_interventions (intervention_id);
    `);

    // ── 6. Create Orthogonal Service Delivery Modes Table ────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS service_case.service_delivery_modes (
        delivery_mode_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        service_type_id uuid NOT NULL REFERENCES service_case.service_types(service_type_id) ON DELETE CASCADE,
        interaction_channel varchar(50) NOT NULL
          CHECK (interaction_channel IN (
            'CHANNEL-TEXT', 'CHANNEL-VOICE', 'CHANNEL-VIDEO',
            'CHANNEL-IN_PERSON', 'CHANNEL-DEVICE_SYNC'
          )),
        care_setting varchar(50) NOT NULL
          CHECK (care_setting IN (
            'SETTING-CLINIC', 'SETTING-HOME', 'SETTING-WORKPLACE',
            'SETTING-LAB_CENTER', 'SETTING-VIRTUAL'
          )),
        execution_model varchar(50) NOT NULL DEFAULT 'EXEC-DIRECT'
          CHECK (execution_model IN (
            'EXEC-DIRECT', 'EXEC-SUPERVISED',
            'EXEC-DELEGATED', 'EXEC-COLLABORATIVE',
            'EXEC-ALGORITHMIC'
          )),
        min_notice_minutes int NOT NULL DEFAULT 0,
        max_duration_minutes int NOT NULL DEFAULT 30,
        requires_address boolean NOT NULL DEFAULT false,
        is_active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_service_delivery_triplet UNIQUE (service_type_id, interaction_channel, care_setting, execution_model)
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_service_delivery_modes_service ON service_case.service_delivery_modes (service_type_id, is_active);
      CREATE INDEX IF NOT EXISTS ix_service_delivery_modes_channel ON service_case.service_delivery_modes (interaction_channel, care_setting);
    `);

    // ── 7. Create Service Topic Linkages Table (With H01-H30 SSOT) ──────
    await q.query(`
      CREATE TABLE IF NOT EXISTS service_case.service_topic_linkages (
        linkage_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        service_type_id uuid NOT NULL REFERENCES service_case.service_types(service_type_id) ON DELETE CASCADE,
        topic_code varchar(50) NOT NULL,
        relevance_weight int NOT NULL DEFAULT 100 CHECK (relevance_weight >= 1 AND relevance_weight <= 100),
        is_primary boolean NOT NULL DEFAULT true,
        is_commercial_prohibited boolean NOT NULL DEFAULT false,
        clinical_indication text,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_service_topic_linkage UNIQUE (service_type_id, topic_code)
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_service_topic_linkages_service ON service_case.service_topic_linkages (service_type_id);
      CREATE INDEX IF NOT EXISTS ix_service_topic_linkages_code ON service_case.service_topic_linkages (topic_code, is_primary);
    `);

    // ── 8. Create Provider Qualifications Table ──────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS user_profiles.provider_qualifications (
        qualification_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL,
        profession_code varchar(50) NOT NULL REFERENCES user_profiles.professions(code) ON DELETE RESTRICT,
        qualification_code varchar(100) NOT NULL,
        title_fa varchar(200) NOT NULL,
        title_en varchar(200),
        issuing_institution varchar(200) NOT NULL,
        credential_type varchar(50) NOT NULL DEFAULT 'CERTIFICATE'
          CHECK (credential_type IN ('BOARD_CERTIFICATION', 'FELLOWSHIP', 'CERTIFICATE', 'DIPLOMA', 'LICENSE', 'SPECIALIZED_TRAINING')),
        issue_date date,
        expiry_date date,
        status varchar(50) NOT NULL DEFAULT 'PENDING'
          CHECK (status IN ('PENDING', 'VERIFIED', 'REJECTED', 'EXPIRED', 'SUSPENDED', 'REVOKED')),
        verified_by uuid,
        verified_at timestamptz,
        verification_document_url varchar(500),
        verification_notes text,
        metadata jsonb DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_provider_user_qual UNIQUE (user_id, qualification_code)
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_provider_qualifications_user_status ON user_profiles.provider_qualifications (user_id, status);
      CREATE INDEX IF NOT EXISTS ix_provider_qualifications_prof ON user_profiles.provider_qualifications (profession_code, status);
      CREATE INDEX IF NOT EXISTS ix_provider_qualifications_expiry ON user_profiles.provider_qualifications (expiry_date, status);
    `);

    // ── 9. Create Provider Scope Authorizations Table ────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS user_profiles.provider_scope_authorizations (
        authorization_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL,
        intervention_id uuid NOT NULL REFERENCES service_case.interventions(intervention_id) ON DELETE RESTRICT,
        authorization_level varchar(50) NOT NULL DEFAULT 'INDEPENDENT'
          CHECK (authorization_level IN ('INDEPENDENT', 'UNDER_SUPERVISION', 'DELEGATED', 'RESTRICTED')),
        supervising_provider_id uuid,
        permitted_channels varchar(50)[] NOT NULL DEFAULT '{"CHANNEL-TEXT","CHANNEL-VOICE","CHANNEL-VIDEO","CHANNEL-IN_PERSON"}'::varchar(50)[],
        permitted_settings varchar(50)[] NOT NULL DEFAULT '{"SETTING-CLINIC","SETTING-VIRTUAL"}'::varchar(50)[],
        valid_from date NOT NULL DEFAULT CURRENT_DATE,
        valid_to date,
        status varchar(50) NOT NULL DEFAULT 'ACTIVE'
          CHECK (status IN ('ACTIVE', 'SUSPENDED', 'REVOKED', 'EXPIRED')),
        authorized_by uuid NOT NULL,
        authorized_at timestamptz NOT NULL DEFAULT now(),
        version int NOT NULL DEFAULT 1,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_provider_scope_intervention UNIQUE (user_id, intervention_id)
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_provider_scope_user_status ON user_profiles.provider_scope_authorizations (user_id, status);
      CREATE INDEX IF NOT EXISTS ix_provider_scope_intervention ON user_profiles.provider_scope_authorizations (intervention_id, status);
    `);

    // ── 10. Apply FORCE RLS on Sensitive Licensure and Scope Tables ──────
    await q.query(`ALTER TABLE user_profiles.provider_licenses ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE user_profiles.provider_licenses FORCE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE user_profiles.provider_qualifications ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE user_profiles.provider_qualifications FORCE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE user_profiles.provider_scope_authorizations ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE user_profiles.provider_scope_authorizations FORCE ROW LEVEL SECURITY`);

    // License Policies
    await q.query(`
      CREATE POLICY provider_licenses_read_v1 ON user_profiles.provider_licenses
      FOR SELECT USING (
        NULLIF(current_setting('app.rls_service', true), '') IN ('provider-lifecycle', 'admin-ops', 'booking-orchestration', 'public-directory')
        OR user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
      )
    `);
    await q.query(`
      CREATE POLICY provider_licenses_write_v1 ON user_profiles.provider_licenses
      FOR ALL USING (
        NULLIF(current_setting('app.rls_service', true), '') IN ('provider-lifecycle', 'admin-ops')
      ) WITH CHECK (
        NULLIF(current_setting('app.rls_service', true), '') IN ('provider-lifecycle', 'admin-ops')
      )
    `);

    // Qualification Policies
    await q.query(`
      CREATE POLICY provider_qualifications_read_v1 ON user_profiles.provider_qualifications
      FOR SELECT USING (
        NULLIF(current_setting('app.rls_service', true), '') IN ('provider-lifecycle', 'admin-ops', 'booking-orchestration', 'community-ops')
        OR user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
      )
    `);
    await q.query(`
      CREATE POLICY provider_qualifications_write_v1 ON user_profiles.provider_qualifications
      FOR ALL USING (
        NULLIF(current_setting('app.rls_service', true), '') IN ('provider-lifecycle', 'admin-ops')
      ) WITH CHECK (
        NULLIF(current_setting('app.rls_service', true), '') IN ('provider-lifecycle', 'admin-ops')
      )
    `);

    // Scope Authorization Policies
    await q.query(`
      CREATE POLICY provider_scope_read_v1 ON user_profiles.provider_scope_authorizations
      FOR SELECT USING (
        NULLIF(current_setting('app.rls_service', true), '') IN ('provider-lifecycle', 'admin-ops', 'booking-orchestration', 'service-execution')
        OR user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
      )
    `);
    await q.query(`
      CREATE POLICY provider_scope_write_v1 ON user_profiles.provider_scope_authorizations
      FOR ALL USING (
        NULLIF(current_setting('app.rls_service', true), '') IN ('provider-lifecycle', 'admin-ops')
      ) WITH CHECK (
        NULLIF(current_setting('app.rls_service', true), '') IN ('provider-lifecycle', 'admin-ops')
      )
    `);

    // ── 11. Seed The 16 Regulatory Healthcare Professions ─────────────────
    const professions = [
      { code: 'PR-MED', name_fa: 'پزشکی و جراحی', name_en: 'Medicine & Surgery', slug: 'medicine-surgery', icon: 'Stethoscope', desc: 'پزشکان عمومی، متخصصان بالینی (شامل روان‌پزشکی، رادیولوژی، پاتولوژی، بیهوشی)، فوق‌تخصص و فلوشیپ', reg: 'سازمان نظام پزشکی جمهوری اسلامی ایران', order: 1 },
      { code: 'PR-DEN', name_fa: 'دندان‌پزشکی و جراحی دهان و فک', name_en: 'Dentistry & Oral Health', slug: 'dentistry', icon: 'Smile', desc: 'دندان‌پزشکان عمومی، ارتودانسی، اندودانسی، جراحی فک و صورت، پریودانتیکس', reg: 'سازمان نظام پزشکی جمهوری اسلامی ایران', order: 2 },
      { code: 'PR-PHA', name_fa: 'داروسازی و علوم دارویی', name_en: 'Pharmacy Practice', slug: 'pharmacy-practice', icon: 'Pill', desc: 'داروسازان عمومی، داروسازان بالینی، متخصصین فارماکوتراپی و سم‌شناسی', reg: 'سازمان غذا و دارو / سازمان نظام پزشکی', order: 3 },
      { code: 'PR-NUR', name_fa: 'پرستاری و مراقبت‌های تخصصی بالینی', name_en: 'Nursing & Clinical Care', slug: 'nursing-practice', icon: 'HeartHandshake', desc: 'کارشناسان و متخصصان پرستاری بالینی، مراقبت ویژه (ICU/CCU)، مراقبت در منزل و زخم', reg: 'سازمان نظام پرستاری جمهوری اسلامی ایران', order: 4 },
      { code: 'PR-MID', name_fa: 'مامایی و سلامت باروری', name_en: 'Midwifery & Reproductive Health', slug: 'midwifery-practice', icon: 'Baby', desc: 'کارشناسان و متخصصان مامایی، سلامت باروری، مراقبت پریناتال و زایمان', reg: 'سازمان نظام پزشکی جمهوری اسلامی ایران', order: 5 },
      { code: 'PR-PT', name_fa: 'فیزیوتراپی و طب فیزیکی', name_en: 'Physiotherapy & Physical Therapy', slug: 'physical-therapy', icon: 'Activity', desc: 'فیزیوتراپیست‌های بالینی، بازتوانی اسکلتی-عضلانی، نورولوژی و کف لگن', reg: 'سازمان نظام پزشکی / انجمن فیزیوتراپی ایران', order: 6 },
      { code: 'PR-OT', name_fa: 'کاردرمانی', name_en: 'Occupational Therapy', slug: 'occupational-therapy', icon: 'Flame', desc: 'کاردرمانگران توان‌بخشی جسمی-حرکتی، ذهنی-شناختی و اطفال', reg: 'سازمان نظام پزشکی / انجمن کاردرمانی ایران', order: 7 },
      { code: 'PR-SLP', name_fa: 'گفتاردرمانی و اختلالات بلع و صوت', name_en: 'Speech-Language Pathology', slug: 'speech-language-pathology', icon: 'MessageCircle', desc: 'آسیب‌شناسان گفتار، زبان، صوت، لکنت و اختلالات بلع (دیسفاژی)', reg: 'سازمان نظام پزشکی / انجمن گفتاردرمانی ایران', order: 8 },
      { code: 'PR-PSYCH', name_fa: 'روان‌شناسی بالینی و سلامت', name_en: 'Clinical & Health Psychology', slug: 'clinical-psychology', icon: 'Brain', desc: 'روان‌شناسان بالینی، سلامت، کودک، خانواده و روان‌درمانگران مجاز', reg: 'سازمان نظام روان‌شناسی و مشاوره جمهوری اسلامی ایران', order: 9 },
      { code: 'PR-NUT', name_fa: 'علوم تغذیه و رژیم‌درمانی بالینی', name_en: 'Clinical Nutrition & Dietetics', slug: 'clinical-nutrition', icon: 'Apple', desc: 'کارشناسان و متخصصان رژیم‌درمانی بالینی دیابت، انکولوژی و چاقی', reg: 'سازمان نظام پزشکی جمهوری اسلامی ایران', order: 10 },
      { code: 'PR-MLT', name_fa: 'علوم آزمایشگاهی بالینی و پاتوبیولوژی', name_en: 'Medical Laboratory Technology', slug: 'medical-laboratory-technology', icon: 'FlaskConical', desc: 'کارشناسان و متخصصان علوم آزمایشگاهی بالینی، هماتولوژی، بیوشیمی و ژنتیک', reg: 'سازمان نظام پزشکی / اداره امور آزمایشگاه‌ها', order: 11 },
      { code: 'PR-MIT', name_fa: 'فناوری تصویربرداری پزشکی و رادیوتکنولوژی', name_en: 'Medical Imaging Technology', slug: 'medical-imaging-technology', icon: 'Eye', desc: 'کارشناسان تکنولوژی پرتوشناسی، سونوگرافی، MRI و CT اسکن', reg: 'سازمان نظام پزشکی / انجمن علوم پرتونگاری ایران', order: 12 },
      { code: 'PR-OPT', name_fa: 'بینایی‌سنجی (اپتومتری)', name_en: 'Optometry', slug: 'optometry', icon: 'Eye', desc: 'اپتومتریست‌ها، ارزیابی عیوب انکساری، دید دوچشمی و لنزهای تماسی', reg: 'سازمان نظام پزشکی جمهوری اسلامی ایران', order: 13 },
      { code: 'PR-AUD', name_fa: 'شنوایی‌شناسی (ادیولوژی)', name_en: 'Audiology', slug: 'audiology', icon: 'Volume2', desc: 'ادیولوژیست‌ها، ارزیابی شنوایی، تعادل، وزوز گوش و تجویز سمعک', reg: 'سازمان نظام پزشکی جمهوری اسلامی ایران', order: 14 },
      { code: 'PR-PROSTH', name_fa: 'ارتز و پروتز و ارتوپدی فنی', name_en: 'Orthotics & Prosthetics', slug: 'orthotics-prosthetics', icon: 'Accessibility', desc: 'متخصصان طراحی و ساخت وسایل کمکی ارتوپدی، بریس و اندام مصنوعی', reg: 'سازمان نظام پزشکی جمهوری اسلامی ایران', order: 15 },
      { code: 'PR-EMT', name_fa: 'فوریت‌های پزشکی و خدمات پیش‌بیمارستانی', name_en: 'Emergency Medical Services (EMS)', slug: 'emergency-medical-services', icon: 'Ambulance', desc: 'کارشناسان فوریت‌های پزشکی، امداد هوایی/جاده‌ای و مراقبت‌های تروما و احیا پیش‌بیمارستانی', reg: 'سازمان اورژانس کشور / وزارت بهداشت', order: 16 },
    ];

    for (const p of professions) {
      await q.query(`
        INSERT INTO user_profiles.professions (
          code, name_fa, name_en, slug, icon, description, regulatory_body, sort_order, is_active
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, true
        )
        ON CONFLICT (code) DO UPDATE SET
          name_fa = EXCLUDED.name_fa,
          name_en = EXCLUDED.name_en,
          slug = EXCLUDED.slug,
          icon = EXCLUDED.icon,
          description = EXCLUDED.description,
          regulatory_body = EXCLUDED.regulatory_body,
          sort_order = EXCLUDED.sort_order,
          is_active = EXCLUDED.is_active
      `, [p.code, p.name_fa, p.name_en, p.slug, p.icon, p.desc, p.reg, p.order]);
    }

    // Migrate any legacy profession aliases
    await q.query(`
      UPDATE user_profiles.provider_catalog
      SET profession_code = 'PR-PSYCH'
      WHERE profession_code IN ('PR-PSY', 'PR-CP', 'PSYCHOLOGY', 'PSYCHOLOGIST');

      UPDATE user_profiles.provider_catalog
      SET profession_code = 'PR-MED'
      WHERE profession_code IN ('PR-DOC', 'PHYSICIAN', 'DOCTOR', 'PSYCHIATRIST');
    `);

    // ── 12. Seed Master Clinical Interventions ───────────────────────────
    const interventions = [
      { code: 'INT-CLIN-EVAL', name_fa: 'ارزیابی جامع بالینی و اخذ شرح حال', name_en: 'Comprehensive Clinical Evaluation & History Taking', cat: 'EVALUATION', desc: 'بررسی علائم، سوابق دارویی و معاینه سیستمیک', profs: ['PR-MED', 'PR-DEN'], quals: ['QUAL-CLINICAL-PRACTICE'] },
      { code: 'INT-DRUG-REV', name_fa: 'بازبینی جامع دارودرمانی و پایش تداخلات (MTM)', name_en: 'Comprehensive Medication Therapy Review', cat: 'PHARMACOTHERAPY', desc: 'بررسی رژیم دارویی، تداخلات، تنظیم دوز در نارسایی کلیوی/کبدی', profs: ['PR-PHA', 'PR-MED'], quals: ['QUAL-MTM-SPECIALIST'] },
      { code: 'INT-WOUND-DEBRIDE', name_fa: 'دبریدمان و پانسمان پیشرفته زخم‌های مزمن و پای دیابتی', name_en: 'Advanced Chronic & Diabetic Wound Care / Debridement', cat: 'NURSING', desc: 'پانسمان نوین بیولوژیک و مراقبت التیام بافت', profs: ['PR-NUR', 'PR-MED'], quals: ['QUAL-WOUND-CARE'] },
      { code: 'INT-PT-EXERCISE', name_fa: 'تمرین‌درمانی و بازآموزی حرکتی مفاصل و عضلات', name_en: 'Therapeutic Exercise & Joint Mobilization', cat: 'REHABILITATION', desc: 'پروتکل‌های ورزشی و توان‌بخشی فیزیکی اسکلتی-عضلانی', profs: ['PR-PT'], quals: ['QUAL-MANUAL-THERAPY'] },
      { code: 'INT-NUTR-PLAN', name_fa: 'تنظیم برنامه غذایی و کالری‌شماری بالینی بیماری‌ها', name_en: 'Medical Nutrition Therapy & Diet Formulation', cat: 'NUTRITION', desc: 'طراحی رژیم غذایی منطبق با پروفایل متابولیک بیمار', profs: ['PR-NUT'], quals: ['QUAL-CLINICAL-DIETETICS'] },
      { code: 'INT-CBT-SESSION', name_fa: 'روان‌درمانی شناختی-رفتاری (CBT)', name_en: 'Cognitive Behavioral Psychotherapy Session', cat: 'PSYCHOLOGY', desc: 'اصلاح ساختار شناختی، درمان اضطراب و افسردگی', profs: ['PR-PSYCH', 'PR-MED'], quals: ['QUAL-CBT-CERTIFIED'] },
      { code: 'INT-ECG-INTERP', name_fa: 'تفسیر نوار قلب ۱۲ لید و تحلیل آریتمی (ECG)', name_en: '12-Lead Electrocardiogram Interpretation', cat: 'DIAGNOSTICS', desc: 'تحلیل ریتم و نشانه‌های ایسکمی میوکارد', profs: ['PR-MED'], quals: ['QUAL-ECG-INTERPRETATION'] },
      { code: 'INT-GLUCOSE-TITR', name_fa: 'تنظیم دوز انسولین و پایش قند خون دیابت', name_en: 'Insulin Titration & Glycemic Control Optimization', cat: 'ENDOCRINOLOGY', desc: 'پایش منحنی قند خون و تعدیل دوز آنالوگ‌های انسولین', profs: ['PR-MED', 'PR-PHA'], quals: ['QUAL-DIABETES-EDUCATOR'] },
      { code: 'INT-SWALLOW-EVAL', name_fa: 'ارزیابی بالینی عملکرد بلع و درمان دیسفاژی', name_en: 'Clinical Swallowing Assessment & Dysphagia Therapy', cat: 'SPEECH_PATHOLOGY', desc: 'ارزیابی مراحل دهانی و حلقی بلع و مانورهای محافظتی', profs: ['PR-SLP'], quals: ['QUAL-DYSPHAGIA-CARE'] },
      { code: 'INT-SENSORY-INT', name_fa: 'یکپارچه‌سازی حسی و کاردرمانی ذهنی کودکان', name_en: 'Sensory Integration & Pediatric Cognitive Therapy', cat: 'OCCUPATIONAL_THERAPY', desc: 'بهبود پردازش حسی و مهارت‌های حرکتی ظریف', profs: ['PR-OT'], quals: ['QUAL-SENSORY-INTEGRATION'] },
    ];

    for (const inv of interventions) {
      await q.query(`
        INSERT INTO service_case.interventions (
          code, name_fa, name_en, category, description, authorized_profession_codes, required_qualifications, is_active
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, true
        )
        ON CONFLICT (code) DO UPDATE SET
          name_fa = EXCLUDED.name_fa,
          name_en = EXCLUDED.name_en,
          category = EXCLUDED.category,
          description = EXCLUDED.description,
          authorized_profession_codes = EXCLUDED.authorized_profession_codes,
          required_qualifications = EXCLUDED.required_qualifications,
          is_active = EXCLUDED.is_active
      `, [inv.code, inv.name_fa, inv.name_en, inv.cat, inv.desc, inv.profs, inv.quals]);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;
    await q.query(`DROP TABLE IF EXISTS user_profiles.provider_scope_authorizations CASCADE`);
    await q.query(`DROP TABLE IF EXISTS user_profiles.provider_qualifications CASCADE`);
    await q.query(`DROP TABLE IF EXISTS service_case.service_topic_linkages CASCADE`);
    await q.query(`DROP TABLE IF EXISTS service_case.service_delivery_modes CASCADE`);
    await q.query(`DROP TABLE IF EXISTS service_case.service_interventions CASCADE`);
    await q.query(`DROP TABLE IF EXISTS service_case.interventions CASCADE`);
    await q.query(`DROP TABLE IF EXISTS user_profiles.provider_licenses CASCADE`);
    await q.query(`
      ALTER TABLE user_profiles.provider_catalog
      DROP COLUMN IF EXISTS profession_code,
      DROP COLUMN IF EXISTS subspecialties,
      DROP COLUMN IF EXISTS scope_of_practice,
      DROP COLUMN IF EXISTS synonyms,
      DROP COLUMN IF EXISTS translations;
    `);
    await q.query(`DROP TABLE IF EXISTS user_profiles.professions CASCADE`);
  }
}
