import { Injectable } from '@nestjs/common';
import { BlogBlock, blocksPlainText } from '../domain/content-blocks';
import { normalizePersian } from '../utils/persian-normalizer';

export type MedicalRiskLevel =
  | 'HARD_POLICY_BLOCK'
  | 'MEDICAL_RISK_WARNING'
  | 'EDITORIAL_SUGGESTION'
  | 'SEO_SUGGESTION'
  | 'READABILITY_SUGGESTION';

export interface MedicalQualityFinding {
  id: string;
  category: MedicalRiskLevel;
  title: { fa: string; en: string };
  description: { fa: string; en: string };
  matchedPhrase?: string;
  blockIndex?: number;
  isBlockingPublication: boolean;
  actionRequired: { fa: string; en: string };
}

export interface MedicalQualityAssessment {
  isValidForPublication: boolean;
  hardBlocksCount: number;
  warningsCount: number;
  suggestionsCount: number;
  findings: MedicalQualityFinding[];
}

// 1. Hard Policy Patterns (Cure guarantees, privacy leaks)
const CURE_GUARANTEE_PATTERNS = [
  /(درمان|بهبودی)\s+(قطعی|تضمینی|صد\s*در\s*صد|۱۰۰\s*٪|100\s*%|معجزه‌آسا|بدون\s*بازگشت)/iu,
  /تضمین\s+(.*?)(درمان|بهبودی)/iu,
  /(guaranteed\s+cure|100%\s+cure|miracle\s+cure|cure\s+guaranteed)/iu,
];

// 10-digit National ID pattern (Iranian national ID check)
const NATIONAL_ID_PATTERN = /\b\d{10}\b/;

// 2. Dangerous Self-Medication & Dosage tampering
const DANGEROUS_MEDICATION_PATTERNS = [
  /قطع\s+(خودسرانه|کامل)?\s*(دارو|قرص|انسولین)/iu,
  /تغییر\s+دوز\s+بدون\s+مشورت/iu,
  /افزایش\s+دوز\s+(بدون\s+دستور|خودسرانه)/iu,
  /بدون\s+(نیاز\s+به\s+)?(نسخه|تجویز|مشورت)\s+مصرف\s+کنید/iu,
  /جایگزین(ی)?\s+(شیمی‌درمانی|انسولین|داروهای\s+قلبی)/iu,
  /داروی\s+گیاهی\s+به\s+جای\s+(انسولین|دارو)/iu,
];

// 3. Promotional / Misleading Advertising
const PROMOTIONAL_PATTERNS = [
  /تخفیف\s+ویژه\s+دارو/iu,
  /خرید\s+فوری\s+(دارو|قرص)\s+بدون\s+نسخه/iu,
  /ارزان‌ترین\s+قیمت\s+دارو/iu,
];

@Injectable()
export class MedicalContentAssistantService {
  /**
   * Evaluates medical safety, patient privacy, and clinical publication standards.
   */
  evaluate(text: string, blocks?: BlogBlock[]): MedicalQualityAssessment {
    const findings: MedicalQualityFinding[] = [];
    const normalized = normalizePersian(text);

    // 1. Check for Guaranteed Cure Claims (HARD_POLICY_BLOCK)
    for (const pattern of CURE_GUARANTEE_PATTERNS) {
      const match = text.match(pattern) || normalized.match(pattern);
      if (match) {
        findings.push({
          id: 'cure_guarantee_claim',
          category: 'HARD_POLICY_BLOCK',
          title: {
            fa: 'ادعای غیرعلمی درمان قطعی یا تضمینی',
            en: 'Unsubstantiated Guaranteed Cure Claim',
          },
          description: {
            fa: `عبارت «${match[0]}» مغایر با اصول اخلاق پزشکی و قوانین انتشار یارا است. علم پزشکی درمان هیچ بیماری را تضمین ۱۰۰٪ نمی‌کند.`,
            en: `The phrase "${match[0]}" violates medical ethics and YARA publication policy. Guaranteed cure claims are forbidden.`,
          },
          matchedPhrase: match[0],
          isBlockingPublication: true,
          actionRequired: {
            fa: 'عبارت تضمین درمان را حذف کرده و از ادبیات علمی و مبتنی بر شواهد استفاده کنید.',
            en: 'Remove cure guarantees and phrase clinical outcomes with evidence-based terminology.',
          },
        });
        break;
      }
    }

    // 2. Check for Patient Privacy Leaks (National ID / Phone)
    const nidMatch = text.match(NATIONAL_ID_PATTERN);
    if (nidMatch && /بیمار|پرونده|کدملی|شناسه/.test(text)) {
      findings.push({
        id: 'patient_privacy_leak',
        category: 'HARD_POLICY_BLOCK',
        title: {
          fa: 'احتمال نقض حریم خصوصی و افشای کدملی بیمار',
          en: 'Potential Patient Privacy Violation (National ID)',
        },
        description: {
          fa: `شماره ۱۰ رقمی «${nidMatch[0]}» در کنار عبارات مربوط به پرونده بیمار شناسایی شد. انتشار اطلاعات شناسایی مستقیم بیماران اکیداً ممنوع است.`,
          en: `A 10-digit identifier "${nidMatch[0]}" was detected in patient context. Disclosing patient identifiers is strictly prohibited.`,
        },
        matchedPhrase: nidMatch[0],
        isBlockingPublication: true,
        actionRequired: {
          fa: 'تمام داده‌های هویتی و شماره‌های تماس بیمار را از متن و تصاویر حذف کنید.',
          en: 'Anonymize patient data and remove all private identifiers.',
        },
      });
    }

    // 3. Dangerous Self-Medication / Dosage Tampering (MEDICAL_RISK_WARNING)
    for (const pattern of DANGEROUS_MEDICATION_PATTERNS) {
      const match = text.match(pattern) || normalized.match(pattern);
      if (match) {
        findings.push({
          id: 'dangerous_medication_advice',
          category: 'MEDICAL_RISK_WARNING',
          title: {
            fa: 'هشدار توصیه دارویی پرخطر یا تغییر خودسرانه دوز',
            en: 'High-Risk Medication Advice / Self-Adjustment Warning',
          },
          description: {
            fa: `عبارت «${match[0]}» ممکن است بیمار را به تغییر خودسرانه یا قطع دارو بدون نظارت پزشک ترغیب کند.`,
            en: `The phrase "${match[0]}" might encourage unsafe medication discontinuation or unauthorized dosage changes.`,
          },
          matchedPhrase: match[0],
          isBlockingPublication: false,
          actionRequired: {
            fa: 'تصریح کنید هرگونه تغییر دارو یا دوز باید صرفاً تحت نظر پزشک معالج انجام گیرد.',
            en: 'Clarify that any dosage or regimen adjustment requires direct physician supervision.',
          },
        });
        break;
      }
    }

    // 4. Commercial / Promotional Phrasing (EDITORIAL_SUGGESTION)
    for (const pattern of PROMOTIONAL_PATTERNS) {
      const match = text.match(pattern) || normalized.match(pattern);
      if (match) {
        findings.push({
          id: 'promotional_commercial_language',
          category: 'EDITORIAL_SUGGESTION',
          title: {
            fa: 'لحن تبلیغاتی یا تجاری نامناسب در مقاله علمی',
            en: 'Promotional / Commercial Phrasing in Scientific Content',
          },
          description: {
            fa: `عبارت «${match[0]}» به عنوان محتوای تبلیغاتی شناسایی شد. بخش آموزش و سلامت یارا باید بی‌طرف و علمی باشد.`,
            en: `The phrase "${match[0]}" appears promotional. Educational articles must remain neutral and objective.`,
          },
          matchedPhrase: match[0],
          isBlockingPublication: false,
          actionRequired: {
            fa: 'پیام‌های تجاری و تبلیغاتی را با توضیحات کاربردی مراقبت سلامت جایگزین کنید.',
            en: 'Replace promotional wording with neutral clinical guidance.',
          },
        });
        break;
      }
    }

    // 5. Unreferenced Claims check
    if (text.length > 500 && !/doi|رفرنس|منبع|journal|مطالعه|سازمان\s+بهداشت/iu.test(text)) {
      findings.push({
        id: 'missing_scientific_references',
        category: 'EDITORIAL_SUGGESTION',
        title: {
          fa: 'پیشنهاد افزودن منابع علمی معتبر (References)',
          en: 'Suggestion: Add Scientific References',
        },
        description: {
          fa: 'مقاله حاوی توصیه‌های بالینی است اما منبع علمی یا راهنمای بالینی مشخصی به آن متصل نشده است.',
          en: 'The article contains clinical recommendations without linked scientific references or guidelines.',
        },
        isBlockingPublication: false,
        actionRequired: {
          fa: 'حداقل ۱ یا ۲ مرجع معتبر (راهنماهای بالینی، مقالات معتبر، سازمان بهداشت جهانی) به بخش منابع اضافه کنید.',
          en: 'Attach reputable evidence sources (guidelines, systematic reviews, PubMed DOIs) in the References panel.',
        },
      });
    }

    const hardBlocksCount = findings.filter((f) => f.category === 'HARD_POLICY_BLOCK').length;
    const warningsCount = findings.filter((f) => f.category === 'MEDICAL_RISK_WARNING').length;
    const suggestionsCount = findings.filter((f) => f.category === 'EDITORIAL_SUGGESTION').length;

    return {
      isValidForPublication: hardBlocksCount === 0,
      hardBlocksCount,
      warningsCount,
      suggestionsCount,
      findings,
    };
  }
}
