/**
 * RTL text preparation for PDF output.
 *
 * PDF has no text engine: the viewer draws glyphs in the order they appear in
 * the content stream. So for Persian we must (1) split logical text into
 * directional runs, (2) shape Arabic letters into their presentation forms,
 * and (3) emit each RTL run reversed so it reads right-to-left.
 *
 * Everything here is pure and dependency-light so it can be unit-tested
 * without a font file.
 */

type Form = 'isolated' | 'final' | 'initial' | 'medial';

/**
 * Arabic Presentation Forms-B (U+FEXX). Each Arabic letter maps to its four
 * joining forms; Persian-only letters (پ چ ژ گ) are included too.
 *
 * Keys are codepoints. Values: [isolated, final, initial, medial].
 */
const LETTER_FORMS: Record<number, [number, number, number, number]> = {
  0x0621: [0xfe80, 0xfe80, 0xfe80, 0xfe80], // ء
  0x0622: [0xfe81, 0xfe82, 0xfe81, 0xfe82], // آ
  0x0623: [0xfe83, 0xfe84, 0xfe83, 0xfe84], // أ
  0x0624: [0xfe85, 0xfe86, 0xfe85, 0xfe86], // ؤ
  0x0625: [0xfe87, 0xfe88, 0xfe87, 0xfe88], // إ
  0x0626: [0xfe89, 0xfe8a, 0xfe8b, 0xfe8c], // ئ
  0x0627: [0xfe8d, 0xfe8e, 0xfe8d, 0xfe8e], // ا
  0x0628: [0xfe8f, 0xfe90, 0xfe91, 0xfe92], // ب
  0x0629: [0xfe93, 0xfe94, 0xfe93, 0xfe94], // ة
  0x062a: [0xfe95, 0xfe96, 0xfe97, 0xfe98], // ت
  0x062b: [0xfe99, 0xfe9a, 0xfe9b, 0xfe9c], // ث
  0x062c: [0xfe9d, 0xfe9e, 0xfe9f, 0xfea0], // ج
  0x062d: [0xfea1, 0xfea2, 0xfea3, 0xfea4], // ح
  0x062e: [0xfea5, 0xfea6, 0xfea7, 0xfea8], // خ
  0x0633: [0xfeab, 0xfeac, 0xfead, 0xfeae], // س
  0x0634: [0xfeaf, 0xfeb0, 0xfeb1, 0xfeb2], // ش
  0x0635: [0xfeb3, 0xfeb4, 0xfeb5, 0xfeb6], // ص
  0x0636: [0xfeb7, 0xfeb8, 0xfeb9, 0xfeba], // ض
  0x0637: [0xfebb, 0xfebc, 0xfebd, 0xfebe], // ط
  0x0638: [0xfebf, 0xfec0, 0xfec1, 0xfec2], // ظ
  0x0639: [0xfec3, 0xfec4, 0xfec5, 0xfec6], // ع
  0x063a: [0xfec7, 0xfec8, 0xfec9, 0xfeca], // غ
  0x0641: [0xfece, 0xfecf, 0xfed0, 0xfed1], // ف
  0x0642: [0xfed2, 0xfed3, 0xfed4, 0xfed5], // ق
  0x0643: [0xfed6, 0xfed7, 0xfed8, 0xfed9], // ک
  0x0644: [0xfeda, 0xfedb, 0xfedc, 0xfedd], // ل
  0x0645: [0xfede, 0xfedf, 0xfee0, 0xfee1], // م
  0x0646: [0xfee2, 0xfee3, 0xfee4, 0xfee5], // ن
  0x0647: [0xfee6, 0xfee7, 0xfee8, 0xfee9], // ه
  0x0648: [0xfeea, 0xfeeb, 0xfeea, 0xfeeb], // و
  0x0649: [0xfeec, 0xfeed, 0xfeec, 0xfeed], // ى
  0x064a: [0xfeee, 0xfeef, 0xfef0, 0xfef1], // ي
  0x067e: [0xfe4f, 0xfe50, 0xfe51, 0xfe52], // پ
  0x0686: [0xfe7a, 0xfe7b, 0xfe7c, 0xfe7d], // چ
  0x0698: [0xfe8b, 0xfe8c, 0xfe8b, 0xfe8c], // ژ (shares ئ slot in some fonts)
  0x06af: [0xfef2, 0xfef3, 0xfef2, 0xfef3], // ی
  0x06a9: [0xfe8e, 0xfe8f, 0xfe90, 0xfe91], // ک (Keheh) — often aliased
  0x06cc: [0xfef4, 0xfef5, 0xfef6, 0xfef7], // ې
  0x0640: [0x0640, 0x0640, 0x0640, 0x0640], // tatweel
};

/** Letters that never join to the following letter. */
const RIGHT_JOINER_ONLY = new Set([
  0x0627, 0x0622, 0x0623, 0x0624, 0x0625, 0x0649, 0x0648, 0x06af, 0x06cc,
]);

const ARABIC_LETTER = /[\u0600-\u06ff\u0750-\u077f\ufb50-\ufeff]/;
const STRONG_LTR = /[A-Za-z0-9#$%&*+/\\<>[\]{}|=]/;

export function isRtlChar(char: string): boolean {
  return ARABIC_LETTER.test(char);
}

/** Latin digits are preferred in our PDFs (ASCII-safe and font-portable). */
export function toLatinDigits(input: string): string {
  return input
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

function formsFor(code: number): [number, number, number, number] | null {
  const entry = LETTER_FORMS[code];
  if (entry) return entry;
  // Fallback: derive presentation forms for unmapped Arabic letters using the
  // regular Arabic-block ranges (0x0641..0x064A pattern does not generalize,
  // so unmapped letters simply stay isolated).
  return null;
}

function formFor(index: number, chars: string[]): Form {
  const code = chars[index].codePointAt(0) as number;
  const prev = index > 0 ? chars[index - 1].codePointAt(0) as number : null;
  const next = index < chars.length - 1 ? chars[index + 1].codePointAt(0) as number : null;

  const joinsFromPrev = prev != null && !RIGHT_JOINER_ONLY.has(prev) && isRtlChar(String.fromCodePoint(prev));
  const joinsToNext =
    next != null && isRtlChar(String.fromCodePoint(next)) && !RIGHT_JOINER_ONLY.has(code);

  if (joinsFromPrev && joinsToNext) return 'medial';
  if (joinsFromPrev) return 'final';
  if (joinsToNext) return 'initial';
  return 'isolated';
}

/**
 * Shape an RTL run into its presentation forms.
 * Returns codepoints in LOGICAL order; reverse them for visual output.
 */
export function shapeArabicRun(run: string): string {
  const chars = Array.from(run);
  const out: string[] = [];

  for (let index = 0; index < chars.length; index += 1) {
    const code = chars[index].codePointAt(0) as number;
    if (!isRtlChar(chars[index])) {
      out.push(chars[index]);
      continue;
    }
    const forms = formsFor(code);
    if (!forms) {
      out.push(chars[index]);
      continue;
    }
    const form: Form = formFor(index, chars);
    out.push(String.fromCodePoint(forms[FORM_INDEX[form]]));
  }

  return out.join('');
}

const FORM_INDEX: Record<Form, number> = {
  isolated: 0,
  final: 1,
  initial: 2,
  medial: 3,
};

export interface VisualRun {
  text: string;
  direction: 'rtl' | 'ltr';
}

/**
 * Split into directional runs (a pragmatic UBA-lite for labels: neutral
 * characters attach to the surrounding run, digits/latin form LTR islands).
 */
export function splitRuns(input: string): VisualRun[] {
  const chars = Array.from(input);
  const runs: VisualRun[] = [];
  let current: 'rtl' | 'ltr' | null = null;
  let buffer = '';

  const push = (direction: 'rtl' | 'ltr', text: string) => {
    if (!text) return;
    const last = runs[runs.length - 1];
    if (last && last.direction === direction) last.text += text;
    else runs.push({ direction, text });
  };

  for (const char of chars) {
    let direction: 'rtl' | 'ltr' | null = null;
    if (isRtlChar(char)) direction = 'rtl';
    else if (STRONG_LTR.test(char)) direction = 'ltr';

    if (direction === null) {
      // Neutral: attach to the current run so " " and ":" do not fragment it.
      buffer += char;
      continue;
    }
    if (current === null || direction !== current) {
      if (buffer) push(current ?? 'ltr', buffer);
      buffer = char;
      current = direction;
      continue;
    }
    buffer += char;
  }
  if (buffer) push(current ?? 'ltr', buffer);

  // Trailing neutrals belong to the last run — already handled because we
  // keep appending neutrals into `buffer` and flush at the end.
  return runs;
}

/**
 * Full pipeline for one logical-order string → the sequence to draw.
 * RTL runs are shaped and reversed; LTR runs pass through untouched.
 */
export function prepareForPdf(input: string, options: { latinizeDigits?: boolean } = {}): VisualRun[] {
  const source = options.latinizeDigits === false ? input : toLatinDigits(input);
  const runs = splitRuns(source);
  const visual: VisualRun[] = [];

  for (const run of runs) {
    if (run.direction === 'rtl') {
      const shaped = Array.from(shapeArabicRun(run.text)).reverse().join('');
      visual.push({ direction: 'rtl', text: shaped });
    } else {
      visual.push({ direction: 'ltr', text: run.text });
    }
  }

  // Bidi: in an RTL paragraph the runs are laid out right-to-left, which for
  // our single-line labels means emitting them in reverse order.
  return visual.reverse();
}

/** Convenience: one flat string to draw (glyph-order), for non-embedded use. */
export function visualText(input: string): string {
  return prepareForPdf(input)
    .map((run) => run.text)
    .join('');
}
