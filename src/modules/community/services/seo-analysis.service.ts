import { Injectable } from '@nestjs/common';
import {
  BlogBlock,
  BlogInline,
  blocksPlainText,
  inlineText,
} from '../domain/content-blocks';
import {
  countOccurrences,
  keywordKey,
  normalizePersian,
  tokenize,
} from '../utils/persian-normalizer';
import { ReadabilityService, ReadabilityResult } from './readability.service';

export type AnalysisLanguage = 'fa' | 'en';
export type AnalysisSeverity = 'critical' | 'warning' | 'info';

export interface LocalizedText {
  fa: string;
  en: string;
}

export interface SeoRecommendation {
  ruleId: string;
  severity: AnalysisSeverity;
  passed: boolean;
  applicable: boolean;
  title: LocalizedText;
  problem: LocalizedText;
  why: LocalizedText;
  fix: LocalizedText;
  location?: {
    kind: 'field' | 'block' | 'panel';
    target: string;
  };
  metrics?: Record<string, number | string | boolean | null>;
}

export interface SeoAnalysisInput {
  title: string;
  slug?: string;
  summary?: string;
  seoTitle?: string | null;
  seoDescription?: string | null;
  canonicalUrl?: string | null;
  featuredImageUrl?: string | null;
  focusKeyword?: string | null;
  relatedKeywords?: string[];
  blocks?: BlogBlock[];
  bodyMarkdown?: string;
  language?: AnalysisLanguage;
  internalLinksCount?: number;
  externalLinksCount?: number;
}

export interface SeoAnalysisStats {
  words: number;
  paragraphs: number;
  longParagraphs: number;
  headings: { h2: number; h3: number; h4: number };
  images: number;
  imagesWithoutAlt: number;
  internalLinks: number;
  externalLinks: number;
  keywordOccurrences: number;
  keywordDensityPercent: number;
  readability: ReadabilityResult;
}

export interface SeoAnalysisReport {
  engine: 'yara-seo-engine';
  version: 2;
  language: AnalysisLanguage;
  score: {
    value: number; // 0 - 100
    grade: 'good' | 'average' | 'poor';
    passedRulesCount: number;
    totalApplicableRulesCount: number;
    criticalFailed: boolean;
  };
  stats: SeoAnalysisStats;
  recommendations: SeoRecommendation[];
}

const RULE_WEIGHTS: Record<string, number> = {
  seo_title: 15,
  seo_description: 15,
  content_length: 12,
  keyword_in_title: 12,
  keyword_in_description: 8,
  keyword_in_intro: 8,
  keyword_in_headings: 6,
  keyword_density: 8,
  heading_structure: 6,
  images_alt: 6,
  paragraph_length: 4,
};

@Injectable()
export class SeoAnalysisService {
  constructor(private readonly readabilityService: ReadabilityService) {}

  /**
   * Performs complete rule-based Persian & English SEO evaluation.
   */
  analyze(input: SeoAnalysisInput): SeoAnalysisReport {
    const lang = input.language ?? 'fa';
    const effectiveTitle = (input.seoTitle || input.title || '').trim();
    const effectiveDesc = (input.seoDescription || input.summary || '').trim();
    const slug = (input.slug || '').trim();
    const focusKeyword = (input.focusKeyword || '').trim();
    const blocks = input.blocks || [];

    const plainContent = blocksPlainText(blocks);
    const contentWords = plainContent ? plainContent.split(/\s+/).filter(Boolean).length : 0;
    const readability = this.readabilityService.analyze(plainContent, lang);

    // Extract headings, images, paragraphs stats
    let h2Count = 0;
    let h3Count = 0;
    let h4Count = 0;
    let paragraphCount = 0;
    let longParagraphCount = 0;
    let imageCount = 0;
    let imagesWithoutAltCount = 0;
    let internalLinksFound = input.internalLinksCount ?? 0;
    let externalLinksFound = input.externalLinksCount ?? 0;

    for (const b of blocks) {
      if (b.type === 'heading') {
        if (b.level === 2) h2Count++;
        if (b.level === 3) h3Count++;
        if (b.level === 4) h4Count++;
      } else if (b.type === 'paragraph') {
        paragraphCount++;
        const pWords = inlineText(b.c).split(/\s+/).filter(Boolean).length;
        if (pWords > 120) longParagraphCount++;

        // Count links in inlines
        const countInlines = (inlines: BlogInline[]) => {
          for (const inl of inlines) {
            if (inl.t === 'link') {
              if (inl.href.startsWith('/') || inl.href.includes('yara.health')) {
                internalLinksFound++;
              } else {
                externalLinksFound++;
              }
            }
            if (inl.t === 'strong' || inl.t === 'em') countInlines(inl.c);
          }
        };
        countInlines(b.c);
      } else if (b.type === 'image') {
        imageCount++;
        if (!b.alt || !b.alt.trim()) imagesWithoutAltCount++;
      }
    }

    // Keyword metrics
    let keywordOccurrences = 0;
    let keywordDensityPercent = 0;
    if (focusKeyword && contentWords > 0) {
      keywordOccurrences = countOccurrences(plainContent, focusKeyword);
      const kwTokens = tokenize(focusKeyword).length || 1;
      keywordDensityPercent = Math.round(((keywordOccurrences * kwTokens) / contentWords) * 1000) / 10;
    }

    const recommendations: SeoRecommendation[] = [];

    // Rule 1: Title length
    const titleLen = effectiveTitle.length;
    const titlePassed = titleLen >= 25 && titleLen <= 70;
    recommendations.push({
      ruleId: 'seo_title',
      severity: 'critical',
      passed: titlePassed,
      applicable: true,
      title: { fa: 'طول عنوان سئو (SEO Title)', en: 'SEO Title Length' },
      problem: {
        fa: titleLen === 0 ? 'عنوان سئو تعریف نشده است.' : `طول عنوان (${titleLen} کاراکتر) خارج از محدوده استاندارد است.`,
        en: titleLen === 0 ? 'SEO Title is missing.' : `Title length (${titleLen} chars) is outside optimal range.`,
      },
      why: {
        fa: 'طول عنوان باید بین ۳۰ تا ۶۰ کاراکتر باشد تا در نتایج جستجوی گوگل کوتاه نشود.',
        en: 'Titles between 30 and 60 characters fit desktop and mobile search snippets.',
      },
      fix: {
        fa: 'عنوانی جذاب و موجز بین ۳۰ تا ۶۰ کاراکتر حاوی کلمه کلیدی بنویسید.',
        en: 'Write a compelling title between 30-60 characters containing the focus keyword.',
      },
      location: { kind: 'field', target: 'seoTitle' },
      metrics: { currentLength: titleLen, optimalMin: 30, optimalMax: 60 },
    });

    // Rule 2: Meta description length
    const descLen = effectiveDesc.length;
    const descPassed = descLen >= 80 && descLen <= 170;
    recommendations.push({
      ruleId: 'seo_description',
      severity: 'critical',
      passed: descPassed,
      applicable: true,
      title: { fa: 'طول توضیحات متا (Meta Description)', en: 'Meta Description Length' },
      problem: {
        fa: descLen === 0 ? 'توضیحات متا خالی است.' : `توضیحات متا (${descLen} کاراکتر) خارج از طول استاندارد است.`,
        en: descLen === 0 ? 'Meta description is missing.' : `Meta description (${descLen} chars) is outside optimal range.`,
      },
      why: {
        fa: 'توضیحات متا در نتایج موتورهای جستجو نمایش داده می‌شود و بر نرخ کلیک اثر می‌گذارد.',
        en: 'Meta descriptions provide context in search engine result pages and drive click-through rate.',
      },
      fix: {
        fa: 'خلاصه‌ای شیوا بین ۱۲۰ تا ۱۶۰ کاراکتر شامل کلمه کلیدی و پیام اصلی مقاله تنظیم کنید.',
        en: 'Provide a clear summary between 120-160 characters with the focus keyword.',
      },
      location: { kind: 'field', target: 'seoDescription' },
      metrics: { currentLength: descLen, optimalMin: 120, optimalMax: 160 },
    });

    // Rule 3: Content word count
    const contentLenPassed = contentWords >= 300;
    recommendations.push({
      ruleId: 'content_length',
      severity: 'warning',
      passed: contentLenPassed,
      applicable: true,
      title: { fa: 'طول و جامعیت محتوا (Word Count)', en: 'Content Length' },
      problem: {
        fa: `تعداد کلمات متن (${contentWords} کلمه) کمتر از حداقل استاندارد (۳۰۰ کلمه) است.`,
        en: `Word count (${contentWords} words) is below minimum recommended (300 words).`,
      },
      why: {
        fa: 'محتوای جامع‌تر با توضیحات کامل بالینی شانس رتبه‌بندی بهتری در جستجو دارد.',
        en: 'Comprehensive articles answer patient questions thoroughly and rank higher.',
      },
      fix: {
        fa: 'محتوای علمی مقاله را با افزودن جزئیات، نکات کلینیکی و راهنمای بیمار تکمیل کنید.',
        en: 'Expand the article with practical clinical guidance, examples, and details.',
      },
      location: { kind: 'panel', target: 'content' },
      metrics: { wordCount: contentWords, minRecommended: 300 },
    });

    // Rule 4: Focus keyword in title
    const kwInTitle = focusKeyword ? countOccurrences(effectiveTitle, focusKeyword) > 0 : false;
    recommendations.push({
      ruleId: 'keyword_in_title',
      severity: 'critical',
      passed: kwInTitle,
      applicable: !!focusKeyword,
      title: { fa: 'کلمه کلیدی در عنوان', en: 'Focus Keyword in Title' },
      problem: {
        fa: `عبارت کلیدی «${focusKeyword}» در عنوان مقاله یافت نشد.`,
        en: `Focus keyword "${focusKeyword}" does not appear in the title.`,
      },
      why: {
        fa: 'قرار داشتن کلمه کلیدی در ابتدای عنوان مهم‌ترین فاکتور سئوی درون‌صفحه‌ای است.',
        en: 'Including the focus keyword in the title establishes primary topic relevance.',
      },
      fix: {
        fa: 'کلمه کلیدی اصلی را در عنوان یا ترجیحاً ابتدای آن درج فرمایید.',
        en: 'Add the focus keyword near the beginning of your title.',
      },
      location: { kind: 'field', target: 'title' },
    });

    // Rule 5: Focus keyword in description
    const kwInDesc = focusKeyword ? countOccurrences(effectiveDesc, focusKeyword) > 0 : false;
    recommendations.push({
      ruleId: 'keyword_in_description',
      severity: 'warning',
      passed: kwInDesc,
      applicable: !!focusKeyword,
      title: { fa: 'کلمه کلیدی در توضیحات متا', en: 'Focus Keyword in Meta Description' },
      problem: {
        fa: `عبارت کلیدی در توضیحات متا تکرار نشده است.`,
        en: `Focus keyword does not appear in meta description.`,
      },
      why: {
        fa: 'تطابق کلمه کلیدی در توضیحات به برجسته‌شدن متن در نتایج جستجو کمک می‌کند.',
        en: 'Keywords in meta description are bolded in search results, increasing CTR.',
      },
      fix: {
        fa: 'کلمه کلیدی را به شکلی طبیعی در توضیحات متا به کار ببرید.',
        en: 'Naturally integrate the focus keyword into the meta description.',
      },
      location: { kind: 'field', target: 'seoDescription' },
    });

    // Rule 6: Focus keyword in intro paragraph
    const firstP = blocks.find((b) => b.type === 'paragraph');
    const firstPText = firstP && firstP.type === 'paragraph' ? inlineText(firstP.c) : '';
    const kwInIntro = focusKeyword ? countOccurrences(firstPText, focusKeyword) > 0 : false;
    recommendations.push({
      ruleId: 'keyword_in_intro',
      severity: 'warning',
      passed: kwInIntro,
      applicable: !!focusKeyword,
      title: { fa: 'کلمه کلیدی در پاراگراف اول', en: 'Focus Keyword in First Paragraph' },
      problem: {
        fa: 'کلمه کلیدی در پاراگراف مقدمه مقاله یافت نشد.',
        en: 'Focus keyword not found in the introductory paragraph.',
      },
      why: {
        fa: 'ذکر موضوع اصلی در مقدمه به درک سریع مخاطب و موتورهای جستجو کمک می‌کند.',
        en: 'Early keyword placement confirms the content intent immediately.',
      },
      fix: {
        fa: 'موضوع اصلی را در ۱۰۰ کلمه اول مقاله مطرح کنید.',
        en: 'Introduce the focus keyword within the first 100 words.',
      },
      location: { kind: 'block', target: 'intro' },
    });

    // Rule 7: Heading structure
    const headingPassed = h2Count >= 1;
    recommendations.push({
      ruleId: 'heading_structure',
      severity: 'warning',
      passed: headingPassed,
      applicable: true,
      title: { fa: 'ساختار سرفصل‌ها (Headings)', en: 'Heading Structure' },
      problem: {
        fa: 'حداقل یک عنوان فرعی (H2) در متن ایجاد نشده است.',
        en: 'At least one H2 heading is required for proper content structuring.',
      },
      why: {
        fa: 'سرفصل‌ها متن طولانی را برای مطالعه آسان و اسکن سریع بخش‌بندی می‌کنند.',
        en: 'Subheadings break up long text and guide readers through key medical points.',
      },
      fix: {
        fa: 'متن خود را با سرفصل‌های سطح ۲ (H2) و سطح ۳ (H3) سازماندهی کنید.',
        en: 'Organize your text with clear H2 and H3 subheadings.',
      },
      location: { kind: 'panel', target: 'content' },
      metrics: { h2Count, h3Count, h4Count },
    });

    // Rule 8: Images Alt Text
    const imagesAltPassed = imageCount === 0 || imagesWithoutAltCount === 0;
    recommendations.push({
      ruleId: 'images_alt',
      severity: 'warning',
      passed: imagesAltPassed,
      applicable: imageCount > 0,
      title: { fa: 'متن جایگزین تصاویر (Alt Text)', en: 'Image Alt Text' },
      problem: {
        fa: `${imagesWithoutAltCount} تصویر در مقاله فاقد متن جایگزین (Alt) هستند.`,
        en: `${imagesWithoutAltCount} images lack descriptive alt attributes.`,
      },
      why: {
        fa: 'متن جایگزین برای دسترس‌پذیری افراد کم‌بینا و فهم موتور جستجو از تصویر ضروری است.',
        en: 'Alt text enables screen reader accessibility and image search indexing.',
      },
      fix: {
        fa: 'برای تمام تصاویر توضیحات متنی دقیق وارد کنید.',
        en: 'Add descriptive alt text to all embedded figures.',
      },
      location: { kind: 'block', target: 'images' },
      metrics: { imageCount, imagesWithoutAltCount },
    });

    // Rule 9: Keyword Density
    const densityPassed = focusKeyword ? keywordDensityPercent >= 0.5 && keywordDensityPercent <= 3.0 : true;
    recommendations.push({
      ruleId: 'keyword_density',
      severity: 'info',
      passed: densityPassed,
      applicable: !!focusKeyword,
      title: { fa: 'تراکم کلمه کلیدی (Keyword Density)', en: 'Keyword Density' },
      problem: {
        fa: `تراکم کلمه کلیدی (${keywordDensityPercent}٪) خارج از بازه استاندارد (۰.۵٪ تا ۳٪) است.`,
        en: `Keyword density (${keywordDensityPercent}%) is outside optimal range (0.5% - 3%).`,
      },
      why: {
        fa: 'تکرار غیرطبیعی کلمات باعث افت خوانایی و جریمه احتمالی موتورهای جستجو می‌شود.',
        en: 'Overusing keywords hurts user experience, while underusing reduces topic focus.',
      },
      fix: {
        fa: 'تعداد تکرار کلمه کلیدی را متناسب با طول مقاله تنظیم نمایید.',
        en: 'Aim for a natural keyword density between 0.8% and 2.2%.',
      },
      location: { kind: 'panel', target: 'seo' },
      metrics: { keywordOccurrences, keywordDensityPercent },
    });

    // Rule 10: Paragraph Length
    const pLengthPassed = longParagraphCount === 0;
    recommendations.push({
      ruleId: 'paragraph_length',
      severity: 'info',
      passed: pLengthPassed,
      applicable: paragraphCount > 0,
      title: { fa: 'طول پاراگراف‌ها', en: 'Paragraph Length' },
      problem: {
        fa: `${longParagraphCount} پاراگراف بیش از ۱۲۰ کلمه دارند.`,
        en: `${longParagraphCount} paragraphs exceed 120 words.`,
      },
      why: {
        fa: 'پاراگراف‌های کوتاه در نمایشگر موبایل بسیار خواناتر هستند.',
        en: 'Short paragraphs are much easier to scan and read on mobile screens.',
      },
      fix: {
        fa: 'پاراگراف‌های طولانی را به بخش‌های کوچک‌تر تفکیک فرمایید.',
        en: 'Break down long paragraphs into smaller, focused blocks.',
      },
      location: { kind: 'panel', target: 'content' },
      metrics: { paragraphCount, longParagraphCount },
    });

    // Calculate score
    let weightedScore = 0;
    let totalWeight = 0;
    let passedCount = 0;
    let totalApplicable = 0;
    let criticalFailed = false;

    for (const rec of recommendations) {
      if (!rec.applicable) continue;
      totalApplicable++;
      const w = RULE_WEIGHTS[rec.ruleId] || 10;
      totalWeight += w;
      if (rec.passed) {
        weightedScore += w;
        passedCount++;
      } else if (rec.severity === 'critical') {
        criticalFailed = true;
      }
    }

    const calculatedScore = totalWeight > 0 ? Math.round((weightedScore / totalWeight) * 100) : 100;
    const finalScore = criticalFailed ? Math.min(calculatedScore, 65) : calculatedScore;

    let scoreGrade: 'good' | 'average' | 'poor' = 'poor';
    if (finalScore >= 80) scoreGrade = 'good';
    else if (finalScore >= 55) scoreGrade = 'average';

    return {
      engine: 'yara-seo-engine',
      version: 2,
      language: lang,
      score: {
        value: finalScore,
        grade: scoreGrade,
        passedRulesCount: passedCount,
        totalApplicableRulesCount: totalApplicable,
        criticalFailed,
      },
      stats: {
        words: contentWords,
        paragraphs: paragraphCount,
        longParagraphs: longParagraphCount,
        headings: { h2: h2Count, h3: h3Count, h4: h4Count },
        images: imageCount,
        imagesWithoutAlt: imagesWithoutAltCount,
        internalLinks: internalLinksFound,
        externalLinks: externalLinksFound,
        keywordOccurrences,
        keywordDensityPercent,
        readability,
      },
      recommendations,
    };
  }
}
