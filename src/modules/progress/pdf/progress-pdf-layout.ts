/**
 * The Progress PDF is rendered from a small, serializable layout model rather
 * than being drawn directly by the export service.
 *
 * Two reasons:
 *  1. the layout is where all the domain decisions live (which months, which
 *     sections, what a "late" dose looks like) — it can be asserted in tests
 *     without producing bytes;
 *  2. the renderer stays a dumb, replaceable drawing component.
 */

export interface PdfLayoutMeta {
  title: string;
  subtitle: string;
  person_name: string;
  period_label: string;
  timezone: string;
  generated_at: string;
  footer: string;
}

export type PdfElement =
  | { kind: 'section'; title: string; note?: string }
  | {
      kind: 'stats';
      columns: Array<{ label: string; value: string; tone?: Tone }>;
    }
  | {
      kind: 'table';
      /** Visual order (right-to-left when `dir` is rtl). */
      columns: Array<{ key: string; label: string; width: number }>;
      rows: Array<Record<string, string>>;
      dir: 'rtl' | 'ltr';
      empty_message?: string;
    }
  | {
      kind: 'bars';
      title: string;
      unit?: string;
      items: Array<{ label: string; value: number }>;
    }
  | {
      kind: 'trend';
      title: string;
      unit?: string;
      series: Array<{
        label: string;
        points: Array<{ day_key: string; value: number | null }>;
      }>;
      reference?: { label: string; min: number; max: number } | null;
      empty_message?: string;
    }
  | { kind: 'paragraph'; text: string };

export type Tone = 'neutral' | 'positive' | 'warning' | 'danger' | 'info';

export interface PdfLayout {
  meta: PdfLayoutMeta;
  elements: PdfElement[];
}

export function countRenderedEvents(layout: PdfLayout): number {
  let count = 0;
  for (const element of layout.elements) {
    if (element.kind === 'table') count += element.rows.length;
    if (element.kind === 'bars') {
      count += element.items.reduce((sum, item) => sum + (item.value || 0), 0);
    }
    if (element.kind === 'trend') {
      count += element.series.reduce(
        (sum, series) =>
          sum + series.points.filter((point) => point.value !== null).length,
        0,
      );
    }
  }
  return count;
}
