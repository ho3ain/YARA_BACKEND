import { Injectable, BadRequestException } from '@nestjs/common';
import { safeUrl } from '../domain/content-blocks';

export enum EvidenceType {
  CLINICAL_GUIDELINE = 'CLINICAL_GUIDELINE',
  SYSTEMATIC_REVIEW = 'SYSTEMATIC_REVIEW',
  META_ANALYSIS = 'META_ANALYSIS',
  RCT = 'RCT',
  OBSERVATIONAL_STUDY = 'OBSERVATIONAL_STUDY',
  REVIEW_ARTICLE = 'REVIEW_ARTICLE',
  OFFICIAL_HEALTH_ORG = 'OFFICIAL_HEALTH_ORG',
  OTHER = 'OTHER',
}

export interface ScientificReference {
  id: string;
  citationIndex: number;
  title: string;
  authors?: string[];
  journal?: string;
  year?: number;
  doi?: string;
  pmid?: string;
  url?: string;
  evidenceType: EvidenceType;
  blockIndex?: number;
  citationText?: string;
  isValid: boolean;
  validationWarnings?: string[];
}

export const DOI_REGEX = /^10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+$/;
export const PMID_REGEX = /^\d{1,10}$/;

@Injectable()
export class CommunityReferencesService {
  /**
   * Validates a scientific reference object.
   */
  validateReference(ref: Partial<ScientificReference>): {
    isValid: boolean;
    warnings: string[];
    validated: ScientificReference;
  } {
    const warnings: string[] = [];

    if (!ref.title || !ref.title.trim()) {
      throw new BadRequestException('Reference title is required');
    }

    let validDoi: string | undefined = undefined;
    if (ref.doi && ref.doi.trim()) {
      const cleanDoi = ref.doi.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '');
      if (DOI_REGEX.test(cleanDoi)) {
        validDoi = cleanDoi;
      } else {
        warnings.push(`فرمت DOI نامعتبر است: ${ref.doi}`);
      }
    }

    let validPmid: string | undefined = undefined;
    if (ref.pmid && ref.pmid.trim()) {
      const cleanPmid = ref.pmid.trim();
      if (PMID_REGEX.test(cleanPmid)) {
        validPmid = cleanPmid;
      } else {
        warnings.push(`شناسه PubMed (PMID) باید عددی باشد: ${ref.pmid}`);
      }
    }

    let validatedUrl: string | undefined = undefined;
    if (ref.url && ref.url.trim()) {
      const checked = safeUrl(ref.url.trim());
      if (checked) {
        validatedUrl = checked;
      } else {
        warnings.push(`آدرس اینترنتی منبع نامعتبر یا ناامن است`);
      }
    }

    // Default URL to DOI resolver if URL is absent
    if (!validatedUrl && validDoi) {
      validatedUrl = `https://doi.org/${validDoi}`;
    }

    const currentYear = new Date().getFullYear();
    let validatedYear = ref.year;
    if (validatedYear) {
      if (validatedYear < 1900 || validatedYear > currentYear + 1) {
        warnings.push(`سال انتشار خارج از بازه منطقی است (${validatedYear})`);
        validatedYear = undefined;
      } else if (currentYear - validatedYear > 10 && ref.evidenceType !== EvidenceType.CLINICAL_GUIDELINE) {
        warnings.push(`منبع علمی مربوط به بیش از ۱۰ سال پیش است (${validatedYear}). در صورت امکان از شواهد به‌روزتر استفاده کنید.`);
      }
    }

    const validated: ScientificReference = {
      id: ref.id || `ref-${Math.random().toString(36).substring(2, 9)}`,
      citationIndex: ref.citationIndex ?? 1,
      title: ref.title.trim(),
      authors: Array.isArray(ref.authors) ? ref.authors.map((a) => a.trim()).filter(Boolean) : [],
      journal: ref.journal?.trim() || undefined,
      year: validatedYear,
      doi: validDoi,
      pmid: validPmid,
      url: validatedUrl,
      evidenceType: ref.evidenceType || EvidenceType.OTHER,
      blockIndex: ref.blockIndex,
      citationText: ref.citationText?.trim() || undefined,
      isValid: warnings.length === 0,
      validationWarnings: warnings,
    };

    return {
      isValid: warnings.length === 0,
      warnings,
      validated,
    };
  }

  /**
   * Sorts and re-indexes citations sequentially starting from 1.
   */
  normalizeReferences(references: Partial<ScientificReference>[]): ScientificReference[] {
    if (!references || !Array.isArray(references)) return [];
    return references.map((r, idx) => {
      const { validated } = this.validateReference(r);
      return {
        ...validated,
        citationIndex: idx + 1,
      };
    });
  }
}
