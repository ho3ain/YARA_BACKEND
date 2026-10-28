import {
  escapeMedicationSearchPattern,
  MEDICATION_SEARCH_TRANSLATE_FROM,
  MEDICATION_SEARCH_TRANSLATE_TO,
  normalizeMedicationSearchText,
  normalizedMedicationSearchSql,
  tokenizeMedicationSearchText,
} from './medicationCatalogSearch';

describe('medication catalog search normalization', () => {
  it('equates Persian and Arabic keyboard variants', () => {
    expect(normalizeMedicationSearchText('سيكلوسپورين')).toBe('سیکلوسپورین');
    expect(normalizeMedicationSearchText('آتورواستاتين')).toBe('اتورواستاتین');
    expect(normalizeMedicationSearchText('آتورواستاتین')).toBe('اتورواستاتین');
  });

  it('treats ZWNJ, NBSP and repeated whitespace as one space', () => {
    expect(normalizeMedicationSearchText('متیل\u200Cپردنیزولون  استات')).toBe(
      'متیل پردنیزولون استات',
    );
    expect(normalizeMedicationSearchText('متیل\u00A0پردنیزولون')).toBe(
      'متیل پردنیزولون',
    );
  });

  it('normalizes Latin case and Persian/Arabic-Indic digits for strength tokens', () => {
    expect(normalizeMedicationSearchText('METFORMIN ۵۰۰')).toBe(
      'metformin 500',
    );
    expect(normalizeMedicationSearchText('METFORMIN ٥٠٠')).toBe(
      'metformin 500',
    );
  });

  it('removes vowel marks and tatweel', () => {
    expect(normalizeMedicationSearchText('مِتـفورمین')).toBe('متفورمین');
  });

  it('tokenizes and caps a search query', () => {
    expect(tokenizeMedicationSearchText('a b c d e f g h i')).toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
      'f',
      'g',
      'h',
    ]);
  });

  it('escapes LIKE wildcards from user input', () => {
    expect(escapeMedicationSearchPattern('50%_mg\\')).toBe('50\\%\\_mg\\\\');
  });

  it('keeps the SQL translate mapping aligned with the TypeScript replacements', () => {
    const fromCharacters = [...MEDICATION_SEARCH_TRANSLATE_FROM];
    expect(new Set(fromCharacters).size).toBe(fromCharacters.length);
    // Deleted characters are exactly the from-characters without a target:
    // tatweel, eight vowel marks, superscript alef and three bidi marks.
    expect(
      fromCharacters.length - [...MEDICATION_SEARCH_TRANSLATE_TO].length,
    ).toBe(13);
    expect(normalizedMedicationSearchSql('m.name')).toContain(
      'translate(lower(coalesce(m.name',
    );
  });
});
