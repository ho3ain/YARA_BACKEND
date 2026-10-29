/**
 * Persian/Arabic-script catalog search normalization.
 *
 * PostgreSQL ILIKE handles Latin case, but it does not equate the Arabic-
 * script variants produced by different Persian/Arabic keyboards. The same
 * mapping is therefore applied to the query in TypeScript and to catalog
 * columns in SQL:
 *
 * - Arabic yeh/alef-maksura/yeh-hamza -> Persian yeh
 * - Arabic kaf -> Persian keheh
 * - teh-marbuta and heh-with-yeh -> heh
 * - decorated alefs -> alef; waw-hamza -> waw
 * - ZWNJ/ZWJ/NBSP -> a normal space
 * - Arabic-Indic and Persian digits -> ASCII digits
 * - tatweel, vowel marks and bidi marks are removed
 *
 * This is search equivalence only; stored catalog names are never rewritten.
 */

type CharacterReplacement = readonly [string, string];

const CHARACTER_REPLACEMENTS: CharacterReplacement[] = [
  ['\u064A', '\u06CC'], // ي -> ی
  ['\u0649', '\u06CC'], // ى -> ی
  ['\u0626', '\u06CC'], // ئ -> ی
  ['\u0643', '\u06A9'], // ك -> ک
  ['\u0629', '\u0647'], // ة -> ه
  ['\u06C0', '\u0647'], // ۀ -> ه
  ['\u0622', '\u0627'], // آ -> ا
  ['\u0623', '\u0627'], // أ -> ا
  ['\u0625', '\u0627'], // إ -> ا
  ['\u0671', '\u0627'], // ٱ -> ا
  ['\u0624', '\u0648'], // ؤ -> و
  ['\u200C', ' '], // zero-width non-joiner
  ['\u200D', ' '], // zero-width joiner
  ['\u00A0', ' '], // non-breaking space
];

for (let digit = 0; digit <= 9; digit += 1) {
  CHARACTER_REPLACEMENTS.push([
    String.fromCharCode(0x0660 + digit), // Arabic-Indic digits
    String(digit),
  ]);
  CHARACTER_REPLACEMENTS.push([
    String.fromCharCode(0x06f0 + digit), // Persian digits
    String(digit),
  ]);
}

const DELETED_CHARACTERS = [
  '\u0640', // tatweel
  ...Array.from({ length: 8 }, (_, index) =>
    String.fromCharCode(0x064b + index),
  ), // Arabic vowel marks
  '\u0670', // superscript alef
  '\u061C', // Arabic letter mark
  '\u200E', // left-to-right mark
  '\u200F', // right-to-left mark
];

export const PERSIAN_SEARCH_TRANSLATE_FROM = [
  ...CHARACTER_REPLACEMENTS.map(([from]) => from),
  ...DELETED_CHARACTERS,
].join('');

export const PERSIAN_SEARCH_TRANSLATE_TO = CHARACTER_REPLACEMENTS.map(
  ([, to]) => to,
).join('');

export function persianSearchTranslateParameters(
  parameterPrefix = 'persianSearch',
): Record<string, string> {
  return {
    [`${parameterPrefix}TranslateFrom`]: PERSIAN_SEARCH_TRANSLATE_FROM,
    [`${parameterPrefix}TranslateTo`]: PERSIAN_SEARCH_TRANSLATE_TO,
  };
}

const REPLACEMENT_MAP = new Map<string, string>(CHARACTER_REPLACEMENTS);
const DELETED_CHARACTER_SET = new Set(DELETED_CHARACTERS);

export const MAX_PERSIAN_SEARCH_TOKENS = 8;

export function normalizePersianSearchText(
  value: string | null | undefined,
): string {
  if (!value) return '';

  let normalized = '';
  for (const character of value) {
    if (DELETED_CHARACTER_SET.has(character)) continue;
    normalized += REPLACEMENT_MAP.get(character) ?? character;
  }

  return normalized.toLowerCase().replace(/\s+/g, ' ').trim();
}

export function tokenizePersianSearchText(normalizedValue: string): string[] {
  return normalizedValue
    .split(' ')
    .filter(Boolean)
    .slice(0, MAX_PERSIAN_SEARCH_TOKENS);
}

/** Escape a user value for PostgreSQL LIKE/ILIKE with `ESCAPE '\'`. */
export function escapePersianSearchPattern(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

/**
 * SQL expression mirroring normalizePersianSearchText for one column.
 * `column` must always be an internal, fixed QueryBuilder column expression.
 */
export function normalizedPersianSearchSql(
  column: string,
  parameterPrefix = 'persianSearch',
): string {
  return `trim(regexp_replace(translate(lower(coalesce(${column}, '')), :${parameterPrefix}TranslateFrom, :${parameterPrefix}TranslateTo), '\\s+', ' ', 'g'))`;
}
