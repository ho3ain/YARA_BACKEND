/**
 * CSV assembly for a personal-data export.
 *
 * Three things clients keep getting wrong, fixed here:
 *   - a UTF-8 BOM, because Excel otherwise reads Persian as mojibake — this file
 *     is meant to be opened, not just delivered;
 *   - RFC 4180 quoting, including the leading-`=`/`+`/`-`/`@` guard, so a note
 *     typed by a user cannot become a formula in the recipient's spreadsheet;
 *   - one section per table with a stable column order, so the file is readable
 *     by a human and diffable between exports.
 *
 * Timestamps are emitted in ISO-8601 UTC. The *display* zone is a user
 * preference and applying it here would make the file disagree with itself;
 * the account's own `timezone` is included in the profile section instead.
 */

const NEEDS_QUOTES = /[",\r\n]/;
const FORMULA_START = /^[=+\-@]/;

function cell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text: string;
  if (value instanceof Date) text = value.toISOString();
  else if (typeof value === 'object') text = JSON.stringify(value);
  else text = String(value);

  // Neutralise spreadsheet formula injection before quoting.
  if (FORMULA_START.test(text)) text = `'${text}`;

  return NEEDS_QUOTES.test(text) || text.startsWith(' ') || text.endsWith(' ')
    ? `"${text.replace(/"/g, '""')}"`
    : text;
}

export type CsvSection = {
  table: string;
  /** Union of keys, ordered: the caller passes a stable list. */
  columns: string[];
  rows: Array<Record<string, unknown>>;
};

export function buildCsv(
  sections: CsvSection[],
  meta: Record<string, string>,
): string {
  const lines: string[] = [];

  for (const [key, value] of Object.entries(meta)) {
    lines.push(`# ${key},${cell(value)}`);
  }

  for (const section of sections) {
    lines.push('');
    lines.push(`# table=${section.table},rows=${section.rows.length}`);
    lines.push(section.columns.map(cell).join(','));
    for (const row of section.rows) {
      lines.push(section.columns.map((column) => cell(row[column])).join(','));
    }
  }

  return `\ufeff${lines.join('\r\n')}\r\n`;
}
