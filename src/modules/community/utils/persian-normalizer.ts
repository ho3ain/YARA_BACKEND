/**
 * Persian & Multilingual Text Normalization Utility
 *
 * Normalizes Persian/Arabic variants (ی/ک, diacritics, ZWNJ, Arabic-Indic digits)
 * for accurate keyword matching, SEO density calculation, search, and slug generation.
 * Original text in database is preserved unchanged; normalization is applied for analysis.
 */

export const DIGIT_MAP: Record<string, string> = {
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
};

/** Arabic diacritics (fathatan … sukun), superscript alef, tatweel */
const DIACRITICS_RE = /[\u064B-\u0652\u0670\u0640]/g;
/** Zero-width non-joiner, zero-width joiner, invisible marks */
const ZWNJ_RE = /[\u200C]/g;
const INVISIBLE_RE = /\u200B|\u200D|\u200E|\u200F|\uFEFF/g;

export function normalizePersian(input: string): string {
  if (!input) return '';
  return input
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ۀ/g, 'ه')
    .replace(/ة/g, 'ه')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ی')
    .replace(DIACRITICS_RE, '')
    .replace(INVISIBLE_RE, '')
    .replace(ZWNJ_RE, ' ')
    .replace(/[۰-۹٠-٩]/g, (d) => DIGIT_MAP[d] ?? d)
    .toLowerCase()
    .replace(/[\s\u00A0]+/g, ' ')
    .trim();
}

/**
 * Normalized key for keywords, phrases, or anchors.
 * Strips punctuation, collapses spaces.
 */
export function keywordKey(input: string): string {
  if (!input) return '';
  return normalizePersian(input)
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Word tokens of a text, normalized.
 */
export function tokenize(input: string): string[] {
  const key = keywordKey(input);
  return key ? key.split(' ').filter(Boolean) : [];
}

/**
 * Counts whole-phrase occurrences of keyword inside text (both normalized).
 */
export function countOccurrences(text: string, keyword: string): number {
  if (!text || !keyword) return 0;
  const haystack = ` ${tokenize(text).join(' ')} `;
  const needle = tokenize(keyword).join(' ');
  if (!needle) return 0;
  let count = 0;
  let from = 0;
  const pattern = ` ${needle} `;
  for (;;) {
    const at = haystack.indexOf(pattern, from);
    if (at < 0) return count;
    count += 1;
    from = at + pattern.length - 1;
  }
}

/**
 * Generates SEO-friendly slug supporting Persian and Latin characters.
 */
export function generatePersianSlug(title: string): string {
  if (!title) return '';
  const normalized = normalizePersian(title);
  return normalized
    .replace(/[\u200c\u200d]/g, '-')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
}
