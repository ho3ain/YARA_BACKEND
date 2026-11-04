import { buildCsv, type CsvSection } from './csvBuilder.service';

/**
 * The CSV the user receives must open correctly in a spreadsheet and must not
 * turn a field the user typed into an executable formula. Both are properties of
 * the writer, not of the data, so they are tested here without a database.
 */
describe('buildCsv (personal-data export)', () => {
  const section: CsvSection = {
    table: 'medication.medication_intake_logs',
    columns: ['note', 'taken_at', 'dose'],
    rows: [
      {
        note: 'با غذا',
        taken_at: new Date('2026-09-01T06:30:00.000Z'),
        dose: 1,
      },
      { note: 'has, comma and "quote"', taken_at: null, dose: 2.5 },
      { note: '=HYPERLINK("http://evil")', taken_at: undefined, dose: 0 },
    ],
  };

  const out = buildCsv([section], { product: 'YARA', rows: '3' });
  // The BOM is part of the file (it is what makes Excel read Persian); strip it
  // once here so the structural assertions below read naturally.
  const lines = out.replace(/^\uFEFF/, '').split('\r\n');

  it('starts with a UTF-8 BOM so Excel reads Persian instead of mojibake', () => {
    expect(out.charCodeAt(0)).toBe(0xfeff);
  });

  it('emits CRLF line endings and one header line per section', () => {
    expect(out).toContain('\r\n');
    expect(lines).toContain('# table=medication.medication_intake_logs,rows=3');
    expect(lines).toContain('note,taken_at,dose');
  });

  it('quotes fields containing commas or quotes, doubling the quotes', () => {
    expect(lines).toContain('"has, comma and ""quote""",,2.5');
  });

  it('writes dates as ISO-8601 UTC and leaves null/undefined as empty cells', () => {
    expect(lines).toContain('با غذا,2026-09-01T06:30:00.000Z,1');
    expect(
      lines.some(
        (line) => line.endsWith(',,' + '2.5') || line.includes(',,2.5'),
      ),
    ).toBe(true);
  });

  it('neutralises spreadsheet formula injection with a leading apostrophe', () => {
    const guard = lines.find((line) => line.includes('HYPERLINK'));
    expect(guard).toBeDefined();
    expect(guard).toContain("'=HYPERLINK");
  });

  it('keeps the meta block above the data, so the file explains itself', () => {
    expect(lines[0]).toBe('# product,YARA');
    expect(lines[1]).toBe('# rows,3');
  });
});
