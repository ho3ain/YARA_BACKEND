import { Injectable } from '@nestjs/common';

export interface ReadabilityResult {
  language: 'fa' | 'en';
  sentences: number;
  words: number;
  avgWordsPerSentence: number;
  longSentenceShare: number;
  longSentenceWords: number;
  fleschReadingEase: number | null;
  grade: 'easy' | 'fair' | 'hard';
  gradeLabel: { fa: string; en: string };
  suggestions: Array<{ fa: string; en: string; type: 'info' | 'warning' | 'tip' }>;
}

const SENTENCE_SPLIT = /[.!?؟؛…]+(?:\s+|\n+|$)/u;

@Injectable()
export class ReadabilityService {
  /**
   * Splits plain text into sentences handling Persian and Latin punctuation.
   */
  splitSentences(text: string): string[] {
    if (!text) return [];
    return text
      .split(SENTENCE_SPLIT)
      .map((s) => s.trim())
      .filter((s) => s.split(/\s+/).filter(Boolean).length >= 2);
  }

  private countWords(text: string): number {
    return text.split(/\s+/).filter(Boolean).length;
  }

  private englishSyllables(word: string): number {
    const w = word.toLowerCase().replace(/[^a-z]/g, '');
    if (!w) return 0;
    if (w.length <= 3) return 1;
    const stripped = w
      .replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '')
      .replace(/^y/, '');
    const groups = stripped.match(/[aeiouy]{1,2}/g);
    return Math.max(1, groups ? groups.length : 1);
  }

  /**
   * Computes readability metrics tailored for Persian or English text.
   */
  analyze(text: string, language: 'fa' | 'en' = 'fa'): ReadabilityResult {
    const sentences = this.splitSentences(text);
    const wordCounts = sentences.map((s) => this.countWords(s));
    const words = wordCounts.reduce((a, b) => a + b, 0);
    const longSentenceWords = language === 'fa' ? 30 : 25;
    const avg = sentences.length ? words / sentences.length : 0;
    const longShare = sentences.length
      ? wordCounts.filter((n) => n > longSentenceWords).length / sentences.length
      : 0;

    let flesch: number | null = null;
    let grade: ReadabilityResult['grade'] = 'fair';
    let gradeLabel = { fa: 'استاندارد و مناسب', en: 'Standard & Fair' };
    const suggestions: ReadabilityResult['suggestions'] = [];

    if (language === 'en') {
      const syllables = text
        .split(/\s+/)
        .filter(Boolean)
        .reduce((sum, w) => sum + this.englishSyllables(w), 0);
      flesch =
        words && sentences.length
          ? Math.round(
              (206.835 -
                1.015 * (words / sentences.length) -
                84.6 * (syllables / words)) *
                10,
            ) / 10
          : null;
      if (flesch !== null) {
        if (flesch >= 60) {
          grade = 'easy';
          gradeLabel = { fa: 'بسیار روان و خوانا', en: 'Easy to Read' };
        } else if (flesch >= 35) {
          grade = 'fair';
          gradeLabel = { fa: 'استاندارد و مناسب', en: 'Fair / Moderate' };
        } else {
          grade = 'hard';
          gradeLabel = { fa: 'دشوار و نیازمند ساده‌سازی', en: 'Difficult / Dense' };
        }
      }
    } else {
      // Persian readability heuristic based on average sentence length & long sentence ratio
      if (avg <= 22 && longShare <= 0.22) {
        grade = 'easy';
        gradeLabel = { fa: 'روان و مناسب مخاطب عمومی', en: 'Easy & Fluent' };
      } else if (avg <= 30 && longShare <= 0.38) {
        grade = 'fair';
        gradeLabel = { fa: 'تخصصی اما استاندارد', en: 'Standard & Moderate' };
      } else {
        grade = 'hard';
        gradeLabel = { fa: 'جملات طولانی و سنگین', en: 'Dense / Complex' };
      }
    }

    if (longShare > 0.3) {
      suggestions.push({
        fa: `${Math.round(longShare * 100)}٪ از جملات شما طولانی‌تر از ${longSentenceWords} کلمه هستند. توصیه می‌شود جملات طولانی را با حروف ربط مناسب تفکیک کنید.`,
        en: `${Math.round(longShare * 100)}% of sentences are longer than ${longSentenceWords} words. Consider breaking them up.`,
        type: 'warning',
      });
    }

    if (avg > 26) {
      suggestions.push({
        fa: `میانگین طول هر جمله ${Math.round(avg)} کلمه است. برای افزایش درک بیمار، میانگین کمتر از ۲۲ کلمه توصیه می‌شود.`,
        en: `Average sentence length is ${Math.round(avg)} words. Aim for under 22 words for patient accessibility.`,
        type: 'info',
      });
    }

    if (suggestions.length === 0) {
      suggestions.push({
        fa: 'خوانایی و ساختار جملات متن در حد مطلوب و روان است.',
        en: 'Readability and sentence structure are in the optimal range.',
        type: 'tip',
      });
    }

    return {
      language,
      sentences: sentences.length,
      words,
      avgWordsPerSentence: Math.round(avg * 10) / 10,
      longSentenceShare: Math.round(longShare * 100) / 100,
      longSentenceWords,
      fleschReadingEase: flesch,
      grade,
      gradeLabel,
      suggestions,
    };
  }
}
