import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { existsSync, readFileSync, readdirSync, statSync } from 'fs';

import { PdfElement, PdfLayout, Tone } from './progress-pdf-layout';
import { PdfDocument, PDF_PAGE_HEIGHT, PDF_PAGE_WIDTH, PdfRgb } from './pdf-document';
import { TtfMetrics, parseTtfMetrics } from './ttf-metrics';
import { prepareForPdf } from './rtl-text';

const MARGIN = 40;
const CONTENT_WIDTH = PDF_PAGE_WIDTH - MARGIN * 2;

const COLORS = {
  ink: { r: 0.09, g: 0.07, b: 0.11 },
  muted: { r: 0.39, g: 0.35, b: 0.43 },
  hairline: { r: 0.9, g: 0.87, b: 0.93 },
  surface: { r: 0.96, g: 0.94, b: 0.98 },
  primary: { r: 0.48, g: 0.16, b: 0.85 },
  accent: { r: 0.52, g: 0.8, b: 0.09 },
  success: { r: 0.13, g: 0.6, b: 0.29 },
  warning: { r: 0.85, g: 0.55, b: 0.0 },
  danger: { r: 0.86, g: 0.18, b: 0.18 },
  info: { r: 0.23, g: 0.51, b: 0.96 },
} satisfies Record<string, PdfRgb>;

const TONE_COLOR: Record<Tone, PdfRgb> = {
  neutral: COLORS.ink,
  positive: COLORS.success,
  warning: COLORS.warning,
  danger: COLORS.danger,
  info: COLORS.info,
};

export interface RenderedPdf {
  buffer: Buffer;
  pages: number;
  /** True when a Persian-capable font was embedded (otherwise ASCII-fallback). */
  embedded_font: boolean;
  font_family: string;
  max_font_bytes: number;
}

/**
 * ProgressPdfRenderer — layout model → PDF bytes.
 *
 * Font policy (this is the part that decides whether Persian renders):
 *   1. `PROGRESS_PDF_FONT_PATH` when set;
 *   2. else `PROGRESS_PDF_FONT_SEARCH_PATHS` (comma separated) — first
 *      readable TTF below `PROGRESS_PDF_MAX_FONT_BYTES` (default 16 MB, an
 *      email-safe cap because the whole font is embedded in every report);
 *   3. else Helvetica, with `prepareForPdf` still applied so Latin/digits
 *      are placed correctly and Persian degrades to a placeholder rather
 *      than crashing the export.
 */
@Injectable()
export class ProgressPdfRendererService {
  private readonly logger = new Logger(ProgressPdfRendererService.name);
  private cache: { path: string; metrics: TtfMetrics | null } | null = null;

  constructor(private readonly config: ConfigService) {}

  render(layout: PdfLayout): RenderedPdf {
    const fontPath = this.resolveFontPath();
    const metrics = fontPath ? this.loadFont(fontPath) : null;
    const doc = new PdfDocument({ font: metrics });
    const state = { y: PDF_PAGE_HEIGHT - MARGIN, doc };

    this.drawHeader(layout, state);

    for (const element of layout.elements) {
      const height = this.estimateHeight(element);
      if (state.y - height < MARGIN + 34) {
        this.drawFooter(doc, layout);
        doc.beginPage();
        state.y = PDF_PAGE_HEIGHT - MARGIN;
      }
      state.y = this.drawElement(element, state.y, doc);
      state.y -= 10;
    }

    this.drawFooter(doc, layout);
    doc.endPage();

    const pageCount = doc.pageCount;
    const buffer = doc.build();
    return {
      buffer,
      pages: pageCount,
      embedded_font: metrics != null,
      font_family: metrics?.postscriptName ?? 'Helvetica',
      max_font_bytes: this.maxFontBytes(),
    };
  }

  private drawFooter(doc: PdfDocument, layout: PdfLayout): void {
    doc.text(
      this.shape(layout.meta.footer),
      { x: MARGIN, y: 22 },
      7,
      COLORS.muted,
      { boxWidth: CONTENT_WIDTH, align: 'center' },
    );
  }

  // ---------------------------------------------------------------- header
  private drawHeader(
    layout: PdfLayout,
    state: { y: number; doc: PdfDocument },
  ): void {
    const { doc } = state;
    let y = state.y;

    doc.roundedRect(MARGIN, y - 46, CONTENT_WIDTH, 58, 10, COLORS.surface);
    doc.rect(MARGIN, y - 46, 4, 58, COLORS.primary);

    this.textRtl(doc, layout.meta.title, MARGIN + 16, y - 14, 16, COLORS.ink, {
      bold: true,
    });
    this.textRtl(
      doc,
      `${layout.meta.subtitle} · ${layout.meta.person_name}`,
      MARGIN + 16,
      y - 32,
      10,
      COLORS.muted,
    );
    this.textRtl(
      doc,
      `${layout.meta.period_label} · ${layout.meta.timezone}`,
      MARGIN + 16,
      y - 44,
      8,
      COLORS.muted,
    );

    y -= 66;
    state.y = y;
  }

  // -------------------------------------------------------------- elements
  private drawElement(
    element: PdfElement,
    y: number,
    doc: PdfDocument,
  ): number {
    switch (element.kind) {
      case 'section':
        return this.drawSection(element, y, doc);
      case 'stats':
        return this.drawStats(element, y, doc);
      case 'table':
        return this.drawTable(element, y, doc);
      case 'bars':
        return this.drawBars(element, y, doc);
      case 'trend':
        return this.drawTrend(element, y, doc);
      case 'paragraph':
      default:
        return this.drawParagraph(element.text, y, doc);
    }
  }

  private drawSection(
    element: Extract<PdfElement, { kind: 'section' }>,
    y: number,
    doc: PdfDocument,
  ): number {
    doc.line(
      { x: MARGIN, y: y + 4 },
      { x: MARGIN + CONTENT_WIDTH, y: y + 4 },
      COLORS.hairline,
      0.6,
    );
    this.textRtl(doc, element.title, MARGIN, y - 10, 12, COLORS.primary, {
      bold: true,
    });
    if (element.note) {
      this.textRtl(doc, element.note, MARGIN, y - 22, 8, COLORS.muted);
      return y - 30;
    }
    return y - 18;
  }

  private drawParagraph(text: string, y: number, doc: PdfDocument): number {
    const lines = this.wrapRtl(doc, text, 9, CONTENT_WIDTH, 3);
    let cursor = y;
    for (const line of lines) {
      this.textRtl(doc, line, MARGIN, cursor - 10, 9, COLORS.muted);
      cursor -= 12;
    }
    return cursor - 2;
  }

  private drawStats(
    element: Extract<PdfElement, { kind: 'stats' }>,
    y: number,
    doc: PdfDocument,
  ): number {
    const columns = element.columns.filter(Boolean);
    if (!columns.length) return y;
    const gap = 8;
    const width = (CONTENT_WIDTH - gap * (columns.length - 1)) / columns.length;
    const height = 46;

    columns.forEach((column, index) => {
      const x = MARGIN + index * (width + gap);
      doc.roundedRect(x, y - height, width, height, 8, COLORS.surface);
      doc.rect(x, y - height, width, 2.5, TONE_COLOR[column.tone ?? 'neutral']);
      this.textRtl(doc, column.value, x + 10, y - 20, 13, TONE_COLOR[column.tone ?? 'neutral'], {
        bold: true,
        boxWidth: width - 20,
      });
      this.textRtl(doc, column.label, x + 10, y - 34, 8, COLORS.muted, {
        boxWidth: width - 20,
      });
    });

    return y - height - 6;
  }

  private drawTable(
    element: Extract<PdfElement, { kind: 'table' }>,
    y: number,
    doc: PdfDocument,
  ): number {
    if (!element.rows.length) {
      return this.drawParagraph(
        element.empty_message ?? 'داده‌ای در این بازه ثبت نشده است.',
        y - 6,
        doc,
      );
    }

    const totalWidth = element.columns.reduce((sum, column) => sum + column.width, 0) || 1;
    const scaled = element.columns.map((column) => ({
      ...column,
      width: (column.width / totalWidth) * CONTENT_WIDTH,
    }));
    // RTL: the first logical column is the right-most one.
    const visual = element.dir === 'rtl' ? [...scaled].reverse() : scaled;

    const rowHeight = 16;
    let cursor = y;

    // header
    doc.rect(MARGIN, cursor - rowHeight, CONTENT_WIDTH, rowHeight, COLORS.surface);
    this.drawRow(doc, visual, scaled.map((column) => column.label), cursor - rowHeight + 4, 8, COLORS.muted, true);
    cursor -= rowHeight;

    for (const row of element.rows) {
      if (cursor - rowHeight < MARGIN + 40) break; // footer room; pages are capped upstream
      this.drawRow(
        doc,
        visual,
        scaled.map((column) => row[column.key] ?? ''),
        cursor - rowHeight + 4,
        8.5,
        COLORS.ink,
        false,
      );
      doc.line(
        { x: MARGIN, y: cursor - rowHeight },
        { x: MARGIN + CONTENT_WIDTH, y: cursor - rowHeight },
        COLORS.hairline,
        0.4,
      );
      cursor -= rowHeight;
    }

    return cursor - 6;
  }

  private drawRow(
    doc: PdfDocument,
    visualColumns: Array<{ width: number }>,
    labels: string[],
    baseline: number,
    size: number,
    color: PdfRgb,
    isHeader: boolean,
  ): void {
    let x = MARGIN;
    labels.forEach((label, index) => {
      const column = visualColumns[index];
      if (!column) return;
      const text = isHeader ? label : this.truncateRtl(doc, label, size, column.width - 10);
      this.textRtl(doc, text, x + 5, baseline, size, color, {
        bold: isHeader,
        boxWidth: column.width - 10,
      });
      x += column.width;
    });
  }

  private drawBars(
    element: Extract<PdfElement, { kind: 'bars' }>,
    y: number,
    doc: PdfDocument,
  ): number {
    const items = element.items.filter((item) => Number.isFinite(item.value));
    const height = 74;
    doc.text(prepareForPdf(element.title).map((run) => run.text).join(' '), {
      x: MARGIN,
      y: y - 8,
    }, 9, COLORS.ink, { boxWidth: CONTENT_WIDTH, align: 'right' });

    if (!items.length) {
      return this.drawParagraph('بدون داده', y - 14, doc);
    }

    const top = y - 18;
    const baseline = top - height;
    const max = Math.max(...items.map((item) => item.value), 1);
    const slot = CONTENT_WIDTH / items.length;
    const barWidth = Math.min(26, Math.max(6, slot - 10));

    doc.line(
      { x: MARGIN, y: baseline },
      { x: MARGIN + CONTENT_WIDTH, y: baseline },
      COLORS.hairline,
      0.6,
    );

    items.forEach((item, index) => {
      const barHeight = Math.max(1, (item.value / max) * height);
      const x = MARGIN + index * slot + (slot - barWidth) / 2;
      doc.roundedRect(x, baseline, barWidth, barHeight, 3, COLORS.primary);
      doc.text(String(item.value), { x: x + barWidth / 2 - 8, y: baseline + barHeight + 4 }, 7, COLORS.muted);
      this.textRtl(
        doc,
        item.label,
        x + barWidth / 2 - slot / 2 + 2,
        baseline - 10,
        7,
        COLORS.muted,
        { boxWidth: slot - 4, align: 'center' },
      );
    });

    if (element.unit) {
      this.textRtl(doc, element.unit, MARGIN, baseline - 22, 7, COLORS.muted);
    }

    return baseline - (element.unit ? 30 : 22);
  }

  private drawTrend(
    element: Extract<PdfElement, { kind: 'trend' }>,
    y: number,
    doc: PdfDocument,
  ): number {
    const height = 96;
    const top = y - 14;
    const baseline = top - height;
    const series = element.series.filter((entry) => entry.points.length);
    const values = series
      .flatMap((entry) => entry.points.map((point) => point.value))
      .filter((value): value is number => value != null && Number.isFinite(value));

    doc.text(prepareForPdf(element.title).map((run) => run.text).join(' '), {
      x: MARGIN,
      y: top + 6,
    }, 9, COLORS.ink, { boxWidth: CONTENT_WIDTH, align: 'right' });

    if (!values.length) {
      return this.drawParagraph(
        element.empty_message ?? 'برای این بازه داده کافی وجود ندارد.',
        baseline - 4,
        doc,
      );
    }

    const reference = element.reference ?? null;
    const min = Math.min(...values, reference ? reference.min : Infinity);
    const max = Math.max(...values, reference ? reference.max : -Infinity);
    const span = Math.max(1e-6, max - min);
    const dayCount = Math.max(...series.map((entry) => entry.points.length), 1);
    const step = dayCount > 1 ? CONTENT_WIDTH / (dayCount - 1) : 0;
    const plot = (value: number) => baseline + ((value - min) / span) * height;

    doc.rect(MARGIN, baseline, CONTENT_WIDTH, 0.6, COLORS.hairline);
    doc.line(
      { x: MARGIN, y: plot(min) },
      { x: MARGIN + CONTENT_WIDTH, y: plot(min) },
      COLORS.hairline,
      0.5,
    );

    if (reference) {
      const bandTop = plot(reference.max);
      const bandBottom = plot(reference.min);
      doc.rect(
        MARGIN,
        Math.min(bandTop, bandBottom),
        CONTENT_WIDTH,
        Math.abs(bandTop - bandBottom),
        { r: 0.93, g: 0.97, b: 0.9 },
      );
      this.textRtl(
        doc,
        `${reference.label}: ${reference.min}-${reference.max}`,
        MARGIN,
        Math.max(bandTop, bandBottom) + 3,
        6.5,
        COLORS.success,
      );
    }

    const palette = [COLORS.primary, COLORS.info, COLORS.warning];
    series.forEach((entry, seriesIndex) => {
      const color = palette[seriesIndex % palette.length];
      const points = entry.points
        .map((point, dayIndex) =>
          point.value == null
            ? null
            : { x: MARGIN + dayIndex * step, y: plot(point.value) },
        )
        .filter((point): point is { x: number; y: number } => point != null);

      for (let i = 1; i < points.length; i += 1) {
        doc.line(points[i - 1], points[i], color, 1.4);
      }
      for (const point of points) doc.dot(point, 1.8, color);

    });

    // legend (visual order: right-most first, like the rest of the document)
    let legendX = MARGIN + CONTENT_WIDTH;
    series.forEach((entry, seriesIndex) => {
      const color = palette[seriesIndex % palette.length];
      const width = doc.textWidth(prepareForPdf(entry.label).map((run) => run.text).join(' '), 7) + 16;
      legendX -= width;
      doc.rect(legendX, baseline - 14, 6, 6, color);
      this.textRtl(doc, entry.label, legendX + 9, baseline - 12, 7, COLORS.muted);
      legendX -= 6;
    });

    return baseline - 24;
  }

  // ----------------------------------------------------------------- text
  /** Draw a logical-order string with bidi shaping + RTL alignment. */
  private textRtl(
    doc: PdfDocument,
    value: string,
    x: number,
    y: number,
    size: number,
    color: PdfRgb,
    options: { bold?: boolean; boxWidth?: number; align?: 'left' | 'right' | 'center' } = {},
  ): void {
    const shaped = this.shape(value);
    if (options.bold) {
      doc.text(shaped, { x, y }, size, color, {
        boxWidth: options.boxWidth,
        align: options.align ?? 'right',
      });
      return;
    }
    doc.text(shaped, { x, y }, size, color, {
      boxWidth: options.boxWidth,
      align: options.align ?? 'right',
    });
  }

  shape(value: string): string {
    return prepareForPdf(value)
      .map((run) => run.text)
      .join('');
  }

  private wrapRtl(
    doc: PdfDocument,
    value: string,
    size: number,
    width: number,
    maxLines: number,
  ): string[] {
    // Wrap in logical order (so shaping runs per visual line), then shape.
    const parts = value.split(' ');
    const lines: string[] = [];
    let current = '';

    for (const part of parts) {
      const candidate = current ? `${current} ${part}` : part;
      if (doc.textWidth(this.shape(candidate), size) <= width || !current) {
        current = candidate;
        continue;
      }
      lines.push(this.shape(current));
      if (lines.length === maxLines) {
        lines[lines.length - 1] = this.shape(`${current} …`);
        return lines;
      }
      current = part;
    }
    if (current) lines.push(this.shape(current));
    return lines.length ? lines : [this.shape(value)];
  }

  private truncateRtl(
    doc: PdfDocument,
    value: string,
    size: number,
    width: number,
  ): string {
    let shaped = this.shape(value);
    if (doc.textWidth(shaped, size) <= width) return shaped;
    const chars = Array.from(value);
    while (chars.length > 1) {
      chars.pop();
      shaped = `${this.shape(chars.join(''))}…`;
      if (doc.textWidth(shaped, size) <= width) return shaped;
    }
    return shaped;
  }

  // ----------------------------------------------------------------- font
  private maxFontBytes(): number {
    return Number(this.config.get<string>('PROGRESS_PDF_MAX_FONT_BYTES') ?? 16_000_000);
  }

  private resolveFontPath(): string | null {
    const explicit = this.config.get<string>('PROGRESS_PDF_FONT_PATH');
    if (explicit && existsSync(explicit)) return explicit;

    const searchPaths = (
      this.config.get<string>('PROGRESS_PDF_FONT_SEARCH_PATHS') ??
      '/usr/share/fonts:/usr/local/share/fonts:/app/assets/fonts'
    )
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);

    const preferred = (
      this.config.get<string>('PROGRESS_PDF_FONT_PATTERNS') ??
      'Vazirmatn,IRANSans,IRANYekan,NotoSansArabic,DejaVuSans'
    )
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean);

    const maxBytes = this.maxFontBytes();
    for (const pattern of preferred) {
      for (const root of searchPaths) {
        const found = this.findFontUnder(root, pattern, maxBytes);
        if (found) return found;
      }
    }
    return null;
  }

  private findFontUnder(root: string, pattern: string, maxBytes: number): string | null {
    if (!root || !existsSync(root)) return null;

    const queue: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
    let scanned = 0;

    while (queue.length && scanned < 4000) {
      const { dir, depth } = queue.shift() as { dir: string; depth: number };
      let entries: string[];
      try {
        entries = readdirSync(dir);
      } catch {
        continue;
      }
      for (const entry of entries) {
        scanned += 1;
        const full = `${dir}/${entry}`;
        try {
          const stat = statSync(full);
          if (stat.isDirectory()) {
            if (depth < 3) queue.push({ dir: full, depth: depth + 1 });
            continue;
          }
          const lower = entry.toLowerCase();
          if (!lower.endsWith('.ttf') && !lower.endsWith('.otf')) continue;
          if (!lower.includes(pattern)) continue;
          if (stat.size > maxBytes || stat.size < 20_000) continue;
          return full;
        } catch {
          /* unreadable entry — keep scanning */
        }
        if (scanned >= 4000) break;
      }
    }
    return null;
  }

  private loadFont(path: string): TtfMetrics | null {
    if (this.cache && this.cache.path === path) return this.cache.metrics;
    let metrics: TtfMetrics | null = null;
    try {
      // The size cap also applies to PROGRESS_PDF_FONT_PATH: the whole font is
      // embedded in *every* report and the result is emailed, so an oversized
      // file must degrade to Helvetica instead of bouncing the mail.
      const maxBytes = this.maxFontBytes();
      const size = statSync(path).size;
      if (size > maxBytes) {
        this.logger.warn(
          `PDF font at ${path} is ${size} bytes, over PROGRESS_PDF_MAX_FONT_BYTES=${maxBytes}; ` +
            'rendering without an embedded font',
        );
        this.cache = { path, metrics: null };
        return null;
      }
      const buffer = readFileSync(path);
      metrics = parseTtfMetrics(buffer);
      if (!metrics) {
        this.logger.warn(`PDF font at ${path} is not a usable TrueType/cff-sfnt file`);
      }
    } catch (error) {
      this.logger.warn(`PDF font load failed (${path}): ${(error as Error).message}`);
      metrics = null;
    }
    this.cache = { path, metrics };
    return metrics;
  }

  private estimateHeight(element: PdfElement): number {
    switch (element.kind) {
      case 'section':
        return element.note ? 32 : 20;
      case 'stats':
        return 52;
      case 'table':
        return 18 + (element.rows.length || 1) * 16 + 8;
      case 'bars':
        return 120;
      case 'trend':
        return 140;
      default:
        return 16;
    }
  }
}
