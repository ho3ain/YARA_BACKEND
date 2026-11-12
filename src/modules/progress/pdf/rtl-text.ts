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
 * Arabic Presentation Forms-A/B. Each Arabic letter maps to its joining
 * forms; Persian-only letters (پ چ ژ گ) use their Presentation Forms-A
 * codepoints. Right-joining letters have no initial/medial form, so those
 * slots repeat the isolated/final values and the joining logic below never
 * selects them.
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
  0x062f: [0xfea9, 0xfeaa, 0xfea9, 0xfeaa], // د
  0x0630: [0xfeab, 0xfeac, 0xfeab, 0xfeac], // ذ
  0x0631: [0xfead, 0xfeae, 0xfead, 0xfeae], // ر
  0x0632: [0xfeaf, 0xfeb0, 0xfeaf, 0xfeb0], // ز
  0x0633: [0xfeb1, 0xfeb2, 0xfeb3, 0xfeb4], // س
  0x0634: [0xfeb5, 0xfeb6, 0xfeb7, 0xfeb8], // ش
  0x0635: [0xfeb9, 0xfeba, 0xfebb, 0xfebc], // ص
  0x0636: [0xfebd, 0xfebe, 0xfebf, 0xfec0], // ض
  0x0637: [0xfec1, 0xfec2, 0xfec3, 0xfec4], // ط
  0x0638: [0xfec5, 0xfec6, 0xfec7, 0xfec8], // ظ
  0x0639: [0xfec9, 0xfeca, 0xfecb, 0xfecc], // ع
  0x063a: [0xfecd, 0xfece, 0xfecf, 0xfed0], // غ
  0x0641: [0xfed1, 0xfed2, 0xfed3, 0xfed4], // ف
  0x0642: [0xfed5, 0xfed6, 0xfed7, 0xfed8], // ق
  0x0643: [0xfed9, 0xfeda, 0xfedb, 0xfedc], // ك
  0x0644: [0xfedd, 0xfede, 0xfedf, 0xfee0], // ل
  0x0645: [0xfee1, 0xfee2, 0xfee3, 0xfee4], // م
  0x0646: [0xfee5, 0xfee6, 0xfee7, 0xfee8], // ن
  0x0647: [0xfee9, 0xfeea, 0xfeeb, 0xfeec], // ه
  0x0648: [0xfeed, 0xfeee, 0xfeed, 0xfeee], // و
  0x0649: [0x0649, 0x0649, 0xfbe8, 0xfbe9], // ى — base form: FEEF/FEF0 are absent from Estedad's cmap
  0x064a: [0xfef1, 0xfef2, 0xfef3, 0xfef4], // ي
  0x0671: [0xfb50, 0xfb51, 0xfb50, 0xfb51], // ٱ
  0x067e: [0xfb56, 0xfb57, 0xfb58, 0xfb59], // پ
  0x0686: [0xfb7a, 0xfb7b, 0xfb7c, 0xfb7d], // چ
  0x0698: [0xfb8a, 0xfb8b, 0xfb8a, 0xfb8b], // ژ
  0x06a9: [0xfb8e, 0xfb8f, 0xfb90, 0xfb91], // ک
  0x06af: [0xfb92, 0xfb93, 0xfb94, 0xfb95], // گ
  0x06c0: [0xfba4, 0xfba5, 0xfba4, 0xfba5], // ۀ
  0x06cc: [0xfbfc, 0xfbfd, 0xfbfe, 0xfbff], // ی
  0x06d2: [0xfbae, 0xfbaf, 0xfbae, 0xfbaf], // ے
};

/** Mandatory lam-alef ligatures: alef variant → [isolated, final]. */
const LAM_ALEF: Record<number, [number, number]> = {
  0x0622: [0xfef5, 0xfef6],
  0x0623: [0xfef7, 0xfef8],
  0x0625: [0xfef9, 0xfefa],
  0x0627: [0xfefb, 0xfefc],
};

/**
 * Joining types (Unicode ArabicShaping): right-joining letters accept a
 * connection from the previous letter but never connect onward; the hamza
 * is non-joining; tatweel/ZWJ are join-causing; combining marks are
 * transparent for joining decisions.
 */
const RIGHT_JOINING = new Set([
  0x0622, 0x0623, 0x0624, 0x0625, 0x0627, 0x0629, 0x062f, 0x0630, 0x0631,
  0x0632, 0x0648, 0x0649, 0x0671, 0x0698, 0x06c0, 0x06d2,
]);
const NON_JOINING = new Set([0x0621, 0x200c]);
const JOIN_CAUSING = new Set([0x0640, 0x200d]);

type JoiningType =
  'dual' | 'right' | 'non' | 'causing' | 'transparent' | 'other';

function isTransparent(code: number): boolean {
  return (
    (code >= 0x0610 && code <= 0x061a) ||
    (code >= 0x064b && code <= 0x065f) ||
    code === 0x0670 ||
    (code >= 0x06d6 && code <= 0x06dc) ||
    (code >= 0x06df && code <= 0x06e4) ||
    (code >= 0x06e7 && code <= 0x06e8) ||
    (code >= 0x06ea && code <= 0x06ed)
  );
}

function joiningType(code: number): JoiningType {
  if (isTransparent(code)) return 'transparent';
  if (NON_JOINING.has(code)) return 'non';
  if (JOIN_CAUSING.has(code)) return 'causing';
  if (RIGHT_JOINING.has(code)) return 'right';
  if (LETTER_FORMS[code]) return 'dual';
  return 'other';
}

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
  return LETTER_FORMS[code] ?? null;
}

/** Nearest non-transparent neighbour's joining type, or null at a boundary. */
function neighborJoiningType(
  chars: string[],
  from: number,
  step: 1 | -1,
): JoiningType | null {
  for (let i = from + step; i >= 0 && i < chars.length; i += step) {
    const type = joiningType(chars[i].codePointAt(0) as number);
    if (type !== 'transparent') return type;
  }
  return null;
}

function joinsFromPrevious(index: number, chars: string[]): boolean {
  const type = joiningType(chars[index].codePointAt(0) as number);
  if (type !== 'dual' && type !== 'right') return false;
  const prev = neighborJoiningType(chars, index, -1);
  return prev === 'dual' || prev === 'causing';
}

function joinsToNext(index: number, chars: string[]): boolean {
  const type = joiningType(chars[index].codePointAt(0) as number);
  if (type !== 'dual' && type !== 'causing') return false;
  const next = neighborJoiningType(chars, index, 1);
  return next === 'dual' || next === 'right' || next === 'causing';
}

function formFor(index: number, chars: string[]): Form {
  const fromPrev = joinsFromPrevious(index, chars);
  const toNext = joinsToNext(index, chars);
  if (fromPrev && toNext) return 'medial';
  if (fromPrev) return 'final';
  if (toNext) return 'initial';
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

    // Mandatory lam-alef ligature: the pair is one glyph, final when the
    // lam itself is joined from the previous letter, isolated otherwise.
    if (code === 0x0644 && index + 1 < chars.length) {
      const ligature = LAM_ALEF[chars[index + 1].codePointAt(0) as number];
      if (ligature) {
        out.push(
          String.fromCodePoint(
            ligature[joinsFromPrevious(index, chars) ? 1 : 0],
          ),
        );
        index += 1;
        continue;
      }
    }

    const forms = isRtlChar(chars[index]) ? formsFor(code) : null;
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
 * Reverse a shaped run into glyph (visual) order. Reversal works on
 * clusters — a base glyph plus its transparent combining marks — so a mark
 * is still drawn immediately after the glyph it belongs to.
 */
function reverseShapedRun(shaped: string): string {
  const clusters: string[] = [];
  for (const char of Array.from(shaped)) {
    const code = char.codePointAt(0) as number;
    if (isTransparent(code) && clusters.length) {
      clusters[clusters.length - 1] += char;
    } else {
      clusters.push(char);
    }
  }
  return clusters.reverse().join('');
}

/**
 * Full pipeline for one logical-order string → the sequence to draw.
 * RTL runs are shaped and reversed; LTR runs pass through untouched.
 */
export function prepareForPdf(
  input: string,
  options: { latinizeDigits?: boolean } = {},
): VisualRun[] {
  const source =
    options.latinizeDigits === false ? input : toLatinDigits(input);
  const runs = splitRuns(source);
  const visual: VisualRun[] = [];

  for (const run of runs) {
    if (run.direction === 'rtl') {
      visual.push({
        direction: 'rtl',
        text: reverseShapedRun(shapeArabicRun(run.text)),
      });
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
