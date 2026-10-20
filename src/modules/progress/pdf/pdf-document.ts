import * as zlib from 'zlib';

import { TtfMetrics } from './ttf-metrics';

/**
 * PdfDocument — a deliberately small PDF writer for the progress report.
 *
 * Two font modes:
 *   - `/F0` Helvetica (WinAnsi): always available, ASCII/Latin1 only. Used as
 *     the fallback when no Persian-capable TTF is deployed, so the export
 *     still produces a valid report instead of failing.
 *   - `/F1` Type0/CIDFontType2 with an embedded TrueType font and Identity-H
 *     glyph indices — this is what renders shaped Persian (presentation
 *     forms) correctly, since PDF has no text-shaping engine of its own.
 *
 * Why not a PDF library: the generator must run inside this service without
 * native deps or a headless browser, embed a font, and stay unit-testable on
 * a machine that may have no font installed. A writer with a narrow feature
 * set is a smaller liability than an unpinned renderer.
 */

export interface PdfPoint {
  x: number;
  y: number;
}

export interface PdfRgb {
  r: number;
  g: number;
  b: number;
}

export const PDF_PAGE_WIDTH = 595.28; // A4 portrait
export const PDF_PAGE_HEIGHT = 841.89;

/** Helvetica widths (units/1000) for the printable ASCII range. */
const HELVETICA_WIDTHS: Record<string, number> = (() => {
  const base: Record<string, number> = {
    ' ': 278, '!': 278, '"': 355, '#': 556, '$': 556, '%': 889, '&': 667,
    "'": 191, '(': 333, ')': 333, '*': 389, '+': 584, ',': 278, '-': 333,
    '.': 278, '/': 278, ':': 278, ';': 278, '<': 584, '=': 584, '>': 584,
    '?': 556, '@': 1015, '[': 278, '\\': 278, ']': 278, '^': 469, _: 556,
    '`': 333, '{': 334, '|': 260, '}': 334, '~': 584,
  };
  for (let code = 48; code <= 57; code += 1) {
    base[String.fromCharCode(code)] = 556;
  }
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((char, index) => {
    base[char] = [
      667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722,
      778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 722, 611,
    ][index];
  });
  'abcdefghijklmnopqrstuvwxyz'.split('').forEach((char, index) => {
    base[char] = [
      556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556,
      556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500,
    ][index];
  });
  return base;
})();

interface PendingObject {
  /** Builder resolved lazily so objects can reference ids assigned later. */
  build: (idOf: (token: string) => number) => string | Buffer;
}

export class PdfDocument {
  readonly pageWidth = PDF_PAGE_WIDTH;
  readonly pageHeight = PDF_PAGE_HEIGHT;

  private readonly pages: string[] = [];
  private current: string[] = [];
  /** True once `endPage()` has flushed the page that was being written. */
  private pageFlushed = false;
  private readonly font: TtfMetrics | null;

  constructor(options: { font?: TtfMetrics | null } = {}) {
    this.font = options.font ?? null;
  }

  get hasEmbeddedFont(): boolean {
    return this.font != null;
  }

  /** Start a new page (no-op while the current page is still empty). */
  beginPage(): void {
    this.flushPage();
    this.pageFlushed = false;
  }

  /** Flush the last page so `build()` captures it. */
  endPage(): void {
    this.flushPage();
    this.pageFlushed = true;
  }

  /**
   * Total pages, including the one still being written.
   *
   * `+1` is only correct while the current page holds content; after
   * `endPage()` the page list already contains everything, so reporting
   * `pages.length + 1` there overcounted every exported report by one.
   */
  get pageCount(): number {
    const openPage = this.current.length > 0 || !this.pageFlushed;
    return this.pages.length + (openPage ? 1 : 0);
  }

  private flushPage(): void {
    if (this.current.length) {
      this.pages.push(this.current.join('\n'));
      this.current = [];
    }
  }

  fill(color: PdfRgb): string {
    return `${chan(color.r)} ${chan(color.g)} ${chan(color.b)} rg`;
  }

  strokeColor(color: PdfRgb): string {
    return `${chan(color.r)} ${chan(color.g)} ${chan(color.b)} RG`;
  }

  rect(x: number, y: number, width: number, height: number, color: PdfRgb): void {
    this.push(`${this.fill(color)}\n${num(x)} ${num(y)} ${num(width)} ${num(height)} re f`);
  }

  roundedRect(
    x: number,
    y: number,
    width: number,
    height: number,
    radius: number,
    color: PdfRgb,
  ): void {
    const r = Math.max(0, Math.min(radius, width / 2, height / 2));
    const k = 0.5523 * r;
    const ops = [
      `${num(x + r)} ${num(y)} m`,
      `${num(x + width - r)} ${num(y)} l`,
      `${num(x + width - r + k)} ${num(y)} ${num(x + width)} ${num(y + r - k)} ${num(x + width)} ${num(y + r)} c`,
      `${num(x + width)} ${num(y + height - r)} l`,
      `${num(x + width)} ${num(y + height - r + k)} ${num(x + width - r + k)} ${num(y + height)} ${num(x + width - r)} ${num(y + height)} c`,
      `${num(x + r)} ${num(y + height)} l`,
      `${num(x + r - k)} ${num(y + height)} ${num(x)} ${num(y + height - r + k)} ${num(x)} ${num(y + height - r)} c`,
      `${num(x)} ${num(y + r)} l`,
      `${num(x)} ${num(y + r - k)} ${num(x + r - k)} ${num(y)} ${num(x + r)} ${num(y)} c`,
      'h f',
    ];
    this.push(`${this.fill(color)}\n${ops.join('\n')}`);
  }

  line(
    from: PdfPoint,
    to: PdfPoint,
    color: PdfRgb,
    width = 1,
    dash: number[] = [],
  ): void {
    this.push(
      [
        this.strokeColor(color),
        `${num(width)} w`,
        `[${dash.map(num).join(' ')}] 0 d`,
        `${num(from.x)} ${num(from.y)} m ${num(to.x)} ${num(to.y)} l S`,
        '[] 0 d',
      ].join('\n'),
    );
  }

  /** Filled circle (used for chart markers and status dots). */
  dot(center: PdfPoint, radius: number, color: PdfRgb): void {
    const k = 0.5523 * radius;
    const { x, y } = center;
    this.push(
      `${this.fill(color)}\n${[
        `${num(x - radius)} ${num(y)} m`,
        `${num(x - radius)} ${num(y + k)} ${num(x - k)} ${num(y + radius)} ${num(x)} ${num(y + radius)} c`,
        `${num(x + k)} ${num(y + radius)} ${num(x + radius)} ${num(y + k)} ${num(x + radius)} ${num(y)} c`,
        `${num(x + radius)} ${num(y - k)} ${num(x + k)} ${num(y - radius)} ${num(x)} ${num(y - radius)} c`,
        `${num(x - k)} ${num(y - radius)} ${num(x - radius)} ${num(y - k)} ${num(x - radius)} ${num(y)} c`,
        'h f',
      ].join('\n')}`,
    );
  }

  /** Width in points of a string in the active font. */
  textWidth(text: string, size: number): number {
    const chars = Array.from(text);
    if (!this.font) {
      const units = chars.reduce(
        (sum, char) => sum + (HELVETICA_WIDTHS[char] ?? 556),
        0,
      );
      return (units / 1000) * size;
    }
    let total = 0;
    for (const char of chars) {
      const code = char.codePointAt(0) as number;
      const glyph = this.font.cmap.get(code);
      total += glyph == null ? 0 : this.font.advances[glyph] ?? 0;
    }
    return (total / this.font.unitsPerEm) * size;
  }

  text(
    value: string,
    at: PdfPoint,
    size: number,
    color: PdfRgb,
    options: { align?: 'left' | 'right' | 'center'; boxWidth?: number } = {},
  ): void {
    const measured = this.textWidth(value, size);
    let x = at.x;
    if (options.boxWidth && options.align === 'right') {
      x = at.x + Math.max(0, options.boxWidth - measured);
    } else if (options.boxWidth && options.align === 'center') {
      x = at.x + (options.boxWidth - measured) / 2;
    }

    this.push(
      [
        'BT',
        `/${this.font ? 'F1' : 'F0'} ${num(size)} Tf`,
        this.fill(color),
        `1 0 0 1 ${num(x)} ${num(at.y)} Tm`,
        this.showText(value),
        'ET',
      ].join('\n'),
    );
  }

  /** Wrap to a width, with an ellipsis on the last allowed line. */
  wrap(value: string, size: number, maxWidth: number, maxLines = 1): string[] {
    const words = value.split(/\s+/).filter(Boolean);
    if (!words.length) return [];

    const lines: string[] = [];
    let current = words.shift() as string;

    for (let index = 0; index < words.length; index += 1) {
      const word = words[index];
      const candidate = `${current} ${word}`;
      if (this.textWidth(candidate, size) <= maxWidth) {
        current = candidate;
        continue;
      }
      lines.push(current);
      if (lines.length === maxLines) {
        const rest = [word, ...words.slice(index + 1)].join(' ');
        lines[lines.length - 1] = this.ellipsize(`${current} ${rest}`, size, maxWidth);
        return lines;
      }
      current = word;
    }
    lines.push(current);
    return lines.slice(0, Math.max(1, maxLines));
  }

  private ellipsize(text: string, size: number, maxWidth: number): string {
    let value = text;
    while (
      value.length > 1 &&
      this.textWidth(`${value}...`, size) > maxWidth
    ) {
      value = value.slice(0, -1);
    }
    return value === text ? text : `${value}...`;
  }

  private showText(text: string): string {
    if (!this.font) {
      return `(${escapePdf(toWinAnsi(text))}) Tj`;
    }
    const hex = Array.from(text)
      .map((char) => {
        const code = char.codePointAt(0) as number;
        const glyph = this.font?.cmap.get(code);
        return (glyph ?? 0).toString(16).padStart(4, '0');
      })
      .join('');
    return `<${hex}> Tj`;
  }

  private push(operation: string): void {
    this.current.push(operation);
  }

  build(): Buffer {
    this.flushPage();
    if (!this.pages.length) {
      // An empty document still needs one page object, otherwise /Pages would
      // point at a Kids array that references nothing.
      this.pages.push('');
      this.pageFlushed = true;
    }

    const objects: PendingObject[] = [];
    const tokens = new Map<string, number>();
    const addObject = (
      token: string,
      build: (idOf: (reference: string) => number) => string | Buffer,
    ): number => {
      objects.push({ build });
      const id = objects.length;
      if (token) tokens.set(token, id);
      return id;
    };
    const idOf = (reference: string): number => {
      const id = tokens.get(reference);
      if (!id) throw new Error(`Unknown PDF object reference: ${reference}`);
      return id;
    };

    const pagesId = addObject('pages', () => ''); // patched after kids are known
    const resourcesToken = this.font ? 'font-type0' : 'font-base';

    this.pages.forEach((content, index) => {
      addObject(`stream-${index}`, () => {
        const compressed = zlib.deflateSync(Buffer.from(content, 'latin1'));
        return Buffer.concat([
          Buffer.from(`<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'),
          compressed,
          Buffer.from('\nendstream', 'latin1'),
        ]);
      });
      addObject(`page-${index}`, (resolve) =>
        `<< /Type /Page /Parent ${resolve('pages')} 0 R ` +
        `/MediaBox [0 0 ${num(PDF_PAGE_WIDTH)} ${num(PDF_PAGE_HEIGHT)}] ` +
        `/Resources << /ProcSet [/PDF /Text /Vector] /Font << /F0 ${resolve('font-base')} 0 R` +
        (this.font ? ` /F1 ${resolve(resourcesToken)} 0 R` : '') +
        ` >> >> /Contents ${resolve(`stream-${index}`)} 0 R >>`,
      );
    });

    // --- fonts -------------------------------------------------------------
    addObject('font-base', () =>
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    );

    if (this.font) {
      const metrics = this.font;
      addObject('font-file', () => {
        const raw = metrics.raw;
        const compressed = zlib.deflateSync(raw);
        return Buffer.concat([
          Buffer.from(
            `<< /Length ${compressed.length} /Length1 ${raw.length} /Filter /FlateDecode >>\nstream\n`,
            'latin1',
          ),
          compressed,
          Buffer.from('\nendstream', 'latin1'),
        ]);
      });
      addObject('font-descriptor', (resolve) =>
        `<< /Type /FontDescriptor /FontName /${sanitizeName(metrics.postscriptName)} ` +
        `/Flags 4 /FontBBox [-${Math.round(metrics.unitsPerEm / 5)} -${Math.round(
          metrics.unitsPerEm / 3,
        )} ${Math.round((metrics.unitsPerEm * 6) / 5)} ${Math.round(
          (metrics.unitsPerEm * 4) / 3,
        )}] ` +
        `/ItalicAngle 0 /Ascent ${metrics.ascender} /Descent ${metrics.descender} ` +
        `/CapHeight ${metrics.ascender} /StemV 80 /StemH 80 ` +
        `/FontFile2 ${resolve('font-file')} 0 R >>`,
      );
      addObject('font-cid', (resolve) =>
        `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${sanitizeName(
          metrics.postscriptName,
        )} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> ` +
        // showText emits raw glyph ids, so CID→GID must be the identity map.
        // Without it, some viewers re-map our GIDs through the font cmap a
        // second time and draw entirely different letters.
        `/FontDescriptor ${resolve('font-descriptor')} 0 R /DW 1000 /CIDToGIDMap /Identity /W ${buildWArray(metrics)} >>`,
      );
      addObject('font-tounicode', () =>
        Buffer.concat([
          Buffer.from(
            `<< /Length ${TOUNICODE_CMAP.length} >>\nstream\n${TOUNICODE_CMAP}\nendstream`,
            'latin1',
          ),
        ]),
      );
      addObject('font-type0', (resolve) =>
        `<< /Type /Font /Subtype /Type0 /BaseFont /${sanitizeName(
          metrics.postscriptName,
        )} /Encoding /Identity-H /DescendantFonts [${resolve('font-cid')} 0 R] ` +
        `/ToUnicode ${resolve('font-tounicode')} 0 R >>`,
      );
    }

    const kids = this.pages.map((_, index) => `${idOf(`page-${index}`)} 0 R`).join(' ');
    objects[pagesId - 1] = {
      build: () => `<< /Type /Pages /Count ${this.pages.length} /Kids [${kids}] >>`,
    };

    addObject('catalog', () => `<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
    addObject('info', () =>
      `<< /Producer (Salamat Health) /Title (Health Progress Report) /CreationDate (D:${pdfDate()}) >>`,
    );

    // --- serialize ---------------------------------------------------------
    const chunks: Buffer[] = [Buffer.from('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
    let position = chunks[0].length;
    const offsets: number[] = [];

    objects.forEach((object, index) => {
      const body = object.build(idOf);
      const buffer = Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1');
      const header = Buffer.from(`${index + 1} 0 obj\n`, 'latin1');
      const footer = Buffer.from('\nendobj\n', 'latin1');
      offsets.push(position);
      chunks.push(header, buffer, footer);
      position += header.length + buffer.length + footer.length;
    });

    const startxref = position;
    const size = objects.length + 1;
    let xref = `xref\n0 ${size}\n0000000000 65535 f \n`;
    for (const offset of offsets) {
      xref += `${String(offset).padStart(10, '0')} 00000 n \n`;
    }
    xref +=
      `trailer\n<< /Size ${size} /Root ${idOf('catalog')} 0 R /Info ${objects.length} 0 R >>\n` +
      `startxref\n${startxref}\n%%EOF\n`;
    chunks.push(Buffer.from(xref, 'latin1'));

    return Buffer.concat(chunks);
  }
}

export function buildWArray(metrics: TtfMetrics): string {
  const scale = 1000 / metrics.unitsPerEm;
  const widths = metrics.advances;
  const parts: string[] = [];
  let start = 0;
  let current = Math.round((widths[0] ?? 0) * scale);

  // PDF /W array form: `cFirst [w1 w2 …]` — widths for consecutive CIDs
  // starting at cFirst. (Emitting `cFirst cLast […]` mixes the two legal
  // forms and produced an array viewers could not apply, so embedded-font
  // text collapsed onto its anchor.)
  for (let i = 1; i < widths.length; i += 1) {
    const value = Math.round((widths[i] ?? 0) * scale);
    if (value === current) continue;
    parts.push(`${start} [${new Array(i - start).fill(current).join(' ')}]`);
    start = i;
    current = value;
  }
  parts.push(
    `${start} [${new Array(widths.length - start).fill(current).join(' ')}]`,
  );
  return `[${parts.join(' ')}]`;
}

/**
 * A permissive ToUnicode CMap: maps every CID to itself, which is enough for
 * text selection/extraction in our Identity-H output (glyph ids are not
 * codepoints, so extraction quality is best-effort; rendering is exact).
 */
const TOUNICODE_CMAP = [
  '/CIDInit /ProcSet findresource begin',
  '12 dict begin',
  'begincmap',
  '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
  '/CMapName /Adobe-Identity-UCS def',
  '/CMapType 2 def',
  '1 begincodespacerange',
  '<0000> <FFFF>',
  'endcodespacerange',
  '1 beginbfrange',
  '<0000> <FFFF> <0000>',
  'endbfrange',
  'endcmap',
  'CMapName currentdict /CMap defineresource pop',
  'end',
  'end',
].join('\n');

function sanitizeName(name: string): string {
  return name.replace(/[^A-Za-z0-9+\-.]/g, '').slice(0, 48) || 'SalamatFont';
}

function escapePdf(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function toWinAnsi(value: string): string {
  let out = '';
  for (const char of Array.from(value)) {
    const code = char.codePointAt(0) as number;
    if (code === 0x200c) out += ' '; // ZWNJ → space (no glyph without a font)
    else if (code <= 0x00ff) out += char;
    else out += '*';
  }
  return out;
}

function num(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return String(Math.round(value * 1000) / 1000);
}

function chan(value: number): string {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0)).toFixed(3);
}

function pdfDate(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return (
    `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}` +
    `${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z`
  );
}
