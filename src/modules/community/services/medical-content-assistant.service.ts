import { Injectable } from '@nestjs/common';
import { BlogBlock, blocksPlainText } from '../domain/content-blocks';
import { normalizePersian } from '../utils/persian-normalizer';
import { SafetyEvaluationResult } from '../constants/community.constants';

export { SafetyEvaluationResult };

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
  decision: SafetyEvaluationResult;
  hardBlocksCount: number;
  warningsCount: number;
  suggestionsCount: number;
  findings: MedicalQualityFinding[];
  evaluatedAt: string;
  policyVersion: string;
}

// 1. Hard Policy Patterns (Cure guarantees, privacy leaks, black market)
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
    const normalized = normalizePersian(text || '');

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

    // 2. Check for Patient Privacy Leaks (National ID / Phone in Clinical Context)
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
          id: 'dangerous_self_medication_warning',
          category: 'MEDICAL_RISK_WARNING',
          title: {
            fa: 'توصیه به تغییر یا قطع خودسرانه دوز دارو',
            en: 'Self-Medication / Unsupervised Dosage Advice',
          },
          description: {
            fa: `عبارت «${match[0]}» ممکن است مخاطب را به مصرف یا قطع غیراصولی دارو بدون نظارت پزشک معالج ترغیب کند.`,
            en: `The phrase "${match[0]}" may encourage unsupervised drug alteration.`,
          },
          matchedPhrase: match[0],
          isBlockingPublication: false,
          actionRequired: {
            fa: 'تأکید کنید که هرگونه تغییر در دوز و رژیم دارویی باید صرفاً تحت نظر پزشک معالج انجام شود.',
            en: 'Explicitly advise patients to consult their treating physician before modifying medication regimens.',
          },
        });
        break;
      }
    }

    // 4. Commercial / Promotional Content in Scientific Articles
    for (const pattern of PROMOTIONAL_PATTERNS) {
      const match = text.match(pattern) || normalized.match(pattern);
      if (match) {
        findings.push({
          id: 'commercial_advertising_suggestion',
          category: 'EDITORIAL_SUGGESTION',
          title: {
            fa: 'استفاده از عبارات تبلیغاتی در محتوای پزشکی',
            en: 'Commercial Advertising in Clinical Content',
          },
          description: {
            fa: `عبارت «${match[0]}» ماهیت تبلیغاتی دارد. مقالات علمی یارا باید فاقد انگیزه تجاری مستقیم باشند.`,
            en: `The phrase "${match[0]}" is promotional.`,
          },
          matchedPhrase: match[0],
          isBlockingPublication: false,
          actionRequired: {
            fa: 'جنبه‌های تبلیغاتی و تجاری را حذف کرده و بر ارزش علمی و آموزشی تمرکز کنید.',
            en: 'Remove promotional phrasing and maintain academic neutrality.',
          },
        });
        break;
      }
    }

    const hardBlocksCount = findings.filter((f) => f.category === 'HARD_POLICY_BLOCK').length;
    const warningsCount = findings.filter((f) => f.category === 'MEDICAL_RISK_WARNING').length;
    const suggestionsCount = findings.filter((f) => f.category !== 'HARD_POLICY_BLOCK' && f.category !== 'MEDICAL_RISK_WARNING').length;

    let decision: SafetyEvaluationResult = SafetyEvaluationResult.ALLOW;
    if (hardBlocksCount > 0) {
      decision = SafetyEvaluationResult.BLOCK;
    } else if (warningsCount > 0) {
      decision = SafetyEvaluationResult.REVIEW_REQUIRED;
    }

    return {
      isValidForPublication: hardBlocksCount === 0,
      decision,
      hardBlocksCount,
      warningsCount,
      suggestionsCount,
      findings,
      evaluatedAt: new Date().toISOString(),
      policyVersion: 'v1.2.0-freeze',
    };
  }
}
