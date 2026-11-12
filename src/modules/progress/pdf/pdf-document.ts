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

/** Standard PDF structure types used by the progress report. */
export type PdfStructureType =
  'H1' | 'H2' | 'P' | 'Caption' | 'Span' | 'TH' | 'TD';

export type PdfStructureGroupType = 'Document' | 'Table' | 'TR';

export interface PdfTextOptions {
  align?: 'left' | 'right' | 'center';
  boxWidth?: number;
  /**
   * Logical Unicode text for extraction/assistive technology. This matters
   * for Persian: the drawn glyphs are shaped presentation forms in visual
   * order, while ActualText carries the original logical-order string.
   */
  actualText?: string;
  structureType?: PdfStructureType;
  /** Mark as pagination/decoration instead of adding it to the structure tree. */
  artifact?: boolean;
}

interface MarkedStructureNode {
  kind: 'marked';
  type: PdfStructureType;
  pageIndex: number;
  mcid: number;
  token?: string;
  parentToken?: string;
}

interface GroupStructureNode {
  kind: 'group';
  type: PdfStructureGroupType;
  children: PdfStructureNode[];
  token?: string;
  parentToken?: string;
}

type PdfStructureNode = MarkedStructureNode | GroupStructureNode;

export const PDF_PAGE_WIDTH = 595.28; // A4 portrait
export const PDF_PAGE_HEIGHT = 841.89;

/** Helvetica widths (units/1000) for the printable ASCII range. */
const HELVETICA_WIDTHS: Record<string, number> = (() => {
  const base: Record<string, number> = {
    ' ': 278,
    '!': 278,
    '"': 355,
    '#': 556,
    $: 556,
    '%': 889,
    '&': 667,
    "'": 191,
    '(': 333,
    ')': 333,
    '*': 389,
    '+': 584,
    ',': 278,
    '-': 333,
    '.': 278,
    '/': 278,
    ':': 278,
    ';': 278,
    '<': 584,
    '=': 584,
    '>': 584,
    '?': 556,
    '@': 1015,
    '[': 278,
    '\\': 278,
    ']': 278,
    '^': 469,
    _: 556,
    '`': 333,
    '{': 334,
    '|': 260,
    '}': 334,
    '~': 584,
  };
  for (let code = 48; code <= 57; code += 1) {
    base[String.fromCharCode(code)] = 556;
  }
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((char, index) => {
    base[char] = [
      667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
      667, 778, 722, 667, 611, 722, 667, 944, 667, 722, 611,
    ][index];
  });
  'abcdefghijklmnopqrstuvwxyz'.split('').forEach((char, index) => {
    base[char] = [
      556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
      556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500,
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
  private readonly title: string;
  private readonly language: string;
  private readonly structureRoot: GroupStructureNode = {
    kind: 'group',
    type: 'Document',
    children: [],
  };
  private readonly structureStack: GroupStructureNode[] = [this.structureRoot];
  private readonly nextMcidByPage = new Map<number, number>();

  constructor(
    options: {
      font?: TtfMetrics | null;
      title?: string;
      language?: string;
    } = {},
  ) {
    this.font = options.font ?? null;
    this.title = options.title?.trim() || 'Health Progress Report';
    this.language = options.language?.trim() || 'fa-IR';
  }

  /** Open a logical structure group (currently used for accessible tables). */
  beginStructure(type: Exclude<PdfStructureGroupType, 'Document'>): void {
    const group: GroupStructureNode = { kind: 'group', type, children: [] };
    this.currentStructure().children.push(group);
    this.structureStack.push(group);
  }

  /** Close the most recent structure group opened with `beginStructure`. */
  endStructure(): void {
    if (this.structureStack.length <= 1) {
      throw new Error('Cannot close the PDF Document structure element');
    }
    this.structureStack.pop();
  }

  private currentStructure(): GroupStructureNode {
    return this.structureStack[this.structureStack.length - 1];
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

  rect(
    x: number,
    y: number,
    width: number,
    height: number,
    color: PdfRgb,
  ): void {
    this.push(
      `${this.fill(color)}\n${num(x)} ${num(y)} ${num(width)} ${num(height)} re f`,
    );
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
      total += glyph == null ? 0 : (this.font.advances[glyph] ?? 0);
    }
    return (total / this.font.unitsPerEm) * size;
  }

  text(
    value: string,
    at: PdfPoint,
    size: number,
    color: PdfRgb,
    options: PdfTextOptions = {},
  ): void {
    const measured = this.textWidth(value, size);
    let x = at.x;
    if (options.boxWidth && options.align === 'right') {
      x = at.x + Math.max(0, options.boxWidth - measured);
    } else if (options.boxWidth && options.align === 'center') {
      x = at.x + (options.boxWidth - measured) / 2;
    }

    const operation = [
      'BT',
      `/${this.font ? 'F1' : 'F0'} ${num(size)} Tf`,
      this.fill(color),
      `1 0 0 1 ${num(x)} ${num(at.y)} Tm`,
      this.showText(value),
      'ET',
    ].join('\n');

    if (options.artifact) {
      this.push(operation);
      return;
    }

    const pageIndex = this.pages.length;
    const mcid = this.nextMcidByPage.get(pageIndex) ?? 0;
    this.nextMcidByPage.set(pageIndex, mcid + 1);
    const structureType = options.structureType ?? 'P';
    this.currentStructure().children.push({
      kind: 'marked',
      type: structureType,
      pageIndex,
      mcid,
    });

    const actualText = options.actualText ?? value;
    const actualTextEntry = actualText
      ? ` /ActualText <${utf16beHex(actualText, true)}>`
      : '';
    this.push(
      `/${structureType} << /MCID ${mcid}${actualTextEntry} >> BDC\n${operation}\nEMC`,
      false,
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
        lines[lines.length - 1] = this.ellipsize(
          `${current} ${rest}`,
          size,
          maxWidth,
        );
        return lines;
      }
      current = word;
    }
    lines.push(current);
    return lines.slice(0, Math.max(1, maxLines));
  }

  private ellipsize(text: string, size: number, maxWidth: number): string {
    let value = text;
    while (value.length > 1 && this.textWidth(`${value}...`, size) > maxWidth) {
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

  private push(operation: string, artifact = true): void {
    this.current.push(
      artifact ? `/Artifact BMC\n${operation}\nEMC` : operation,
    );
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
          Buffer.from(
            `<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`,
            'latin1',
          ),
          compressed,
          Buffer.from('\nendstream', 'latin1'),
        ]);
      });
      addObject(
        `page-${index}`,
        (resolve) =>
          `<< /Type /Page /Parent ${resolve('pages')} 0 R ` +
          `/MediaBox [0 0 ${num(PDF_PAGE_WIDTH)} ${num(PDF_PAGE_HEIGHT)}] ` +
          `/Resources << /ProcSet [/PDF /Text /Vector] /Font << /F0 ${resolve('font-base')} 0 R` +
          (this.font ? ` /F1 ${resolve(resourcesToken)} 0 R` : '') +
          ` >> >> /StructParents ${index} /Tabs /S /Contents ${resolve(`stream-${index}`)} 0 R >>`,
      );
    });

    // --- fonts -------------------------------------------------------------
    addObject(
      'font-base',
      () =>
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
      addObject(
        'font-descriptor',
        (resolve) =>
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
      addObject(
        'font-cid',
        (resolve) =>
          `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${sanitizeName(
            metrics.postscriptName,
          )} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> ` +
          // showText emits raw glyph ids, so CID→GID must be the identity map.
          // Without it, some viewers re-map our GIDs through the font cmap a
          // second time and draw entirely different letters.
          `/FontDescriptor ${resolve('font-descriptor')} 0 R /DW 1000 /CIDToGIDMap /Identity /W ${buildWArray(metrics)} >>`,
      );
      const toUnicodeCMap = buildToUnicodeCMap(metrics);
      addObject('font-tounicode', () =>
        Buffer.concat([
          Buffer.from(
            `<< /Length ${Buffer.byteLength(toUnicodeCMap, 'latin1')} >>\nstream\n${toUnicodeCMap}\nendstream`,
            'latin1',
          ),
        ]),
      );
      addObject(
        'font-type0',
        (resolve) =>
          `<< /Type /Font /Subtype /Type0 /BaseFont /${sanitizeName(
            metrics.postscriptName,
          )} /Encoding /Identity-H /DescendantFonts [${resolve('font-cid')} 0 R] ` +
          `/ToUnicode ${resolve('font-tounicode')} 0 R >>`,
      );
    }

    const kids = this.pages
      .map((_, index) => `${idOf(`page-${index}`)} 0 R`)
      .join(' ');
    objects[pagesId - 1] = {
      build: () =>
        `<< /Type /Pages /Count ${this.pages.length} /Kids [${kids}] >>`,
    };

    // --- tagged-PDF structure tree ---------------------------------------
    let structureCounter = 0;
    const markedNodes: MarkedStructureNode[] = [];
    const collectMarked = (node: PdfStructureNode): void => {
      if (node.kind === 'marked') markedNodes.push(node);
      else node.children.forEach(collectMarked);
    };
    collectMarked(this.structureRoot);

    addObject('struct-root', (resolve) => {
      const byPage = new Map<number, MarkedStructureNode[]>();
      for (const node of markedNodes) {
        const nodes = byPage.get(node.pageIndex) ?? [];
        nodes.push(node);
        byPage.set(node.pageIndex, nodes);
      }
      const nums = this.pages
        .map((_, pageIndex) => {
          const nodes = [...(byPage.get(pageIndex) ?? [])].sort(
            (a, b) => a.mcid - b.mcid,
          );
          const refs: string[] = [];
          for (const node of nodes) {
            while (refs.length < node.mcid)
              refs.push(`${resolve('struct-document')} 0 R`);
            refs[node.mcid] = `${resolve(node.token as string)} 0 R`;
          }
          return `${pageIndex} [${refs.join(' ')}]`;
        })
        .join(' ');
      return (
        `<< /Type /StructTreeRoot /K ${resolve('struct-document')} 0 R ` +
        `/ParentTree << /Nums [${nums}] >> /ParentTreeNextKey ${this.pages.length} >>`
      );
    });

    const addStructureNode = (
      node: PdfStructureNode,
      parentToken: string,
    ): void => {
      const token =
        node === this.structureRoot
          ? 'struct-document'
          : `struct-${structureCounter++}`;
      node.token = token;
      node.parentToken = parentToken;
      addObject(token, (resolve) => {
        if (node.kind === 'group') {
          const children = node.children
            .map((child) => `${resolve(child.token as string)} 0 R`)
            .join(' ');
          return (
            `<< /Type /StructElem /S /${node.type} ` +
            `/P ${resolve(parentToken)} 0 R /K [${children}] >>`
          );
        }
        return (
          `<< /Type /StructElem /S /${node.type} ` +
          `/P ${resolve(parentToken)} 0 R /Pg ${resolve(`page-${node.pageIndex}`)} 0 R ` +
          `/K ${node.mcid} >>`
        );
      });
      if (node.kind === 'group') {
        node.children.forEach((child) => addStructureNode(child, token));
      }
    };
    addStructureNode(this.structureRoot, 'struct-root');

    addObject(
      'catalog',
      (resolve) =>
        `<< /Type /Catalog /Pages ${pagesId} 0 R ` +
        `/MarkInfo << /Marked true >> /StructTreeRoot ${resolve('struct-root')} 0 R ` +
        `/Lang (${escapePdf(this.language)}) ` +
        `/ViewerPreferences << /DisplayDocTitle true >> >>`,
    );
    addObject(
      'info',
      () =>
        `<< /Producer (Salamat Health) /Title <${utf16beHex(this.title, true)}> /CreationDate (D:${pdfDate()}) >>`,
    );

    // --- serialize ---------------------------------------------------------
    const chunks: Buffer[] = [
      Buffer.from('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n', 'latin1'),
    ];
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
 * Build a semantic ToUnicode CMap from the embedded font's reverse cmap.
 *
 * PDF glyph ids are not Unicode codepoints. The previous identity CMap made
 * extracted text meaningless even when rendering was pixel-correct. Here a
 * glyph maps back to the logical codepoint sequence for its cmap entry;
 * Arabic presentation forms are compatibility-decomposed (for example a
 * lam-alef ligature maps to LAM + ALEF). Marked-content ActualText above
 * additionally preserves whole logical strings for extraction order.
 */
export function buildToUnicodeCMap(metrics: TtfMetrics): string {
  const codepointsByGlyph = new Map<number, number[]>();
  for (const [codepoint, glyph] of metrics.cmap.entries()) {
    const candidates = codepointsByGlyph.get(glyph) ?? [];
    candidates.push(codepoint);
    codepointsByGlyph.set(glyph, candidates);
  }

  const entries: Array<{ glyph: number; unicode: number[] }> = [
    { glyph: 0, unicode: [0xfffd] },
  ];
  const otherGlyphs = [...codepointsByGlyph.keys()]
    .filter((glyph) => glyph > 0 && glyph <= 0xffff)
    .sort((a, b) => a - b);

  for (const glyph of otherGlyphs) {
    const candidates = (codepointsByGlyph.get(glyph) ?? []).map((codepoint) => {
      const logical = Array.from(
        String.fromCodePoint(codepoint).normalize('NFKD'),
      ).map((char) => char.codePointAt(0) as number);
      return {
        codepoint,
        logical: logical.length ? logical : [codepoint],
        presentation:
          (codepoint >= 0xfb50 && codepoint <= 0xfeff) ||
          (codepoint >= 0xe000 && codepoint <= 0xf8ff)
            ? 1
            : 0,
      };
    });
    candidates.sort(
      (a, b) =>
        a.presentation - b.presentation ||
        a.logical.length - b.logical.length ||
        a.codepoint - b.codepoint,
    );
    entries.push({ glyph, unicode: candidates[0].logical });
  }

  const lines = [
    '/CIDInit /ProcSet findresource begin',
    '12 dict begin',
    'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Adobe-Identity-UCS def',
    '/CMapType 2 def',
    '1 begincodespacerange',
    '<0000> <FFFF>',
    'endcodespacerange',
  ];
  for (let start = 0; start < entries.length; start += 100) {
    const chunk = entries.slice(start, start + 100);
    lines.push(`${chunk.length} beginbfchar`);
    for (const entry of chunk) {
      lines.push(
        `<${entry.glyph.toString(16).toUpperCase().padStart(4, '0')}> <${utf16beHex(
          String.fromCodePoint(...entry.unicode),
        )}>`,
      );
    }
    lines.push('endbfchar');
  }
  lines.push(
    'endcmap',
    'CMapName currentdict /CMap defineresource pop',
    'end',
    'end',
  );
  return lines.join('\n');
}

function utf16beHex(value: string, bom = false): string {
  let hex = bom ? 'FEFF' : '';
  for (let i = 0; i < value.length; i += 1) {
    hex += value.charCodeAt(i).toString(16).padStart(4, '0');
  }
  return hex.toUpperCase();
}

function sanitizeName(name: string): string {
  return name.replace(/[^A-Za-z0-9+\-.]/g, '').slice(0, 48) || 'SalamatFont';
}

function escapePdf(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function toWinAnsi(value: string): string {
  let out = '';
  for (const char of Array.from(value)) {
    const code = char.codePointAt(0) as number;
    if (code === 0x200c)
      out += ' '; // ZWNJ → space (no glyph without a font)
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
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0)).toFixed(
    3,
  );
}

function pdfDate(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return (
    `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}` +
    `${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z`
  );
}
