import {
  MAX_PERSIAN_SEARCH_TOKENS,
  PERSIAN_SEARCH_TRANSLATE_FROM,
  PERSIAN_SEARCH_TRANSLATE_TO,
  escapePersianSearchPattern,
  normalizePersianSearchText,
  normalizedPersianSearchSql,
  tokenizePersianSearchText,
} from '../../../common/search/persian-search-normalization';

/**
 * Medication catalog names for the shared Persian/Arabic-script search
 * normalization. The implementation lives in
 * `common/search/persian-search-normalization` so medication and symptom
 * catalogs cannot drift into different Persian/English search semantics.
 */
export const MEDICATION_SEARCH_TRANSLATE_FROM = PERSIAN_SEARCH_TRANSLATE_FROM;

export const MEDICATION_SEARCH_TRANSLATE_TO = PERSIAN_SEARCH_TRANSLATE_TO;

export const MEDICATION_SEARCH_TRANSLATE_PARAMETERS = {
  medicationSearchTranslateFrom: MEDICATION_SEARCH_TRANSLATE_FROM,
  medicationSearchTranslateTo: MEDICATION_SEARCH_TRANSLATE_TO,
} as const;

export const MAX_MEDICATION_SEARCH_TOKENS = MAX_PERSIAN_SEARCH_TOKENS;

export function normalizeMedicationSearchText(
  value: string | null | undefined,
): string {
  return normalizePersianSearchText(value);
}

export function tokenizeMedicationSearchText(
  normalizedValue: string,
): string[] {
  return tokenizePersianSearchText(normalizedValue);
}

export function escapeMedicationSearchPattern(value: string): string {
  return escapePersianSearchPattern(value);
}

export function normalizedMedicationSearchSql(column: string): string {
  return normalizedPersianSearchSql(column, 'medicationSearch');
}
