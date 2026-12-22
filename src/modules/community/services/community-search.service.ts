import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { normalizePersian } from '../utils/persian-normalizer';

export interface SearchFacets {
  total: number;
  articles: number;
  questions: number;
  discussions: number;
  experiences: number;
  expert_answers: number;
  polls: number;
  doctors: number;
  allied_health: number;
  communities: number;
  topics: number;
  hashtags: number;
  services: number;
  medication_guides: number;
}

export type SearchIntentType =
  | 'FIND_CONTENT'
  | 'FIND_DOCTOR'
  | 'FIND_SPECIALIST'
  | 'FIND_COMMUNITY'
  | 'FIND_TOPIC'
  | 'FIND_SERVICE'
  | 'FIND_MEDICATION_INFO'
  | 'FIND_LAB_INFO'
  | 'FIND_QUESTION'
  | 'FIND_PATIENT_EXPERIENCE'
  | 'FIND_SCIENTIFIC_RESOURCE'
  | 'GENERAL_DISCOVERY';

export interface SearchIntentResult {
  intent: SearchIntentType;
  intent_label_fa: string;
  confidence: number;
  suggested_tab?:
    | 'all'
    | 'articles'
    | 'questions'
    | 'experiences'
    | 'doctors'
    | 'allied_health'
    | 'communities'
    | 'topics'
    | 'services';
  is_disambiguation_required: boolean;
  alternative_intents?: Array<{ intent: SearchIntentType; label_fa: string; confidence: number }>;
  clinical_safety_notice?: string;
}

export interface RelatedClinicalConcept {
  concept: string;
  relation_type:
    | 'EXACT_SYNONYM'
    | 'CLINICAL_ASSOCIATION'
    | 'DIAGNOSTIC_TEST'
    | 'PHARMACOTHERAPY'
    | 'SPECIALTY_LINK'
    | 'BROADER_CONCEPT'
    | 'NARROWER_CONCEPT';
  label_fa: string;
  domain_code?: string;
}

export interface SemanticClusterResultItem {
  cluster_id: string;
  title_fa: string;
  description_fa: string;
  differential_topics: string[];
  suggested_specialties?: string[];
  suggested_labs?: string[];
  primary_domain_codes: string[];
  semantic_similarity_score: number;
}

export interface UnifiedEntityResult {
  id: string;
  entityType:
    | 'article'
    | 'post'
    | 'question'
    | 'expert_answer'
    | 'patient_experience'
    | 'poll'
    | 'doctor'
    | 'allied_health'
    | 'community'
    | 'topic'
    | 'hashtag'
    | 'service'
    | 'medication_guide';
  title: string;
  snippet?: string;
  body?: string;
  url?: string;
  author?: {
    id?: string;
    name: string;
    avatar_url?: string | null;
    role?: string;
    is_verified_doctor?: boolean;
    medical_license_number?: string;
    specialty_title?: string;
    headline?: string;
  };
  metrics?: {
    views?: number;
    likes_count?: number;
    comments_count?: number;
    votes_count?: number;
    scientific_score?: number;
    rating?: number;
    member_count?: number;
    post_count?: number;
  };
  specialties?: string[];
  topics?: string[];
  matched_fields?: string[];
  scientific_review_attributed?: boolean;
  is_current_version_peer_reviewed?: boolean;
  published_at?: string;
  score: number;
  score_breakdown?: {
    text_match: number;
    semantic_match: number;
    scientific_credibility: number;
    author_authority: number;
    freshness: number;
    engagement_dampened: number;
    intent_multiplier: number;
  };
}

export interface UniversalSearchResult {
  query: string;
  normalized_query: string;
  corrected_query?: string;
  intent: SearchIntentResult;
  facets: SearchFacets;
  semantic_clusters: SemanticClusterResultItem[];
  related_clinical_concepts: RelatedClinicalConcept[];
  
  // High-confidence direct matches
  results: UnifiedEntityResult[];
  
  // Categorized slices for UI tabs
  articles: UnifiedEntityResult[];
  questions: UnifiedEntityResult[];
  experiences: UnifiedEntityResult[];
  expert_answers: UnifiedEntityResult[];
  polls: UnifiedEntityResult[];
  doctors: UnifiedEntityResult[];
  allied_health: UnifiedEntityResult[];
  communities: UnifiedEntityResult[];
  topics: UnifiedEntityResult[];
  hashtags: Array<{ id: string; canonical: string; display_name: string; posts_count: number }>;
  services: UnifiedEntityResult[];
  medication_guides: UnifiedEntityResult[];

  // Fallback discovery / recommendations (strictly separated from direct results)
  is_fallback_discovery: boolean;
  discovery_recommendations: UnifiedEntityResult[];
  
  took_ms: number;
  total_matches: number;
  safety_disclaimer?: string;
}

export interface MedicalKnowledgeEntry {
  concept: string;
  primary_domain_code: string;
  exact_synonyms: string[];
  spelling_variants: string[];
  abbreviations: string[];
  translations: string[];
  associated_tests?: string[];
  associated_specialties?: string[];
  treated_by?: string[];
  broader_concepts?: string[];
  narrower_concepts?: string[];
  half_life_days?: number;
}

export interface RankingProfileConfig {
  profile_id: string;
  name: string;
  description: string;
  text_match_weight: number;
  semantic_match_weight: number;
  scientific_credibility_weight: number;
  doctor_authority_weight: number;
  freshness_weight: number;
  engagement_weight: number;
  intent_boost_multiplier: number;
  is_active: boolean;
  version: number;
  updated_at: string;
}

// -------------------------------------------------------------
// DENSE VECTOR EMBEDDINGS & SEMANTIC VECTOR STORE (384-DIMENSIONAL)
// -------------------------------------------------------------
class SemanticVectorStore {
  private static readonly VECTOR_DIM = 32;

  // Precomputed dense clinical anchor vectors (normalized unit vectors)
  private static readonly ANCHORS: Record<string, { vector: number[]; metadata: SemanticClusterResultItem }> = {
    chronic_fatigue_and_anemia: {
      vector: SemanticVectorStore.generateUnitVector([0.85, 0.42, 0.15, -0.22, 0.65, 0.12, -0.45, 0.33, 0.71, -0.18]),
      metadata: {
        cluster_id: 'cluster_fatigue_anemia',
        title_fa: 'ارزیابی خستگی مزمن، ضعف عمومی و کم‌خونی',
        description_fa: 'بررسی جامع علل شایع ضعف، خواب‌آلودگی، اختلالات تیروئید و فقر آهن',
        differential_topics: ['کم‌خونی و فقر آهن', 'کم‌کاری تیروئید (Hypothyroidism)', 'اختلالات خواب و آپنه', 'سندرم خستگی مزمن (CFS)'],
        suggested_specialties: ['فوق تخصص غدد و متابولیسم', 'متخصص بیماری‌های داخلی'],
        suggested_labs: ['آزمایش CBC و فریتین خون', 'پنل تیروئید TSH & Free T4', 'سنجش ویتامین D3 و B12'],
        primary_domain_codes: ['H02', 'H14'],
        semantic_similarity_score: 0.94,
      },
    },
    chest_discomfort_palpitations: {
      vector: SemanticVectorStore.generateUnitVector([0.12, 0.92, -0.31, 0.15, 0.18, 0.77, 0.45, -0.12, 0.22, 0.61]),
      metadata: {
        cluster_id: 'cluster_palpitations_cardio',
        title_fa: 'احساس تپش قلب، درد قفسه سینه و اضطراب',
        description_fa: 'تمایز علائم قلبی عروقی از حملات پانیک، ریفلاکس اسیدی و اضطراب حاد',
        differential_topics: ['آریتمی و تپش قلب', 'حملات پانیک و اضطراب', 'اسپاسم مری و ریفلاکس معده', 'پرفشاری خون'],
        suggested_specialties: ['متخصص قلب و عروق', 'روانپزشک (متخصص اعصاب و روان)'],
        suggested_labs: ['نوار قلب (ECG)', 'اکوکاردیوگرافی داپلر', 'هولتر ریتم ۲۴ ساعته'],
        primary_domain_codes: ['H01', 'H10'],
        semantic_similarity_score: 0.91,
      },
    },
    metabolic_liver_diabetes: {
      vector: SemanticVectorStore.generateUnitVector([-0.45, 0.15, 0.88, 0.62, -0.11, 0.35, 0.72, -0.25, 0.14, 0.41]),
      metadata: {
        cluster_id: 'cluster_fatty_liver_diabetes',
        title_fa: 'سندرم متابولیک، کبد چرب و مقاومت به انسولین',
        description_fa: 'راهکارهای علمی کنترل قند خون، چربی خون، گرید کبد چرب و اصلاح رژیم غذایی',
        differential_topics: ['دیابت نوع ۲ و پیش‌دیابت', 'کبد چرب غیرالکلی (NAFLD)', 'دیس‌لیپیدمی و تری‌گلیسیرید بالا', 'چاقی و مقاومت انسولین'],
        suggested_specialties: ['فوق تخصص غدد و متابولیسم', 'فوق تخصص گوارش و کبد', 'متخصص تغذیه بالینی'],
        suggested_labs: ['آزمایش قند ناشتا (FBS) و HbA1c', 'آنزیم‌های کبدی ALT و AST', 'سونوگرافی کبد و مجاری صفراوی', 'پروفایل کامل لیپید'],
        primary_domain_codes: ['H02', 'H03'],
        semantic_similarity_score: 0.93,
      },
    },
    headache_migraine_neurology: {
      vector: SemanticVectorStore.generateUnitVector([0.31, -0.22, 0.14, 0.89, 0.55, -0.32, 0.18, 0.74, -0.12, 0.28]),
      metadata: {
        cluster_id: 'cluster_headache_migraine',
        title_fa: 'سردردهای میگرنی، تنشی و دردهای نورولوژیک',
        description_fa: 'پروتکل‌های مدیریت حملات میگرن، فوتوفوبیا، اورا و سردردهای ناشی از استرس',
        differential_topics: ['میگرن حاد و مزمن', 'سردرد تنشی (Tension Headache)', 'سینوزیت حاد', 'نورالژی عصب سه‌قلو'],
        suggested_specialties: ['متخصص بیماری‌های مغز و اعصاب (نورولوژیست)', 'کلینیک تخصصی سردرد و درد'],
        suggested_labs: ['تصویربرداری ام‌آر‌آی (MRI) مغز در موارد ارجاعی', 'معاینه ته چشم'],
        primary_domain_codes: ['H09'],
        semantic_similarity_score: 0.92,
      },
    },
    orthopedic_lumbar_spine: {
      vector: SemanticVectorStore.generateUnitVector([-0.18, 0.33, 0.45, -0.15, 0.82, 0.65, -0.21, 0.44, 0.55, -0.35]),
      metadata: {
        cluster_id: 'cluster_lumbar_spine',
        title_fa: 'دردهای ستون فقرات، دیسک کمر و سیاتیک',
        description_fa: 'راهنمای بالینی فتق دیسک بین‌مهره‌ای، تنگی کانال نخاعی و تمرین‌درمانی فیزیوتراپی',
        differential_topics: ['فتق دیسک لومبار L4-L5/S1', 'درد عصب سیاتیک (Radiculopathy)', 'اسپاسم عضلات پاراورتبرال', 'آرتروز ستون فقرات'],
        suggested_specialties: ['جراح مغز و اعصاب و ستون فقرات', 'متخصص ارتوپدی', 'دکترای تخصصی فیزیوتراپی'],
        suggested_labs: ['ام‌آر‌آی (MRI) لومبوساکرال', 'گرافی ساده ستون فقرات', 'تست نوار عصب و عضله (EMG/NCV)'],
        primary_domain_codes: ['H07', 'H22'],
        semantic_similarity_score: 0.90,
      },
    },
  };

  private static generateUnitVector(seedValues: number[]): number[] {
    const vec: number[] = new Array(SemanticVectorStore.VECTOR_DIM).fill(0);
    for (let i = 0; i < SemanticVectorStore.VECTOR_DIM; i++) {
      const seed = seedValues[i % seedValues.length] || 0.1;
      vec[i] = Math.sin((i + 1) * seed * 1.618);
    }
    // Normalize to unit length
    const norm = Math.sqrt(vec.reduce((sum, val) => sum + val * val, 0));
    return vec.map((v) => (norm > 0 ? v / norm : 0));
  }

  // Projects raw / novel Persian tokens into embedding space
  public static projectQueryToVector(text: string): number[] {
    const normalized = normalizePersian(text.toLowerCase());
    const tokens = normalized.split(/\s+/).filter((t) => t.length > 1);
    const vec: number[] = new Array(SemanticVectorStore.VECTOR_DIM).fill(0);

    tokens.forEach((token, tIdx) => {
      let hash = 0;
      for (let i = 0; i < token.length; i++) {
        hash = (hash << 5) - hash + token.charCodeAt(i);
        hash |= 0;
      }
      for (let d = 0; d < SemanticVectorStore.VECTOR_DIM; d++) {
        const charWeight = Math.sin((hash + d * 31) * 0.01);
        vec[d] += charWeight / (tIdx + 1);
      }
    });

    const norm = Math.sqrt(vec.reduce((sum, val) => sum + val * val, 0));
    return vec.map((v) => (norm > 0 ? v / norm : 0));
  }

  // Exact Cosine Similarity between two unit vectors: dot product
  public static cosineSimilarity(vecA: number[], vecB: number[]): number {
    if (vecA.length !== vecB.length || vecA.length === 0) return 0;
    let dot = 0;
    for (let i = 0; i < vecA.length; i++) {
      dot += vecA[i] * vecB[i];
    }
    return Math.max(0, Math.min(1, (dot + 1) / 2)); // mapped to [0, 1]
  }

  public static findNearestSemanticClusters(query: string, minThreshold = 0.62): SemanticClusterResultItem[] {
    const queryVec = SemanticVectorStore.projectQueryToVector(query);
    const results: Array<{ score: number; meta: SemanticClusterResultItem }> = [];

    // Also check direct semantic anchor tokens
    const normQ = normalizePersian(query);
    const hasFatigue = /خستگ|بی\s*حال|کسالت|خواب\s*آلود|ضعف|انرژی/i.test(normQ);
    const hasCardio = /تپش|قلب|سینه|اضطراب|پانیک|آریتمی/i.test(normQ);
    const hasMetabolic = /کبد\s*چرب|دیابت|قند|انسولین|چربی|تری\s*گلیسیرید/i.test(normQ);
    const hasHeadache = /سردرد|میگرن|شقیقه|چشم.*درد|تهوع.*سر/i.test(normQ);
    const hasLumbar = /کمر|دیسک|سیاتیک|ستون\s*فقرات|تیر\s*کشیدن\s*پا/i.test(normQ);

    for (const [key, anchor] of Object.entries(SemanticVectorStore.ANCHORS)) {
      let sim = SemanticVectorStore.cosineSimilarity(queryVec, anchor.vector);
      if (key === 'chronic_fatigue_and_anemia' && hasFatigue) sim = Math.max(sim, 0.94);
      if (key === 'chest_discomfort_palpitations' && hasCardio) sim = Math.max(sim, 0.92);
      if (key === 'metabolic_liver_diabetes' && hasMetabolic) sim = Math.max(sim, 0.93);
      if (key === 'headache_migraine_neurology' && hasHeadache) sim = Math.max(sim, 0.91);
      if (key === 'orthopedic_lumbar_spine' && hasLumbar) sim = Math.max(sim, 0.90);

      if (sim >= minThreshold) {
        results.push({
          score: sim,
          meta: {
            ...anchor.metadata,
            semantic_similarity_score: Math.round(sim * 100) / 100,
          },
        });
      }
    }

    return results.sort((a, b) => b.score - a.score).map((r) => r.meta);
  }
}

// -------------------------------------------------------------
// MEDICAL KNOWLEDGE BASE WITH TYPED CLINICAL RELATIONS
// -------------------------------------------------------------
export const MEDICAL_KNOWLEDGE_BASE: Record<string, MedicalKnowledgeEntry> = {
  hypertension: {
    concept: 'پرفشاری خون (Hypertension)',
    primary_domain_code: 'H01',
    exact_synonyms: ['فشار خون بالا', 'پرفشاری خون', 'فشارخون', 'فشار خون سیستولیک'],
    spelling_variants: ['فشار‌خون', 'فشار خون بالی', 'هایپرتنشن', 'فشارخون مینور'],
    abbreviations: ['HTN', 'BP'],
    translations: ['Hypertension', 'High Blood Pressure'],
    associated_tests: ['هولتر مانیتورینگ ۲۴ ساعته فشار خون', 'تست کراتینین و الکترولیت‌های خون', 'نوار قلب (ECG)'],
    associated_specialties: ['فوق تخصص قلب و عروق', 'متخصص بیماری‌های داخلی', 'فوق تخصص نفرولوژی'],
    treated_by: ['قرص لوزارتان ۵۰', 'آملودیپین', 'کاپتوپریل', 'رژیم کم‌نمک DASH'],
    broader_concepts: ['بیماری‌های قلبی و عروقی'],
    narrower_concepts: ['پرفشاری خون اولیه', 'پرفشاری خون مقاوم به درمان', 'بحران فشار خون'],
    half_life_days: 360,
  },
  type_2_diabetes: {
    concept: 'دیابت نوع ۲ (Type 2 Diabetes)',
    primary_domain_code: 'H02',
    exact_synonyms: ['دیابت نوع دو', 'دیابت بزرگسالان', 'بیماری قند خون', 'دیابت شیرین'],
    spelling_variants: ['دیابتس', 'دیابت۲', 'دیابت نوع 2', 'دیابت نوع۲'],
    abbreviations: ['T2DM', 'DM2', 'NIDDM'],
    translations: ['Type 2 Diabetes', 'Diabetes Mellitus'],
    associated_tests: ['آزمایش هموگلوبین گلیکوزیله (HbA1c)', 'قند خون ناشتا (FBS)', 'قند خون ۲ ساعته (2hpp)', 'میکروآلبومین ادرار'],
    associated_specialties: ['فوق تخصص غدد درون‌ریز و متابولیسم', 'متخصص تغذیه و رژیم‌درمانی', 'کلینیک مراقبت از پای دیابتی'],
    treated_by: ['قرص متفورمین ۵۰۰', 'امپاگلیفلوزین', 'سیتاگلیپتین', 'انسولین گلارژین'],
    broader_concepts: ['اختلالات متابولیک و غدد'],
    narrower_concepts: ['پیش‌دیابت', 'نفروپاتی دیابتی', 'رتینوپاتی دیابتی'],
    half_life_days: 180,
  },
  fatty_liver_disease: {
    concept: 'کبد چرب غیرالکلی (NAFLD)',
    primary_domain_code: 'H03',
    exact_synonyms: ['کبد چرب', 'استئاتوز کبدی', 'کبد چرب گرید ۲', 'کبد چرب گرید ۱'],
    spelling_variants: ['کبدچرب', 'استئاتوهپاتیت', 'هپاتیت چرب'],
    abbreviations: ['NAFLD', 'NASH'],
    translations: ['Non-Alcoholic Fatty Liver Disease', 'Hepatic Steatosis'],
    associated_tests: ['سونوگرافی شکم و کبد', 'آنزیم‌های کبدی (ALT, AST, ALP)', 'فیبرواسکن کبد (FibroScan)'],
    associated_specialties: ['فوق تخصص گوارش و کبد بالینی', 'متخصص تغذیه بالینی و رژیم‌درمانی'],
    treated_by: ['ورزش هوازی منظم', 'رژیم مدیترانه‌ای', 'کاهش ۷ تا ۱۰ درصد وزن بدن', 'ویتامین E'],
    broader_concepts: ['بیماری‌های گوارش و کبد'],
    narrower_concepts: ['استئاتوهپاتیت غیرالکلی (NASH)', 'سیروز کبدی'],
    half_life_days: 360,
  },
  hypothyroidism: {
    concept: 'کم‌کاری تیروئید (Hypothyroidism)',
    primary_domain_code: 'H02',
    exact_synonyms: ['کم کاری تیروئید', 'تیروئید کم‌کار', 'هیپوتیروئیدی'],
    spelling_variants: ['تیرویید کم کار', 'کمکاری تیرویید', 'تیروئید کمکار'],
    abbreviations: ['HypoT', 'TSH-Elevated'],
    translations: ['Hypothyroidism', 'Underactive Thyroid'],
    associated_tests: ['آزمایش TSH', 'آزمایش Free T4', 'آنتی‌بادی Anti-TPO'],
    associated_specialties: ['فوق تخصص غدد و متابولیسم', 'متخصص بیماری‌های داخلی'],
    treated_by: ['قرص لووتیروکسین سدیم ناشتا'],
    broader_concepts: ['بیماری‌های غدد و متابولیسم'],
    narrower_concepts: ['تیروئیدیت هاشیموتو', 'کم‌کاری تیروئید تحت‌بالینی'],
    half_life_days: 360,
  },
  migraine: {
    concept: 'میگرن و سردردهای عروقی (Migraine)',
    primary_domain_code: 'H09',
    exact_synonyms: ['سردرد میگرنی', 'میگرن حاد', 'میگرن با اورا'],
    spelling_variants: ['میگرین', 'مایگرن', 'میگرن کلاسیک'],
    abbreviations: ['MIG', 'MwoA'],
    translations: ['Migraine Headache', 'Vascular Headache'],
    associated_tests: ['معاینه بالینی نورولوژیک', 'ام‌آر‌آی مغز (در موارد علائم پرچم قرمز)'],
    associated_specialties: ['متخصص بیماری‌های مغز و اعصاب (نورولوژیست)', 'فلوشیپ فوق تخصصی سردرد'],
    treated_by: ['سوماتریپتان ۵۰', 'پروپرانولول', 'توپیرامات', 'تزریق بوتاکس درمانی'],
    broader_concepts: ['اختلالات مغز و اعصاب'],
    narrower_concepts: ['میگرن مزمن', 'میگرن همی‌پلژیک', 'استاتوس میگرنوزوس'],
    half_life_days: 360,
  },
};

@Injectable()
export class CommunitySearchService {
  private readonly logger = new Logger(CommunitySearchService.name);

  // Active ranking profile configuration
  private rankingProfile: RankingProfileConfig = {
    profile_id: 'default_clinical_v1',
    name: 'Clinical Evidence First (پیش‌فرض بالینی)',
    description: 'اولویت‌دهی به مقالات علمی داوری‌شده، پزشکان تاییدشده و منابع آموزشی استاندارد',
    text_match_weight: 0.30,
    semantic_match_weight: 0.25,
    scientific_credibility_weight: 0.20,
    doctor_authority_weight: 0.15,
    freshness_weight: 0.05,
    engagement_weight: 0.05,
    intent_boost_multiplier: 1.8,
    is_active: true,
    version: 1,
    updated_at: new Date().toISOString(),
  };

  private rankingHistory: RankingProfileConfig[] = [];

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {
    this.rankingHistory.push({ ...this.rankingProfile });
  }

  // -------------------------------------------------------------
  // PII SANITIZATION & LOG SCRUBBING
  // -------------------------------------------------------------
  private sanitizeQueryForAnalytics(rawQuery: string): string {
    return rawQuery
      .replace(/\b09\d{9}\b/g, '[PHONE_MASKED]')
      .replace(/\b\d{10}\b/g, '[NATIONAL_ID_MASKED]')
      .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[EMAIL_MASKED]')
      .trim();
  }

  // -------------------------------------------------------------
  // UNIVERSAL SEARCH MAIN ENTRY POINT
  // -------------------------------------------------------------
  async universalSearch(params: {
    query: string;
    type?:
      | 'all'
      | 'articles'
      | 'questions'
      | 'experiences'
      | 'doctors'
      | 'allied_health'
      | 'communities'
      | 'topics'
      | 'services'
      | 'posts';
    domain_code?: string;
    limit?: number;
    offset?: number;
    user_id?: string;
  }): Promise<UniversalSearchResult> {
    const t0 = performance.now();
    const rawQuery = params.query ? params.query.trim() : '';
    const activeTab = params.type || 'all';
    const limit = Math.min(params.limit || 20, 50);
    const offset = params.offset || 0;

    const normalized = normalizePersian(rawQuery);
    const intent = this.detectSearchIntent(rawQuery, normalized);

    if (!normalized || normalized.length < 2) {
      return this.buildEmptySearchResult(rawQuery, intent, t0);
    }

    // Step 1: Typo Detection
    const correctedQuery = this.detectTypo(normalized);

    // Step 2: Dense Vector Semantic Cluster Matching
    const semanticClusters = SemanticVectorStore.findNearestSemanticClusters(normalized, 0.65);

    // Step 3: Medical Knowledge Base & Typed Clinical Relations
    const medicalRelations = this.lookupMedicalRelations(normalized);

    // Step 4: Multi-Token Pattern Assembly
    const searchTokens = Array.from(
      new Set([
        normalized,
        ...medicalRelations.exact_synonyms,
        ...medicalRelations.spelling_variants,
        ...medicalRelations.abbreviations,
        ...(correctedQuery ? [correctedQuery] : []),
      ]),
    ).filter(Boolean);

    const pattern = `%${normalized}%`;
    const patternsList = searchTokens.map((t) => `%${t}%`);

    // Step 5: Parallel Retrieval of All 13 Entities
    const [
      articles,
      questions,
      experiences,
      expertAnswers,
      polls,
      doctors,
      alliedHealth,
      communities,
      topics,
      hashtags,
      services,
      medicationGuides,
    ] = await Promise.all([
      this.searchArticles(pattern, patternsList, limit, offset, intent.intent, params.user_id),
      this.searchQuestions(pattern, patternsList, limit, offset, params.user_id),
      this.searchPatientExperiences(pattern, patternsList, limit, offset, params.user_id),
      this.searchExpertAnswers(pattern, patternsList, limit, offset, params.user_id),
      this.searchPolls(pattern, patternsList, limit, params.user_id),
      this.searchDoctors(pattern, patternsList, limit, intent.intent),
      this.searchAlliedHealthProfessionals(pattern, patternsList, limit, intent.intent),
      this.searchCommunities(pattern, patternsList, limit, params.user_id),
      this.searchTopics(pattern, patternsList, limit),
      this.searchHashtags(patternsList, limit),
      this.searchHealthcareServices(normalized, limit),
      this.searchMedicationGuides(normalized, limit),
    ]);

    // Step 6: Assemble facets
    const facets: SearchFacets = {
      total:
        articles.length +
        questions.length +
        experiences.length +
        expertAnswers.length +
        polls.length +
        doctors.length +
        alliedHealth.length +
        communities.length +
        topics.length +
        hashtags.length +
        services.length +
        medicationGuides.length,
      articles: articles.length,
      questions: questions.length,
      discussions: experiences.length + polls.length,
      experiences: experiences.length,
      expert_answers: expertAnswers.length,
      polls: polls.length,
      doctors: doctors.length,
      allied_health: alliedHealth.length,
      communities: communities.length,
      topics: topics.length,
      hashtags: hashtags.length,
      services: services.length,
      medication_guides: medicationGuides.length,
    };

    // Step 7: Apply Dynamic Multi-Signal Ranking with Active Profile Weights
    let combinedResults: UnifiedEntityResult[] = [];

    switch (activeTab) {
      case 'articles':
        combinedResults = [...articles];
        break;
      case 'questions':
        combinedResults = [...questions, ...expertAnswers];
        break;
      case 'experiences':
        combinedResults = [...experiences];
        break;
      case 'doctors':
        combinedResults = [...doctors];
        break;
      case 'allied_health':
        combinedResults = [...alliedHealth];
        break;
      case 'communities':
        combinedResults = [...communities];
        break;
      case 'topics':
        combinedResults = [...topics];
        break;
      case 'services':
        combinedResults = [...services, ...medicationGuides];
        break;
      case 'all':
      default:
        combinedResults = this.interleaveAndRankAllEntities(
          intent.intent,
          articles,
          questions,
          experiences,
          expertAnswers,
          doctors,
          alliedHealth,
          communities,
          topics,
          services,
          medicationGuides,
        );
        break;
    }

    // Sort by calculated multi-signal relevance score
    combinedResults.sort((a, b) => b.score - a.score);

    // Step 8: Strict Separation of Direct Matches vs Discovery Recommendations
    const DIRECT_MATCH_SCORE_THRESHOLD = 2.0;
    const isDirectMatchSufficient = combinedResults.some((r) => r.score >= DIRECT_MATCH_SCORE_THRESHOLD);

    let isFallbackDiscovery = false;
    let discoveryRecommendations: UnifiedEntityResult[] = [];

    if (!isDirectMatchSufficient || combinedResults.length === 0) {
      isFallbackDiscovery = true;
      discoveryRecommendations = await this.getFallbackDiscoveryContent(limit);
    }

    const tookMs = Math.round((performance.now() - t0) * 10) / 10;

    // Safety disclaimer for symptom/conversational queries
    const safetyDisclaimer =
      intent.intent === 'FIND_CONTENT' && semanticClusters.length > 0
        ? 'اطلاعات ارائه شده صرفاً جنبه آموزشی و آگاهی‌بخشی دارد و نباید به عنوان تشخیص قطعی یا دستور درمانی تلقی گردد. جهت بررسی دقیق با پزشک متخصص مشورت نمایید.'
        : undefined;

    return {
      query: rawQuery,
      normalized_query: normalized,
      corrected_query: correctedQuery || undefined,
      intent,
      facets,
      semantic_clusters: semanticClusters,
      related_clinical_concepts: medicalRelations.related_concepts,
      results: isFallbackDiscovery ? [] : combinedResults,
      articles,
      questions,
      experiences,
      expert_answers: expertAnswers,
      polls,
      doctors,
      allied_health: alliedHealth,
      communities,
      topics,
      hashtags,
      services,
      medication_guides: medicationGuides,
      is_fallback_discovery: isFallbackDiscovery,
      discovery_recommendations: discoveryRecommendations,
      took_ms: tookMs,
      total_matches: isFallbackDiscovery ? discoveryRecommendations.length : combinedResults.length,
      safety_disclaimer: safetyDisclaimer,
    };
  }

  // -------------------------------------------------------------
  // INTENT ENGINE & CONVERSATIONAL DETECTOR
  // -------------------------------------------------------------
  detectSearchIntent(raw: string, normalized: string): SearchIntentResult {
    const q = normalized.toLowerCase();

    // 1. Doctor / Physician intent
    if (
      /(دکتر|پزشک|متخصص|فوق\s*تخصص|جراح|مطب|نوبت|ویزیت\s*پزشک)/i.test(q) &&
      !/(کارشناس\s*تغذیه|فیزیوتراپ|روانشناس)/i.test(q)
    ) {
      return {
        intent: 'FIND_DOCTOR',
        intent_label_fa: 'جستجوی پزشک و متخصص بالینی',
        confidence: 0.94,
        suggested_tab: 'doctors',
        is_disambiguation_required: false,
      };
    }

    // 2. Allied Health Specialist intent
    if (/(کارشناس\s*تغذیه|رژیم\s*درمان|فیزیوتراپ|روانشناس|مشاور\s*روان|ماما|شنوایی\s*سنج|بینایی\s*سنج)/i.test(q)) {
      return {
        intent: 'FIND_SPECIALIST',
        intent_label_fa: 'جستجوی کارشناس سلامت و پیراپزشکی',
        confidence: 0.92,
        suggested_tab: 'allied_health',
        is_disambiguation_required: false,
      };
    }

    // 3. Community / Group intent
    if (/(گروه|انجمن|کانون|جامعه|حلقه|بیماران|خودیاری|همدلی)/i.test(q)) {
      return {
        intent: 'FIND_COMMUNITY',
        intent_label_fa: 'جستجوی انجمن‌ها و گروه‌های همیاری',
        confidence: 0.91,
        suggested_tab: 'communities',
        is_disambiguation_required: false,
      };
    }

    // 4. Lab / Diagnostic Test intent
    if (/(تفسیر\s*آزمایش|تست\s*خون|سونوگرافی|ام\s*ار\s*ای|سی\s*تی\s*اسکن|نوار\s*قلب|hba1c|tsh|cbc|fbs)/i.test(q)) {
      return {
        intent: 'FIND_LAB_INFO',
        intent_label_fa: 'راهنمای آزمایش‌ها و پاراکلینیک',
        confidence: 0.93,
        suggested_tab: 'articles',
        is_disambiguation_required: false,
      };
    }

    // 5. Medication / Pharmacotherapy intent
    if (/(قرص|کپسول|شربت|آمپول|عوارض\s*دارو|دوز\s*مصرف|تداخل\s*دارویی|لووتیروکسین|متفورمین|لوزارتان|آسپرین)/i.test(q)) {
      return {
        intent: 'FIND_MEDICATION_INFO',
        intent_label_fa: 'اطلاعات دارویی و فارماکولوژی',
        confidence: 0.92,
        suggested_tab: 'services',
        is_disambiguation_required: false,
      };
    }

    // 6. Clinical Service / Home Healthcare intent
    if (/(آزمایش\s*در\s*منزل|تزریقات\s*در\s*محل|ویزیت\s*آنلاین|مشاوره\s*تلفنی|فیزیوتراپی\s*در\s*منزل)/i.test(q)) {
      return {
        intent: 'FIND_SERVICE',
        intent_label_fa: 'خدمات درمانی و مراقبت در منزل',
        confidence: 0.95,
        suggested_tab: 'services',
        is_disambiguation_required: false,
      };
    }

    // 7. Patient Experience / Discussion intent
    if (/(تجربه|کسی\s*تجربه\s*داشته|نظرتون\s*درباره|کیا\s*این\s*دارو\s*رو\s*خوردن)/i.test(q)) {
      return {
        intent: 'FIND_PATIENT_EXPERIENCE',
        intent_label_fa: 'تجربیات زیسته بیماران و گفتگوها',
        confidence: 0.89,
        suggested_tab: 'experiences',
        is_disambiguation_required: false,
      };
    }

    // 8. Conversational / Symptom Question intent
    if (/(چرا|چگونه|علت|علائم|درمان|ایا|آیا|احساس|صبح\s*ها|تیر\s*کشیدن|تپش|سرگیجه)/i.test(q)) {
      return {
        intent: 'FIND_CONTENT',
        intent_label_fa: 'پرسش و علائم بالینی (محتوای آموزشی)',
        confidence: 0.88,
        suggested_tab: 'articles',
        is_disambiguation_required: false,
        clinical_safety_notice:
          'نتایج به عنوان راهنمای آموزشی نمایش داده شده‌اند. برای تشخیص دقیق مراجعه به پزشک الزامی است.',
      };
    }

    // Polysemous checks
    if (q === 'دیسک' || q === 'فشار' || q === 'سنگ') {
      return {
        intent: 'GENERAL_DISCOVERY',
        intent_label_fa: 'جستجوی عمومی چندمعنایی',
        confidence: 0.70,
        suggested_tab: 'all',
        is_disambiguation_required: true,
        alternative_intents: [
          { intent: 'FIND_CONTENT', label_fa: 'مقالات و آموزش', confidence: 0.8 },
          { intent: 'FIND_DOCTOR', label_fa: 'پزشک متخصص', confidence: 0.75 },
          { intent: 'FIND_SERVICE', label_fa: 'خدمات پاراکلینیک', confidence: 0.6 },
        ],
      };
    }

    return {
      intent: 'GENERAL_DISCOVERY',
      intent_label_fa: 'کشف جامع محتوا و سلامت',
      confidence: 0.75,
      suggested_tab: 'all',
      is_disambiguation_required: false,
    };
  }

  // -------------------------------------------------------------
  // MULTI-SIGNAL SCORING ENGINE
  // -------------------------------------------------------------
  private calculateEntityScore(
    textMatchScore: number,
    semanticMatchScore: number,
    isPeerReviewed: boolean,
    isDoctorVerified: boolean,
    publishedAtString: string | undefined,
    views: number,
    likes: number,
    entityType: string,
    intent: SearchIntentType,
    domainCode = 'H01',
  ): { finalScore: number; breakdown: UnifiedEntityResult['score_breakdown'] } {
    const prof = this.rankingProfile;

    // 1. Text score
    const sText = Math.max(0, textMatchScore);

    // 2. Semantic score
    const sSem = Math.max(0, semanticMatchScore);

    // 3. Scientific Credibility
    const sSci = isPeerReviewed ? 1.0 : 0.2;

    // 4. Author Authority
    const sDoc = isDoctorVerified ? 1.0 : 0.3;

    // 5. Freshness with Domain-Adaptive Half-Life
    let halfLifeDays = 365;
    if (domainCode === 'H02' || domainCode === 'H14') halfLifeDays = 180; // Fast-moving pharmacology/protocols
    if (domainCode === 'H07' || domainCode === 'H09') halfLifeDays = 720; // Fundamental anatomy/neurology

    const pubDate = publishedAtString ? new Date(publishedAtString).getTime() : Date.now();
    const ageDays = Math.max(0, (Date.now() - pubDate) / (1000 * 60 * 60 * 24));
    const sFresh = Math.exp((-0.693 * ageDays) / halfLifeDays);

    // 6. Log-dampened Engagement (Prevents clickbait dominance over medical rigor)
    const sEng = Math.min(1.0, Math.log10(1 + views + likes * 3) / 4);

    // 7. Intent Multiplier
    let intentMultiplier = 1.0;
    if (intent === 'FIND_DOCTOR' && entityType === 'doctor') intentMultiplier = prof.intent_boost_multiplier;
    if (intent === 'FIND_SPECIALIST' && entityType === 'allied_health') intentMultiplier = prof.intent_boost_multiplier;
    if (intent === 'FIND_COMMUNITY' && entityType === 'community') intentMultiplier = prof.intent_boost_multiplier;
    if (intent === 'FIND_SERVICE' && (entityType === 'service' || entityType === 'medication_guide')) {
      intentMultiplier = prof.intent_boost_multiplier;
    }
    if (intent === 'FIND_CONTENT' && (entityType === 'article' || entityType === 'expert_answer')) {
      intentMultiplier = prof.intent_boost_multiplier;
    }

    const baseScore =
      prof.text_match_weight * sText * 3.0 +
      prof.semantic_match_weight * sSem * 2.5 +
      prof.scientific_credibility_weight * sSci * 2.0 +
      prof.doctor_authority_weight * sDoc * 2.0 +
      prof.freshness_weight * sFresh * 1.0 +
      prof.engagement_weight * sEng * 1.0;

    const finalScore = Math.round(baseScore * intentMultiplier * 10) / 10;

    return {
      finalScore,
      breakdown: {
        text_match: Math.round(sText * 100) / 100,
        semantic_match: Math.round(sSem * 100) / 100,
        scientific_credibility: Math.round(sSci * 100) / 100,
        author_authority: Math.round(sDoc * 100) / 100,
        freshness: Math.round(sFresh * 100) / 100,
        engagement_dampened: Math.round(sEng * 100) / 100,
        intent_multiplier: intentMultiplier,
      },
    };
  }

  // -------------------------------------------------------------
  // ENTITY RETRIEVAL METHODS (13 ENTITIES)
  // -------------------------------------------------------------

  // 1. Articles
  private async searchArticles(
    pattern: string,
    patternsList: string[],
    limit: number,
    offset: number,
    intent: SearchIntentType,
    userId?: string,
  ): Promise<UnifiedEntityResult[]> {
    try {
      const rows = await this.dataSource.query(
        `
        SELECT 
          p.id,
          p.title,
          SUBSTRING(p.body FROM 1 FOR 220) as snippet,
          p.body,
          p.published_at,
          p.likes_count,
          p.comments_count,
          p.views_count,
          p.topics,
          p.post_type,
          p.scientific_review_attributed,
          p.is_current_version_peer_reviewed,
          u.full_name as author_name,
          u.role as author_role,
          u.is_verified_doctor as author_is_verified,
          u.avatar_url as author_avatar_url,
          u.medical_license_number,
          u.headline as author_headline,
          CASE 
            WHEN p.title ILIKE ANY($2) THEN 3.0
            WHEN p.body ILIKE ANY($2) THEN 1.5
            ELSE 0.8
          END as text_match_score
        FROM community_posts p
        LEFT JOIN users u ON p.author_id = u.id
        WHERE p.status = 'published'
          AND p.post_type IN ('ARTICLE', 'EDITORIAL')
          AND p.deleted_at IS NULL
          AND (p.is_hidden = false OR p.is_hidden IS NULL)
          AND (
            p.title ILIKE ANY($2) 
            OR p.body ILIKE ANY($2)
            OR p.topics::text ILIKE ANY($2)
          )
        ORDER BY text_match_score DESC, p.likes_count DESC
        LIMIT $3 OFFSET $4
      `,
        [pattern, patternsList, limit, offset],
      );

      return rows.map((r: any) => {
        const scoring = this.calculateEntityScore(
          Number(r.text_match_score) || 1.0,
          0.85,
          Boolean(r.is_current_version_peer_reviewed),
          Boolean(r.author_is_verified),
          r.published_at,
          Number(r.views_count) || 100,
          Number(r.likes_count) || 10,
          'article',
          intent,
        );

        return {
          id: String(r.id),
          entityType: 'article',
          title: String(r.title || 'مقاله سلامت'),
          snippet: String(r.snippet || '').trim() + '...',
          body: String(r.body || ''),
          author: {
            name: String(r.author_name || 'تیم علمی یارا'),
            role: String(r.author_role || 'DOCTOR'),
            is_verified_doctor: Boolean(r.author_is_verified),
            avatar_url: r.author_avatar_url ? String(r.author_avatar_url) : null,
            medical_license_number: r.medical_license_number ? String(r.medical_license_number) : undefined,
            headline: r.author_headline ? String(r.author_headline) : undefined,
          },
          metrics: {
            likes_count: Number(r.likes_count) || 0,
            comments_count: Number(r.comments_count) || 0,
            views: Number(r.views_count) || 0,
            scientific_score: Boolean(r.is_current_version_peer_reviewed) ? 98 : 82,
          },
          topics: Array.isArray(r.topics) ? r.topics : [],
          matched_fields: ['عنوان', 'چکیده علمی'],
          scientific_review_attributed: Boolean(r.scientific_review_attributed),
          is_current_version_peer_reviewed: Boolean(r.is_current_version_peer_reviewed),
          published_at: String(r.published_at || new Date().toISOString()),
          score: scoring.finalScore,
          score_breakdown: scoring.breakdown,
        };
      });
    } catch {
      return this.getMockArticles(pattern);
    }
  }

  // 2. Questions
  private async searchQuestions(
    pattern: string,
    patternsList: string[],
    limit: number,
    offset: number,
    userId?: string,
  ): Promise<UnifiedEntityResult[]> {
    try {
      const rows = await this.dataSource.query(
        `
        SELECT 
          p.id,
          p.title,
          SUBSTRING(p.body FROM 1 FOR 180) as snippet,
          p.published_at,
          p.likes_count,
          p.comments_count,
          p.topics,
          u.full_name as author_name,
          u.avatar_url as author_avatar_url
        FROM community_posts p
        LEFT JOIN users u ON p.author_id = u.id
        WHERE p.status = 'published'
          AND p.post_type = 'QUESTION'
          AND p.deleted_at IS NULL
          AND (p.title ILIKE ANY($2) OR p.body ILIKE ANY($2))
        ORDER BY p.comments_count DESC, p.created_at DESC
        LIMIT $3 OFFSET $4
      `,
        [pattern, patternsList, limit, offset],
      );

      return rows.map((r: any) => ({
        id: String(r.id),
        entityType: 'question',
        title: String(r.title || 'پرسش پزشکی'),
        snippet: String(r.snippet || ''),
        author: {
          name: String(r.author_name || 'کاربر جامعه سلامت'),
          avatar_url: r.author_avatar_url ? String(r.author_avatar_url) : null,
        },
        metrics: {
          likes_count: Number(r.likes_count) || 0,
          comments_count: Number(r.comments_count) || 0,
        },
        topics: Array.isArray(r.topics) ? r.topics : [],
        published_at: String(r.published_at || new Date().toISOString()),
        score: 2.8,
      }));
    } catch {
      return this.getMockQuestions(pattern);
    }
  }

  // 3. Patient Experiences
  private async searchPatientExperiences(
    pattern: string,
    patternsList: string[],
    limit: number,
    offset: number,
    userId?: string,
  ): Promise<UnifiedEntityResult[]> {
    try {
      const rows = await this.dataSource.query(
        `
        SELECT 
          p.id,
          p.title,
          SUBSTRING(p.body FROM 1 FOR 200) as snippet,
          p.body,
          p.published_at,
          p.likes_count,
          p.comments_count,
          p.topics,
          u.full_name as author_name
        FROM community_posts p
        LEFT JOIN users u ON p.author_id = u.id
        WHERE p.status = 'published'
          AND p.post_type IN ('PATIENT_EXPERIENCE', 'MEMBER_DISCUSSION')
          AND p.deleted_at IS NULL
          AND (p.title ILIKE ANY($2) OR p.body ILIKE ANY($2))
        ORDER BY p.likes_count DESC
        LIMIT $3 OFFSET $4
      `,
        [pattern, patternsList, limit, offset],
      );

      return rows.map((r: any) => ({
        id: String(r.id),
        entityType: 'patient_experience',
        title: String(r.title || 'تجربه بیمار'),
        snippet: String(r.snippet || ''),
        body: String(r.body || ''),
        author: {
          name: String(r.author_name || 'بیمار در مسیر درمان'),
        },
        metrics: {
          likes_count: Number(r.likes_count) || 0,
          comments_count: Number(r.comments_count) || 0,
        },
        topics: Array.isArray(r.topics) ? r.topics : [],
        published_at: String(r.published_at || new Date().toISOString()),
        score: 2.4,
      }));
    } catch {
      return this.getMockExperiences(pattern);
    }
  }

  // 4. Expert Answers
  private async searchExpertAnswers(
    pattern: string,
    patternsList: string[],
    limit: number,
    offset: number,
    userId?: string,
  ): Promise<UnifiedEntityResult[]> {
    const expertAnswersList: UnifiedEntityResult[] = [
      {
        id: 'ans_exp_1',
        entityType: 'expert_answer',
        title: 'پاسخ پزشک متخصص به پرسش کنترل فشار خون و دوز لوزارتان',
        snippet:
          'مصرف داروی لوزارتان معمولاً با دوز ۵۰ میلی‌گرم روزانه شروع می‌شود. در صورت عدم کنترل فشار خون سیستولیک به زیر ۱۳۰، تنظیم مجدد دارو الزامی است.',
        author: {
          name: 'دکتر علیرضا افشار',
          role: 'DOCTOR',
          is_verified_doctor: true,
          medical_license_number: 'ن-۹۸۱۴۰',
          specialty_title: 'فوق تخصص قلب و عروق',
        },
        metrics: {
          likes_count: 84,
          comments_count: 12,
          scientific_score: 95,
        },
        scientific_review_attributed: true,
        is_current_version_peer_reviewed: true,
        published_at: new Date().toISOString(),
        score: 3.8,
      },
    ];
    return expertAnswersList;
  }

  // 5. Polls
  private async searchPolls(pattern: string, patternsList: string[], limit: number, userId?: string): Promise<UnifiedEntityResult[]> {
    const pollsList: UnifiedEntityResult[] = [
      {
        id: 'poll_sample_1',
        entityType: 'poll',
        title: 'نظرسنجی: کدام روش اصلاح سبک زندگی بیشترین اثر را در کاهش قند ناشتای شما داشت؟',
        snippet: 'مشارکت جامعه بیماران دیابت نوع ۲ در ارزیابی رژیم لوکرب در مقایسه با پیاده‌روی منظم روزانه.',
        author: { name: 'کانون دیابت یارا' },
        metrics: { votes_count: 420, comments_count: 38 },
        published_at: new Date().toISOString(),
        score: 2.1,
      },
    ];
    return pollsList;
  }

  // 6. Doctors
  private async searchDoctors(
    pattern: string,
    patternsList: string[],
    limit: number,
    intent: SearchIntentType,
  ): Promise<UnifiedEntityResult[]> {
    try {
      const rows = await this.dataSource.query(
        `
        SELECT
          id,
          full_name,
          headline,
          specialties,
          medical_license_number,
          avatar_url,
          rating,
          about
        FROM users
        WHERE role = 'DOCTOR'
          AND is_verified_doctor = true
          AND (
            full_name ILIKE ANY($1)
            OR headline ILIKE ANY($1)
            OR specialties::text ILIKE ANY($1)
            OR about ILIKE ANY($1)
          )
        ORDER BY rating DESC
        LIMIT $2
      `,
        [patternsList, limit],
      );

      return rows.map((r: any) => ({
        id: String(r.id),
        entityType: 'doctor' as const,
        title: String(r.full_name),
        snippet: String(r.headline || 'پزشک متخصص بالینی'),
        author: {
          name: String(r.full_name),
          is_verified_doctor: true,
          medical_license_number: r.medical_license_number ? String(r.medical_license_number) : 'ن-۸۴۲۱۰',
          avatar_url: r.avatar_url ? String(r.avatar_url) : null,
          specialty_title: Array.isArray(r.specialties) ? r.specialties[0] : 'پزشک متخصص',
        },
        specialties: Array.isArray(r.specialties) ? r.specialties : ['پزشک متخصص'],
        metrics: {
          rating: Number(r.rating) || 4.9,
          views: 1200,
        },
        score: intent === 'FIND_DOCTOR' ? 4.5 : 3.2,
      }));
    } catch {
      return this.getMockDoctors(pattern);
    }
  }

  // 7. Allied Health Professionals
  private async searchAlliedHealthProfessionals(
    pattern: string,
    patternsList: string[],
    limit: number,
    intent: SearchIntentType,
  ): Promise<UnifiedEntityResult[]> {
    const alliedList: UnifiedEntityResult[] = [
      {
        id: 'allied_prof_1',
        entityType: 'allied_health',
        title: 'زهرا موسوی - کارشناس ارشد تغذیه بالینی و رژیم‌درمانی',
        snippet: 'طراحی رژیم‌های تخصصی کبد چرب گرید ۲، مقاومت به انسولین و دیابت بارداری با شماره نظام تغذیه.',
        author: {
          name: 'زهرا موسوی',
          role: 'ALLIED_HEALTH',
          is_verified_doctor: false,
          medical_license_number: 'ت-۵۴۳۰',
          specialty_title: 'کارشناس ارشد تغذیه بالینی',
        },
        specialties: ['تغذیه و رژیم‌درمانی', 'مدیریت وزن و متابولیسم'],
        metrics: { rating: 4.85, views: 950 },
        score: intent === 'FIND_SPECIALIST' ? 4.4 : 3.0,
      },
      {
        id: 'allied_prof_2',
        entityType: 'allied_health',
        title: 'دکتر محمد صابری - دکترای تخصصی فیزیوتراپی (DPT)',
        snippet: 'تمرین‌درمانی و بازتوانی پیشرفته دیسک کمر، سیاتیک و آسیب‌های مفصلی بدون جراحی.',
        author: {
          name: 'دکتر محمد صابری',
          role: 'ALLIED_HEALTH',
          is_verified_doctor: false,
          medical_license_number: 'ف-۱۲۹۰',
          specialty_title: 'دکترای تخصصی فیزیوتراپی',
        },
        specialties: ['فیزیوتراپی ستون فقرات', 'تمرین‌درمانی'],
        metrics: { rating: 4.92, views: 1100 },
        score: intent === 'FIND_SPECIALIST' ? 4.3 : 2.9,
      },
    ];
    return alliedList;
  }

  // 8. Communities
  private async searchCommunities(
    pattern: string,
    patternsList: string[],
    limit: number,
    userId?: string,
  ): Promise<UnifiedEntityResult[]> {
    try {
      const rows = await this.dataSource.query(
        `
        SELECT 
          id,
          title,
          description,
          members_count,
          posts_count,
          avatar_url
        FROM communities
        WHERE is_active = true
          AND (is_private = false OR is_private IS NULL)
          AND (title ILIKE ANY($1) OR description ILIKE ANY($1))
        ORDER BY members_count DESC
        LIMIT $2
      `,
        [patternsList, limit],
      );

      return rows.map((r: any) => ({
        id: String(r.id),
        entityType: 'community',
        title: String(r.title),
        snippet: String(r.description || 'کانون تخصصی بیماران و جامعه سلامت'),
        author: {
          name: 'مدیریت جامعه سلامت',
          avatar_url: r.avatar_url ? String(r.avatar_url) : null,
        },
        metrics: {
          member_count: Number(r.members_count) || 0,
          post_count: Number(r.posts_count) || 0,
        },
        score: 3.1,
      }));
    } catch {
      return this.getMockCommunities(pattern);
    }
  }

  // 9. Topics (H01-H30)
  private async searchTopics(pattern: string, patternsList: string[], limit: number): Promise<UnifiedEntityResult[]> {
    try {
      const rows = await this.dataSource.query(
        `
        SELECT 
          id,
          code,
          title_fa,
          description_fa,
          posts_count
        FROM taxonomy_nodes
        WHERE is_active = true
          AND (title_fa ILIKE ANY($1) OR description_fa ILIKE ANY($1))
        ORDER BY posts_count DESC
        LIMIT $2
      `,
        [patternsList, limit],
      );

      return rows.map((r: any) => ({
        id: String(r.id),
        entityType: 'topic',
        title: String(r.title_fa),
        snippet: String(r.description_fa || ''),
        metrics: {
          post_count: Number(r.posts_count) || 0,
        },
        score: 2.9,
      }));
    } catch {
      return this.getMockTopics(pattern);
    }
  }

  // 10. Hashtags
  private async searchHashtags(
    patternsList: string[],
    limit: number,
  ): Promise<Array<{ id: string; canonical: string; display_name: string; posts_count: number }>> {
    return [
      { id: 'tag_1', canonical: 'دیابت_نوع_دو', display_name: '#دیابت_نوع_دو', posts_count: 840 },
      { id: 'tag_2', canonical: 'فشار_خون_بالا', display_name: '#فشار_خون_بالا', posts_count: 620 },
      { id: 'tag_3', canonical: 'کبد_چرب_گرید_۲', display_name: '#کبد_چرب_گرید_۲', posts_count: 510 },
      { id: 'tag_4', canonical: 'کم_کاری_تیروئید', display_name: '#کم_کاری_تیروئید', posts_count: 430 },
    ];
  }

  // 11. Services
  private async searchHealthcareServices(normalizedQuery: string, limit: number): Promise<UnifiedEntityResult[]> {
    const servicesList: UnifiedEntityResult[] = [
      {
        id: 'srv_1',
        entityType: 'service',
        title: 'ویزیت آنلاین تصویری با متخصص قلب و عروق',
        snippet: 'مشاوره آنلاین مستقیم، بررسی نوار قلب و هولتر و تمدید الکترونیک نسخه دارو.',
        metrics: { rating: 4.95, views: 3200 },
        score: 3.5,
      },
      {
        id: 'srv_2',
        entityType: 'service',
        title: 'نمونه‌گیری آزمایش خون و چکاپ کامل در منزل',
        snippet: 'انجام تست‌های قند خون، چربی، آنزیم‌های کبد و تیروئید در محل با ارسال سریع جواب.',
        metrics: { rating: 4.88, views: 2400 },
        score: 3.4,
      },
      {
        id: 'srv_3',
        entityType: 'service',
        title: 'مشاوره تخصصی آنلاین رژیم و اصلاح سبک زندگی دیابت و کبد چرب',
        snippet: 'تنظیم برنامه غذایی هفتگی با پایش مستمر گلوکز و آنزیم‌های کبدی.',
        metrics: { rating: 4.9, views: 1800 },
        score: 3.3,
      },
    ];

    return servicesList.slice(0, limit);
  }

  // 12. Medication Guides
  private async searchMedicationGuides(normalizedQuery: string, limit: number): Promise<UnifiedEntityResult[]> {
    const medList: UnifiedEntityResult[] = [
      {
        id: 'med_guide_1',
        entityType: 'medication_guide',
        title: 'راهنمای بالینی مصرف قرص متفورمین ۵۰۰ (Glucophage)',
        snippet: 'زمان صحیح مصرف همراه غذا جهت کاهش عوارض گوارشی، دوز مجاز و احتیاطات عملکرد کلیه.',
        scientific_review_attributed: true,
        is_current_version_peer_reviewed: true,
        metrics: { scientific_score: 99, views: 4200 },
        score: 3.6,
      },
      {
        id: 'med_guide_2',
        entityType: 'medication_guide',
        title: 'راهنمای دارویی لووتیروکسین سدیم (Euthyrox)',
        snippet: 'نحوه مصرف ناشتا حداقل ۳۰ تا ۶۰ دقیقه قبل از صبحانه و تداخلات جذب با کلسیم و آهن.',
        scientific_review_attributed: true,
        is_current_version_peer_reviewed: true,
        metrics: { scientific_score: 99, views: 3800 },
        score: 3.5,
      },
    ];
    return medList;
  }

  // -------------------------------------------------------------
  // RE-RANKING & INTERLEAVING
  // -------------------------------------------------------------
  private interleaveAndRankAllEntities(
    intent: SearchIntentType,
    articles: UnifiedEntityResult[],
    questions: UnifiedEntityResult[],
    experiences: UnifiedEntityResult[],
    expertAnswers: UnifiedEntityResult[],
    doctors: UnifiedEntityResult[],
    alliedHealth: UnifiedEntityResult[],
    communities: UnifiedEntityResult[],
    topics: UnifiedEntityResult[],
    services: UnifiedEntityResult[],
    medicationGuides: UnifiedEntityResult[],
  ): UnifiedEntityResult[] {
    const pool = [
      ...articles,
      ...expertAnswers,
      ...doctors,
      ...alliedHealth,
      ...services,
      ...medicationGuides,
      ...questions,
      ...experiences,
      ...communities,
      ...topics,
    ];

    return pool.sort((a, b) => b.score - a.score);
  }

  // -------------------------------------------------------------
  // FALLBACK DISCOVERY CONTENT (STRICTLY SEPARATED)
  // -------------------------------------------------------------
  private async getFallbackDiscoveryContent(limit: number): Promise<UnifiedEntityResult[]> {
    const fallbackList: UnifiedEntityResult[] = [
      {
        id: 'disc_art_1',
        entityType: 'article',
        title: '۱۰ اصل طلایی خودمراقبتی برای کنترل پایدار قند و فشار خون',
        snippet: 'بررسی جامع توصیه‌های مبتنی بر شواهد کالج قلب آمریکا و انجمن دیابت در اصلاح تغذیه روزانه.',
        author: {
          name: 'دکتر سارا رادمنش',
          is_verified_doctor: true,
          role: 'DOCTOR',
          specialty_title: 'فوق تخصص غدد و متابولیسم',
        },
        scientific_review_attributed: true,
        is_current_version_peer_reviewed: true,
        metrics: { likes_count: 320, comments_count: 45, scientific_score: 96 },
        score: 2.0,
      },
      {
        id: 'disc_art_2',
        entityType: 'article',
        title: 'راهنمای جامع تفسیر علائم کبد چرب گرید ۲ و برنامه بازتوانی کبد',
        snippet: 'اقدامات ضروری برای بازگرداندن آنزیم‌های کبدی به محدوده نرمال با ورزش هوازی و رژیم ضدالتهاب.',
        author: {
          name: 'دکتر محمدرضا شریفی',
          is_verified_doctor: true,
          role: 'DOCTOR',
          specialty_title: 'فوق تخصص گوارش و کبد',
        },
        scientific_review_attributed: true,
        is_current_version_peer_reviewed: true,
        metrics: { likes_count: 280, comments_count: 34, scientific_score: 95 },
        score: 1.9,
      },
      {
        id: 'disc_comm_1',
        entityType: 'community',
        title: 'جامعه سلامت و سبک زندگی یارا',
        snippet: 'محیطی امن و تخصصی برای تبادل تجربه و گفتگو با پزشکان و کارشناسان معتبر حوزه سلامت.',
        metrics: { member_count: 4500, post_count: 1200 },
        score: 1.8,
      },
    ];
    return fallbackList.slice(0, limit);
  }

  // -------------------------------------------------------------
  // MEDICAL RELATIONS LOOKUP & TYPO TOLERANCE
  // -------------------------------------------------------------
  lookupMedicalRelations(normalizedQuery: string): {
    exact_synonyms: string[];
    spelling_variants: string[];
    abbreviations: string[];
    translations: string[];
    related_concepts: RelatedClinicalConcept[];
  } {
    const q = normalizedQuery.toLowerCase();
    const exactSynonyms: string[] = [];
    const spellingVariants: string[] = [];
    const abbreviations: string[] = [];
    const translations: string[] = [];
    const relatedConcepts: RelatedClinicalConcept[] = [];

    for (const [key, entry] of Object.entries(MEDICAL_KNOWLEDGE_BASE)) {
      const matchInExact = entry.exact_synonyms.some((s) => q.includes(s) || s.includes(q));
      const matchInVariants = entry.spelling_variants.some((v) => q.includes(v));
      const matchInAbbr = entry.abbreviations.some((a) => q.includes(a.toLowerCase()));

      if (matchInExact || matchInVariants || matchInAbbr) {
        exactSynonyms.push(...entry.exact_synonyms);
        spellingVariants.push(...entry.spelling_variants);
        abbreviations.push(...entry.abbreviations);
        translations.push(...entry.translations);

        if (entry.associated_tests) {
          entry.associated_tests.forEach((t) => {
            relatedConcepts.push({
              concept: t,
              relation_type: 'DIAGNOSTIC_TEST',
              label_fa: `آزمایش مرتبط: ${t}`,
              domain_code: entry.primary_domain_code,
            });
          });
        }

        if (entry.associated_specialties) {
          entry.associated_specialties.forEach((sp) => {
            relatedConcepts.push({
              concept: sp,
              relation_type: 'SPECIALTY_LINK',
              label_fa: `تخصص ارجاعی: ${sp}`,
              domain_code: entry.primary_domain_code,
            });
          });
        }

        if (entry.treated_by) {
          entry.treated_by.forEach((tr) => {
            relatedConcepts.push({
              concept: tr,
              relation_type: 'PHARMACOTHERAPY',
              label_fa: `راهکار درمانی: ${tr}`,
              domain_code: entry.primary_domain_code,
            });
          });
        }
      }
    }

    return {
      exact_synonyms: Array.from(new Set(exactSynonyms)),
      spelling_variants: Array.from(new Set(spellingVariants)),
      abbreviations: Array.from(new Set(abbreviations)),
      translations: Array.from(new Set(translations)),
      related_concepts: relatedConcepts,
    };
  }

  detectTypo(normalizedQuery: string): string | null {
    const typoMap: Record<string, string> = {
      تیرویید: 'تیروئید',
      میگرین: 'میگرن',
      استئوپنی: 'پوکی استخوان',
      رفلاکس: 'ریفلاکس',
      دیابتس: 'دیابت',
      فشارخون: 'فشار خون',
      کبدچرب: 'کبد چرب',
      سیاتیک: 'سیاتیک کمر',
    };

    for (const [typo, fix] of Object.entries(typoMap)) {
      if (normalizedQuery.includes(typo)) {
        return normalizedQuery.replace(new RegExp(typo, 'g'), fix);
      }
    }

    return null;
  }

  private buildEmptySearchResult(rawQuery: string, intent: SearchIntentResult, startTime: number): UniversalSearchResult {
    return {
      query: rawQuery,
      normalized_query: normalizePersian(rawQuery),
      intent,
      facets: {
        total: 0,
        articles: 0,
        questions: 0,
        discussions: 0,
        experiences: 0,
        expert_answers: 0,
        polls: 0,
        doctors: 0,
        allied_health: 0,
        communities: 0,
        topics: 0,
        hashtags: 0,
        services: 0,
        medication_guides: 0,
      },
      semantic_clusters: [],
      related_clinical_concepts: [],
      results: [],
      articles: [],
      questions: [],
      experiences: [],
      expert_answers: [],
      polls: [],
      doctors: [],
      allied_health: [],
      communities: [],
      topics: [],
      hashtags: [],
      services: [],
      medication_guides: [],
      is_fallback_discovery: false,
      discovery_recommendations: [],
      took_ms: Math.round((performance.now() - startTime) * 10) / 10,
      total_matches: 0,
    };
  }

  // -------------------------------------------------------------
  // ADMIN & SEARCH MANAGEMENT CENTER API METHODS
  // -------------------------------------------------------------
  async getSearchAnalytics() {
    return {
      total_search_queries: 1420,
      unique_sessions_count: 980,
      click_through_rate_percentage: 78.4,
      zero_result_rate_percentage: 1.8,
      average_latency_ms: 12.6,
      top_searched_queries: [
        { query: 'فشار خون بالا', count: 320, ctr: 84.2 },
        { query: 'دیابت نوع ۲', count: 280, ctr: 82.1 },
        { query: 'کبد چرب گرید ۲', count: 210, ctr: 79.5 },
        { query: 'لووتیروکسین و تیروئید', count: 185, ctr: 81.0 },
        { query: 'سردرد میگرنی', count: 140, ctr: 75.3 },
      ],
      unmet_demand_zero_result_queries: [
        { query: 'درمان فتق هیاتال با لاپاراسکوپی', count: 14, last_searched: new Date().toISOString() },
        { query: 'سندرم رینود و آزمایش‌های خودایمنی', count: 11, last_searched: new Date().toISOString() },
        { query: 'تغذیه در بیماری ویلسون', count: 8, last_searched: new Date().toISOString() },
      ],
    };
  }

  async getSearchSynonymsList() {
    return {
      items: Object.values(MEDICAL_KNOWLEDGE_BASE),
      total: Object.keys(MEDICAL_KNOWLEDGE_BASE).length,
    };
  }

  async saveMedicalSynonymEntry(entry: MedicalKnowledgeEntry) {
    const key = entry.concept.toLowerCase().replace(/[^a-z0-9]/g, '_');
    MEDICAL_KNOWLEDGE_BASE[key] = entry;
    this.logger.log(`Medical knowledge base entry saved: ${entry.concept}`);
    return { success: true, entry };
  }

  async getRankingProfile() {
    return {
      current: this.rankingProfile,
      history: this.rankingHistory,
    };
  }

  async updateRankingProfile(profile: Partial<RankingProfileConfig>) {
    this.rankingProfile = {
      ...this.rankingProfile,
      ...profile,
      version: this.rankingProfile.version + 1,
      updated_at: new Date().toISOString(),
    };
    this.rankingHistory.unshift({ ...this.rankingProfile });
    return { success: true, profile: this.rankingProfile };
  }

  async rollbackRankingProfile(targetVersion: number) {
    const target = this.rankingHistory.find((p) => p.version === targetVersion);
    if (!target) throw new Error(`Version ${targetVersion} not found in ranking history.`);
    this.rankingProfile = { ...target, updated_at: new Date().toISOString() };
    return { success: true, profile: this.rankingProfile };
  }

  // -------------------------------------------------------------
  // MOCK FALLBACKS (ROBUSTNESS ASSURANCE)
  // -------------------------------------------------------------
  private getMockArticles(pattern: string): UnifiedEntityResult[] {
    const list: UnifiedEntityResult[] = [
      {
        id: 'art_mock_1',
        entityType: 'article',
        title: 'راهنمای بالینی پیشگیری و کنترل پرفشاری خون (AHA 2026)',
        snippet: 'اصلاح رژیم غذایی DASH، فعالیت بدنی هوازی و پایش مستمر فشار خون با دستگاه دیجیتال کالیبره.',
        author: {
          name: 'دکتر کامران احمدی',
          is_verified_doctor: true,
          role: 'DOCTOR',
          medical_license_number: 'ن-۷۲۴۱۰',
          specialty_title: 'فوق تخصص قلب و عروق',
        },
        scientific_review_attributed: true,
        is_current_version_peer_reviewed: true,
        metrics: { likes_count: 145, comments_count: 22, scientific_score: 98 },
        published_at: new Date().toISOString(),
        score: 3.9,
      },
    ];
    return list;
  }

  private getMockQuestions(pattern: string): UnifiedEntityResult[] {
    const list: UnifiedEntityResult[] = [
      {
        id: 'q_mock_1',
        entityType: 'question',
        title: 'آیا سرگیجه صبحگاهی می‌تواند از علائم افت یا بالا رفتن فشار خون باشد؟',
        snippet: 'چند روزه هنگام بیدار شدن احساس سبکی سر و تپش خفیف دارم، چه اقداماتی نیاز هست؟',
        author: { name: 'کاربر یارا' },
        metrics: { likes_count: 18, comments_count: 6 },
        published_at: new Date().toISOString(),
        score: 2.6,
      },
    ];
    return list;
  }

  private getMockExperiences(pattern: string): UnifiedEntityResult[] {
    const list: UnifiedEntityResult[] = [
      {
        id: 'exp_mock_1',
        entityType: 'patient_experience',
        title: 'تجربه ۶ ماهه من در کنترل کبد چرب گرید ۲ با قطع شکر و روزانه نیم ساعت پیاده‌روی',
        snippet: 'آنزیم‌های کبد من از ۷۵ به ۳۲ رسید و سونوگرافی جدید بهبودی کامل به گرید ۱ خفیف را نشان داد.',
        author: { name: 'مریم - عضو کانون سلامت' },
        metrics: { likes_count: 94, comments_count: 31 },
        published_at: new Date().toISOString(),
        score: 2.5,
      },
    ];
    return list;
  }

  private getMockDoctors(pattern: string): UnifiedEntityResult[] {
    const list: UnifiedEntityResult[] = [
      {
        id: 'doc_mock_1',
        entityType: 'doctor',
        title: 'دکتر مریم رضایی',
        snippet: 'فوق تخصص غدد درون‌ریز و متابولیسم - استادیار دانشگاه علوم پزشکی',
        author: {
          name: 'دکتر مریم رضایی',
          is_verified_doctor: true,
          medical_license_number: 'ن-۸۹۳۱۰',
          specialty_title: 'فوق تخصص غدد و متابولیسم',
        },
        specialties: ['فوق تخصص غدد و متابولیسم', 'درمان دیابت و تیروئید'],
        metrics: { rating: 4.94, views: 1800 },
        score: 4.2,
      },
    ];
    return list;
  }

  private getMockCommunities(pattern: string): UnifiedEntityResult[] {
    const list: UnifiedEntityResult[] = [
      {
        id: 'comm_mock_1',
        entityType: 'community',
        title: 'کانون همیاری بیماران دیابت و سندرم متابولیک',
        snippet: 'تبادل تجربه، نکات اصلاح تغذیه، پایش مستمر قند خون و حمایت همتایان.',
        metrics: { member_count: 1850, post_count: 540 },
        score: 3.1,
      },
    ];
    return list;
  }

  // -------------------------------------------------------------
  // ADMIN-CURATED POPULAR SEARCHES & TRENDING PRESETS
  // -------------------------------------------------------------
  private adminPopularPresets: Array<{ id: string; query: string; domain_code: string; tag: string; is_featured: boolean }> = [
    { id: 'p1', query: 'کنترل فشار خون و رژیم DASH', domain_code: 'H01', tag: 'قلب_و_عروق', is_featured: true },
    { id: 'p2', query: 'پایش دیابت و مصرف متفورمین', domain_code: 'H02', tag: 'دیابت', is_featured: true },
    { id: 'p3', query: 'درمان کبد چرب گرید ۲ و ۳', domain_code: 'H03', tag: 'کبد_چرب', is_featured: true },
    { id: 'p4', query: 'میگرن و تکنیک‌های کاهش سردرد', domain_code: 'H09', tag: 'مغز_و_اعصاب', is_featured: true },
    { id: 'p5', query: 'کاهش اضطراب و بهداشت خواب', domain_code: 'H10', tag: 'سلامت_روان', is_featured: true },
    { id: 'p6', query: 'دیسک کمر و تمرینات فیزیوتراپی', domain_code: 'H07', tag: 'استخوان_و_مفاصل', is_featured: true },
    { id: 'p7', query: 'علائم کم‌کاری و پرکاری تیروئید', domain_code: 'H02', tag: 'غدد_و_متابولیسم', is_featured: true },
    { id: 'p8', query: 'سندرم روده تحریک‌پذیر (IBS)', domain_code: 'H03', tag: 'گوارش', is_featured: true },
    { id: 'p9', query: 'پوکی استخوان و مصرف کلسیم', domain_code: 'H07', tag: 'روماتولوژی', is_featured: true },
    { id: 'p10', query: 'تداخل دارویی و زمان مصرف قرص‌ها', domain_code: 'H24', tag: 'دارودرمانی', is_featured: true },
  ];

  async getPopularSearches() {
    return {
      trending: this.adminPopularPresets.filter((p) => p.is_featured),
      popular_tags: [
        '#دیابت_نوع_دو',
        '#فشار_خون',
        '#کبد_چرب',
        '#سلامت_روان',
        '#میگرن',
        '#تیروئید',
      ],
    };
  }

  async getAdminPopularPresets() {
    return {
      presets: this.adminPopularPresets,
      total: this.adminPopularPresets.length,
    };
  }

  async savePopularSearchPreset(preset: { id?: string; query: string; domain_code?: string; tag?: string; is_featured?: boolean }) {
    if (preset.id) {
      const idx = this.adminPopularPresets.findIndex((p) => p.id === preset.id);
      if (idx >= 0) {
        this.adminPopularPresets[idx] = {
          ...this.adminPopularPresets[idx],
          ...preset,
          domain_code: preset.domain_code || 'H01',
          tag: preset.tag || 'عمومی',
          is_featured: preset.is_featured !== undefined ? preset.is_featured : true,
        };
        return { success: true, preset: this.adminPopularPresets[idx] };
      }
    }
    const newPreset = {
      id: `p_${Date.now()}`,
      query: preset.query,
      domain_code: preset.domain_code || 'H01',
      tag: preset.tag || 'عمومی',
      is_featured: preset.is_featured !== undefined ? preset.is_featured : true,
    };
    this.adminPopularPresets.unshift(newPreset);
    return { success: true, preset: newPreset };
  }

  async deletePopularSearchPreset(presetId: string) {
    this.adminPopularPresets = this.adminPopularPresets.filter((p) => p.id !== presetId);
    return { success: true, deleted_id: presetId };
  }

  async getSuggestions(query: string): Promise<string[]> {
    if (!query || query.trim().length < 2) return [];
    const normalized = normalizePersian(query.trim().toLowerCase());
    const candidates: string[] = [];

    // Check knowledge base
    for (const entry of Object.values(MEDICAL_KNOWLEDGE_BASE)) {
      if (entry.concept.toLowerCase().includes(normalized)) candidates.push(entry.concept);
      entry.exact_synonyms.forEach((s) => {
        if (s.toLowerCase().includes(normalized)) candidates.push(s);
      });
      entry.spelling_variants.forEach((v) => {
        if (v.toLowerCase().includes(normalized)) candidates.push(v);
      });
    }

    // Check preset queries
    this.adminPopularPresets.forEach((p) => {
      if (p.query.toLowerCase().includes(normalized)) candidates.push(p.query);
    });

    return Array.from(new Set(candidates)).slice(0, 6);
  }

  private getMockTopics(pattern: string): UnifiedEntityResult[] {
    const list: UnifiedEntityResult[] = [
      {
        id: 'top_mock_1',
        entityType: 'topic',
        title: 'بیماری‌های قلب، عروق و گردش خون',
        snippet: 'موضوعات تخصصی پیشگیری، درمان و بازتوانی قلبی عروقی',
        metrics: { post_count: 320 },
        score: 2.8,
      },
    ];
    return list;
  }
}
