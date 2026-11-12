import * as fs from 'fs';
import * as zlib from 'zlib';

import {
  PdfDocument,
  PDF_PAGE_HEIGHT,
  PDF_PAGE_WIDTH,
  buildWArray,
  buildToUnicodeCMap,
} from './pdf-document';
import { ProgressPdfRendererService } from './progress-pdf-renderer.service';
import { PdfLayout, countRenderedEvents } from './progress-pdf-layout';
import {
  isRtlChar,
  prepareForPdf,
  shapeArabicRun,
  splitRuns,
  toLatinDigits,
  visualText,
} from './rtl-text';
import { TtfMetrics, parseTtfMetrics } from './ttf-metrics';

/**
 * PDF engine tests.
 *
 * The Progress export has to produce a file a stranger can open on a phone, so
 * "it returned a buffer" is not a useful assertion. These tests parse the bytes
 * back: every cross-reference offset must address an object header, every
 * content stream must inflate, and the drawn operations must contain the data
 * the dashboard showed (numbers, statuses, the subject name — never a
 * timestamp interpreted in the server's timezone).
 */

interface ParsedPdf {
  version: string;
  objects: Map<number, Buffer>;
  trailer: string;
  rootId: number | null;
  pages: Array<{ dict: string; content: string }>;
  count: number;
  startxrefOffset: number;
  xrefSize: number;
  freeCount: number;
  entries: Array<{ offset: number; type: 'n' | 'f' }>;
}

/** A deliberately small but strict PDF reader — enough to catch real corruption. */
function parsePdf(buffer: Buffer): ParsedPdf {
  const text = buffer.toString('latin1');
  const version = /^%PDF-(\d+\.\d+)/.exec(text)?.[1] ?? '';

  const startxref = /startxref\s+(\d+)\s+%%EOF/.exec(text);
  if (!startxref) throw new Error('no startxref/%%EOF');
  const startxrefOffset = Number(startxref[1]);
  if (text.slice(startxrefOffset, startxrefOffset + 4) !== 'xref') {
    throw new Error(
      `startxref does not point at the xref table (at ${startxrefOffset})`,
    );
  }

  const xrefBody = text.slice(startxrefOffset);
  const tableMatch = /^xref\s+(\d+) (\d+)\s/.exec(xrefBody);
  if (!tableMatch) throw new Error('unparsable xref table header');
  if (Number(tableMatch[1]) !== 0)
    throw new Error('xref subsection must start at 0');
  const freeCount = Number(tableMatch[2]);

  const entries: ParsedPdf['entries'] = [];
  const row = /(\d{10}) (\d{5}) ([nf]) \n/g;
  row.lastIndex = tableMatch[0].length;
  let match: RegExpExecArray | null;
  while ((match = row.exec(xrefBody))) {
    entries.push({ offset: Number(match[1]), type: match[3] as 'n' | 'f' });
    if (entries.length >= freeCount) break;
  }

  const trailer = /trailer\s+([\s\S]*?)>>/.exec(xrefBody)?.[1] ?? '';
  const rootId = trailer.includes('trailer')
    ? null
    : Number(/\/Root (\d+) 0 R/.exec(xrefBody)?.[1] ?? '');
  const trailerSize = Number(/\/Size (\d+)/.exec(xrefBody)?.[1] ?? '');
  if (trailerSize !== freeCount) {
    throw new Error(
      `/Size ${trailerSize} disagrees with the xref subsection count ${freeCount}`,
    );
  }

  const objects = new Map<number, Buffer>();
  const objHeader = /(\d+) 0 obj\n/g;
  let header: RegExpExecArray | null;
  while ((header = objHeader.exec(text))) {
    const id = Number(header[1]);
    const end = text.indexOf('\nendobj\n', header.index);
    if (end === -1) throw new Error(`object ${id} has no endobj`);
    objects.set(
      id,
      Buffer.from(text.slice(header.index + header[0].length, end), 'latin1'),
    );
  }

  entries.forEach((entry, index) => {
    if (index === 0) return; // the free head
    const headerText = `${index} 0 obj\n`;
    if (
      text.slice(entry.offset, entry.offset + headerText.length) !== headerText
    ) {
      throw new Error(
        `xref offset for object ${index} points at the wrong bytes`,
      );
    }
  });

  const pageIds: number[] = [];
  const countFrom = (dict: Buffer): number =>
    Number(
      /\/Type \/Pages[\s\S]*?\/Count (\d+)/.exec(
        dict.toString('latin1'),
      )?.[1] ?? NaN,
    );

  const root =
    rootId != null && !Number.isNaN(rootId) ? objects.get(rootId) : undefined;
  const pagesId = Number(
    /\/Pages (\d+) 0 R/.exec(root?.toString('latin1') ?? '')?.[1] ?? NaN,
  );
  const pagesDict = objects.get(pagesId);
  if (!pagesDict)
    throw new Error('Catalog /Pages does not resolve to an object');
  const kids = [...pagesDict.toString('latin1').matchAll(/(\d+) 0 R/g)].map(
    (m) => Number(m[1]),
  );
  const count = countFrom(pagesDict);

  for (const kid of kids) {
    const dict = objects.get(kid);
    if (!dict) throw new Error(`page object ${kid} missing`);
    const asText = dict.toString('latin1');
    if (!/\/Type \/Page(?!s)/.test(asText))
      throw new Error(`kid ${kid} is not a /Page`);
    if (!new RegExp(`/Parent ${pagesId} 0 R`).test(asText)) {
      throw new Error(`kid ${kid} does not point back at /Pages`);
    }
    pageIds.push(kid);
  }
  if (pageIds.length !== count) {
    throw new Error(`/Count ${count} but ${pageIds.length} kids are listed`);
  }

  const pages = pageIds.map((id) => {
    const asText = objects.get(id)!.toString('latin1');
    const streamId = Number(/\/Contents (\d+) 0 R/.exec(asText)?.[1] ?? NaN);
    const stream = objects.get(streamId);
    if (!stream) throw new Error(`page ${id} has no content stream object`);
    return { dict: asText, content: inflate(stream) };
  });

  return {
    version,
    objects,
    trailer,
    rootId,
    pages,
    count,
    startxrefOffset,
    xrefSize: trailerSize,
    freeCount,
    entries,
  };
}

function inflate(object: Buffer): string {
  const asText = object.toString('latin1');
  if (!/\/Filter \/FlateDecode/.test(asText)) return asText;
  const dictLength = Number(/\/Length (\d+)/.exec(asText)?.[1] ?? NaN);
  const start = asText.indexOf('stream\n') + 'stream\n'.length;
  const payload = object.subarray(start, start + dictLength);
  if (payload.length !== dictLength)
    throw new Error('/Length does not match the stream bytes');
  return zlib.inflateSync(payload).toString('latin1');
}

const configWith = (values: Record<string, string>) =>
  ({ get: (key: string) => values[key] ?? process.env[key] }) as never;

const layout = (overrides: Partial<PdfLayout> = {}): PdfLayout => ({
  meta: {
    title: 'گزارش پیشرفت سلامت',
    subtitle: '۳۰ روز اخیر',
    person_name: 'سارا محمدی',
    period_label: '1405/06/01 – 1405/06/09',
    timezone: 'Asia/Tehran',
    generated_at: '2026-08-31T21:00:00+04:30',
    footer: 'این گزارش جایگزین نظر پزشک نیست.',
  },
  elements: [
    { kind: 'section', title: 'داروها', note: '۹۰٪ مصرف' },
    {
      kind: 'stats',
      columns: [
        { label: 'مصرف شده', value: '24', tone: 'positive' },
        { label: 'فراموش شده', value: '2', tone: 'danger' },
      ],
    },
    {
      kind: 'table',
      dir: 'rtl',
      columns: [
        { key: 'day', label: 'روز', width: 90 },
        { key: 'drug', label: 'دارو', width: 160 },
        { key: 'status', label: 'وضعیت', width: 100 },
      ],
      rows: [
        { day: '1405/06/09', drug: 'متوپرولول 25mg', status: 'تأخیر' },
        { day: '1405/06/08', drug: 'متفورمین 500mg', status: 'مصرف شد' },
      ],
    },
    {
      kind: 'trend',
      title: 'قند خون',
      unit: 'mg/dL',
      series: [
        {
          label: 'ناشتا',
          points: [
            { day_key: '2026-08-22', value: 98 },
            { day_key: '2026-08-23', value: null },
            { day_key: '2026-08-24', value: 112 },
          ],
        },
      ],
      reference: { label: 'هدف', min: 70, max: 100 },
    },
    { kind: 'paragraph', text: 'توضیح کوتاه درباره بازه انتخاب‌شده.' },
  ],
  ...overrides,
});

describe('rtl text preparation', () => {
  it('classifies and normalises', () => {
    expect(isRtlChar('س')).toBe(true);
    expect(isRtlChar('a')).toBe(false);
    expect(toLatinDigits('۱۴۰۵/۰۶/۰۹')).toBe('1405/06/09');
    expect(toLatinDigits('مصرف ۲۴ از ۲۶')).toBe('مصرف 24 از 26');
  });

  it('segments mixed text into directional runs, numbers kept LTR', () => {
    const runs = splitRuns('سلام 25mg');
    expect(runs.map((run) => run.direction)).toEqual(['rtl', 'ltr']);
    // The separator stays attached to the run that preceded it, which is what
    // keeps word spacing intact after the visual-order reversal.
    expect(runs.map((run) => run.text)).toEqual(['سلام ', '25mg']);

    const prepared = prepareForPdf('دارو: متفورمین 500mg', {
      latinizeDigits: true,
    });
    expect(prepared.length).toBeGreaterThan(1);
    // A latin island keeps its own left-to-right order…
    const latin = prepared.find((run) => run.direction === 'ltr');
    expect(latin?.text).toContain('500mg');
    // …and in an RTL paragraph it is laid out first (visual order = reversed
    // logical order), which is what the renderer then draws.
    expect(prepared[prepared.length - 1].direction).toBe('rtl');
  });

  it('joins shaped forms for connected letters', () => {
    // ب ا → لا should join; the isolated forms differ from final ones.
    const shaped = shapeArabicRun('سلام');
    expect(
      Array.from(shaped).every(
        (char) => char.codePointAt(0)! >= 0xfe70 || isRtlChar(char),
      ),
    ).toBe(true);
    expect(shaped).not.toBe('سلام');
    // Lam + Alef is the classic presentation-form ligature range.
    expect(shapeArabicRun('لا').length).toBeLessThanOrEqual(2);
  });

  it('selects the exact presentation forms for representative Persian words', () => {
    const codepoints = (value: string) =>
      Array.from(value).map((char) => char.codePointAt(0) as number);

    // Logical order. These exact values pin the Unicode form table and the
    // joining rules: a one-slot table shift used to turn س into ص and make
    // right-joining letters (د ر ز و) connect where they must not.
    expect(codepoints(shapeArabicRun('سلام'))).toEqual([
      0xfeb3, 0xfefc, 0xfee1,
    ]);
    expect(codepoints(shapeArabicRun('دارو'))).toEqual([
      0xfea9, 0xfe8d, 0xfead, 0xfeed,
    ]);
    expect(codepoints(shapeArabicRun('روند'))).toEqual([
      0xfead, 0xfeed, 0xfee7, 0xfeaa,
    ]);
    expect(codepoints(shapeArabicRun('فشار'))).toEqual([
      0xfed3, 0xfeb8, 0xfe8e, 0xfead,
    ]);
    expect(codepoints(shapeArabicRun('پیشرفت'))).toEqual([
      0xfb58, 0xfbff, 0xfeb8, 0xfeae, 0xfed3, 0xfe96,
    ]);
    expect(codepoints(shapeArabicRun('گزارش'))).toEqual([
      0xfb94, 0xfeb0, 0xfe8d, 0xfead, 0xfeb5,
    ]);
    expect(codepoints(shapeArabicRun('مصرف'))).toEqual([
      0xfee3, 0xfebc, 0xfeae, 0xfed1,
    ]);
    expect(codepoints(shapeArabicRun('به‌موقع'))).toEqual([
      0xfe91, 0xfeea, 0x200c, 0xfee3, 0xfeee, 0xfed7, 0xfeca,
    ]);
  });

  it('keeps combining marks attached while reversing into visual order', () => {
    const codepoints = (value: string) =>
      Array.from(value).map((char) => char.codePointAt(0) as number);

    // خلاصهٔ: the U+0654 mark belongs to ه, so in glyph order it must still
    // be emitted immediately after the ه glyph rather than stranded at the
    // visual end of the word.
    expect(codepoints(visualText('خلاصهٔ'))).toEqual([
      0xfeea, 0x0654, 0xfebb, 0xfefc, 0xfea7,
    ]);
  });

  it('visualText reverses rtl runs only, keeping numbers readable', () => {
    expect(visualText('abc')).toBe('abc');
    expect(visualText('۱۲۳')).toBe('123');
  });
});

describe('PdfDocument structure', () => {
  it('writes a valid one-page document with Helvetica text', () => {
    const doc = new PdfDocument();
    doc.text('Hello', { x: 40, y: 800 }, 12, { r: 0, g: 0, b: 0 });
    doc.rect(40, 700, 100, 20, { r: 0.5, g: 0.1, b: 0.9 });
    doc.endPage();
    expect(doc.pageCount).toBe(1);

    const parsed = parsePdf(doc.build());
    expect(parsed.version).toBe('1.7');
    expect(parsed.count).toBe(1);
    expect(parsed.pages).toHaveLength(1);
    expect(parsed.pages[0].content).toContain('BT');
    expect(parsed.pages[0].content).toMatch(/\(Hello\) Tj/);
    expect(parsed.pages[0].content).toContain(' re f');
    expect(parsed.pages[0].dict).toContain('/MediaBox [0 0 595.28 841.89]');
  });

  it('counts pages correctly before and after endPage', () => {
    const doc = new PdfDocument();
    doc.text('one', { x: 40, y: 800 }, 10, { r: 0, g: 0, b: 0 });
    expect(doc.pageCount).toBe(1);
    doc.beginPage();
    doc.text('two', { x: 40, y: 800 }, 10, { r: 0, g: 0, b: 0 });
    expect(doc.pageCount).toBe(2);
    doc.endPage();
    expect(doc.pageCount).toBe(2);

    const parsed = parsePdf(doc.build());
    expect(parsed.count).toBe(2);
    expect(parsed.pages.map((page) => page.content)).toEqual([
      expect.stringContaining('(one)'),
      expect.stringContaining('(two)'),
    ]);
  });

  it('wraps to a measured width and ellipsizes the last line', () => {
    const doc = new PdfDocument();
    const lines = doc.wrap('alpha beta gamma delta epsilon', 10, 60, 2);
    expect(lines).toHaveLength(2);
    expect(doc.textWidth('alpha', 10)).toBeGreaterThan(0);
    expect(lines[1]).toContain('...');
  });

  it('escapes parentheses and backslashes in literal strings', () => {
    const doc = new PdfDocument();
    doc.text('a(b)c\\d', { x: 40, y: 40 }, 10, { r: 0, g: 0, b: 0 });
    const content = parsePdf(doc.build()).pages[0].content;
    expect(content).toContain('(a\\(b\\)c\\\\d) Tj');
  });

  it('writes dash patterns as a PDF array', () => {
    const doc = new PdfDocument();
    doc.line(
      { x: 40, y: 40 },
      { x: 120, y: 40 },
      { r: 0, g: 0, b: 0 },
      1,
      [3, 2],
    );
    const content = parsePdf(doc.build()).pages[0].content;
    // `[3 2] 0 d`; the bracketless form made Poppler abort the page.
    expect(content).toContain('[3 2] 0 d');
  });

  it('builds the CIDFont /W array in cFirst [widths] form', () => {
    const metrics = {
      unitsPerEm: 1000,
      advances: Int32Array.from([0, 195, 195, 600]),
    } as TtfMetrics;
    expect(buildWArray(metrics)).toBe('[0 [0] 1 [195 195] 3 [600]]');
  });

  it('writes a tagged document with language, Unicode title and table roles', () => {
    const doc = new PdfDocument({
      title: 'گزارش پیشرفت سلامت',
      language: 'fa-IR',
    });
    doc.text(
      'Report',
      { x: 40, y: 800 },
      16,
      { r: 0, g: 0, b: 0 },
      {
        actualText: 'گزارش پیشرفت سلامت',
        structureType: 'H1',
      },
    );
    doc.beginStructure('Table');
    doc.beginStructure('TR');
    doc.text(
      'Date',
      { x: 40, y: 770 },
      9,
      { r: 0, g: 0, b: 0 },
      {
        structureType: 'TH',
      },
    );
    doc.endStructure();
    doc.endStructure();

    const buffer = doc.build();
    const bytes = buffer.toString('latin1');
    const content = parsePdf(buffer).pages[0].content;
    expect(bytes).toContain('/MarkInfo << /Marked true >>');
    expect(bytes).toContain('/Type /StructTreeRoot');
    expect(bytes).toContain('/ParentTree');
    expect(bytes).toContain('/Lang (fa-IR)');
    expect(bytes).toContain('/S /Table');
    expect(bytes).toContain('/S /TR');
    expect(bytes).toContain('/S /TH');
    expect(content).toContain('/ActualText <FEFF06AF0632062706310634');
    expect(bytes).toContain('/Title <FEFF06AF0632062706310634');
    expect(bytes).toContain('/StructParents 0');
    expect(bytes).toContain('/Tabs /S');
  });

  it('maps glyph ids back to logical Unicode in ToUnicode', () => {
    const cmap = buildToUnicodeCMap({
      cmap: new Map([
        [0x0633, 10],
        [0xfeb3, 10],
        [0xfefc, 11],
        [0xfbff, 12],
      ]),
    } as unknown as TtfMetrics);

    expect(cmap).toContain('<0000> <FFFD>');
    expect(cmap).toContain('<000A> <0633>');
    expect(cmap).toContain('<000B> <06440627>');
    expect(cmap).toContain('<000C> <06CC>');
    expect(cmap).not.toContain('beginbfrange');
  });
});

describe('ProgressPdfRendererService', () => {
  const fontPath = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
  const hasFont = fs.existsSync(fontPath);

  const renderWith = (values: Record<string, string>, pdfLayout: PdfLayout) =>
    new ProgressPdfRendererService(configWith(values)).render(pdfLayout);

  it('parses as a PDF with one xref-verified page per rendered page', () => {
    const rendered = renderWith(
      {
        PROGRESS_PDF_FONT_PATH: '/nonexistent/Vazirmatn.ttf',
        PROGRESS_PDF_FONT_SEARCH_PATHS: '/nonexistent-font-root',
      },
      layout(),
    );
    expect(rendered.buffer.length).toBeGreaterThan(1000);
    expect(rendered.embedded_font).toBe(false);
    expect(rendered.font_family).toBe('Helvetica');

    const parsed = parsePdf(rendered.buffer);
    expect(parsed.count).toBe(rendered.pages);
    expect(parsed.pages.length).toBe(rendered.pages);
    expect(rendered.pages).toBeGreaterThanOrEqual(1);
    // The font resource the pages reference must exist as an object.
    const fontId = Number(/\/F0 (\d+) 0 R/.exec(parsed.pages[0].dict)?.[1]);
    expect(parsed.objects.get(fontId)?.toString('latin1')).toContain(
      '/Helvetica',
    );
  });

  it('renders ASCII/latin payload through the Helvetica fallback without throwing', () => {
    const rendered = renderWith(
      {
        PROGRESS_PDF_FONT_PATH: '/nonexistent/Vazirmatn.ttf',
        PROGRESS_PDF_FONT_SEARCH_PATHS: '/nonexistent-font-root',
      },
      layout(),
    );
    const content = parsePdf(rendered.buffer)
      .pages.map((page) => page.content)
      .join('\n');
    // Numbers, dates and latin drug names survive the fallback…
    expect(content).toContain('1405/06/01');
    expect(content).toContain('Asia/Tehran');
    expect(content).toContain('25mg');
    expect(content).toContain('(24) Tj');
    // …and Persian degrades to placeholder glyphs rather than an exception, so
    // a deployment without a font still emails a readable (if ugly) report.
    expect(content).toContain('*');
    expect(rendered.buffer.length).toBeGreaterThan(0);
  });

  it('keeps the reported page count equal to the actual pages on overflow', () => {
    const big = layout({
      elements: Array.from({ length: 60 }, (_unused, index) => ({
        kind: 'table' as const,
        dir: 'rtl' as const,
        columns: [
          { key: 'day', label: 'روز', width: 90 },
          { key: 'drug', label: 'دارو', width: 160 },
        ],
        rows: Array.from({ length: 12 }, (_row, row) => ({
          day: `1405/06/${String((index % 31) + 1).padStart(2, '0')}`,
          drug: `دارو ${index}-${row}`,
        })),
      })),
    });
    const rendered = renderWith(
      { PROGRESS_PDF_FONT_PATH: '/nonexistent/x.ttf' },
      big,
    );
    const parsed = parsePdf(rendered.buffer);
    expect(rendered.pages).toBeGreaterThan(1);
    expect(parsed.count).toBe(rendered.pages);
    expect(parsed.pages).toHaveLength(rendered.pages);
    // A footer on each page is what proves the page loop flushed every page.
    const withFooter = parsed.pages.filter((page) =>
      page.content.includes('BT'),
    ).length;
    expect(withFooter).toBe(parsed.count);
  });

  it('embeds a real TrueType font and writes glyph indices in hex', () => {
    if (!hasFont) return; // font is a deployment asset, never a hard dependency
    const rendered = renderWith({ PROGRESS_PDF_FONT_PATH: fontPath }, layout());
    expect(rendered.embedded_font).toBe(true);
    expect(rendered.font_family).toMatch(/DejaVu/i);

    const parsed = parsePdf(rendered.buffer);
    const type0 = [...parsed.objects.values()].find((object) =>
      /\/Subtype \/Type0/.test(object.toString('latin1')),
    );
    expect(type0).toBeDefined();
    expect(type0!.toString('latin1')).toContain('/Identity-H');
    expect(type0!.toString('latin1')).toContain('/ToUnicode');
    const cidFont = [...parsed.objects.values()].find((object) =>
      /\/Subtype \/CIDFontType2/.test(object.toString('latin1')),
    );
    expect(cidFont).toBeDefined();
    // showText emits raw glyph ids, so viewers must not remap them.
    expect(cidFont!.toString('latin1')).toContain('/CIDToGIDMap /Identity');

    const fontFile = [...parsed.objects.values()].find((object) =>
      /\/Length1 \d+/.test(object.toString('latin1')),
    );
    expect(fontFile).toBeDefined();

    // Persian text is drawn as `<glyph glyph ...> Tj`, never as raw bytes.
    const content = parsed.pages.map((page) => page.content).join('\n');
    expect(content).toMatch(/<[0-9a-f]{4,}> Tj/);
    expect(parsed.count).toBe(rendered.pages);
  });

  it('never exceeds the configured font budget (email size guard)', () => {
    if (!hasFont) return;
    const rendered = renderWith(
      { PROGRESS_PDF_FONT_PATH: fontPath, PROGRESS_PDF_MAX_FONT_BYTES: '1' },
      layout(),
    );
    expect(rendered.embedded_font).toBe(false);
    expect(rendered.max_font_bytes).toBe(1);
  });

  it('reports how many events the layout carries (assertion on the model, not the bytes)', () => {
    // 2 table rows + 3 bar/point values (trend counts non-null points) + 2 stat
    // columns are NOT counted — stats are summaries, not events.
    expect(countRenderedEvents(layout())).toBe(2 + 2);
    expect(countRenderedEvents({ ...layout(), elements: [] })).toBe(0);
  });

  it('falls back to Helvetica when the font file is unparsable', () => {
    if (!hasFont) return;
    const broken = '/tmp/progress-pdf-broken-font.ttf';
    fs.writeFileSync(broken, Buffer.from('not a font at all, just bytes'));
    const rendered = renderWith({ PROGRESS_PDF_FONT_PATH: broken }, layout());
    expect(rendered.embedded_font).toBe(false);
    expect(parsePdf(rendered.buffer).count).toBe(rendered.pages);
    fs.unlinkSync(broken);
  });

  it('parses DejaVu metrics consistently with the renderer (glyphs resolve)', () => {
    if (!hasFont) return;
    const metrics = parseTtfMetrics(fs.readFileSync(fontPath));
    if (!metrics)
      throw new Error('DejaVuSans.ttf must parse — the renderer depends on it');
    expect(metrics.unitsPerEm).toBeGreaterThan(0);
    expect(metrics.cmap.size).toBeGreaterThan(100);
    for (const char of ['س', 'ا', 'م', '1', '9', '%', '-']) {
      const glyph = metrics.cmap.get(char.codePointAt(0) as number);
      expect(glyph).toBeGreaterThan(0);
      expect(metrics.advances[glyph!]).toBeGreaterThan(0);
    }
    expect(metrics.postscriptName).toMatch(/DejaVu/i);
  });

  it('shapes paragraph text exactly once', () => {
    if (!hasFont) return;
    const metrics = parseTtfMetrics(fs.readFileSync(fontPath));
    if (!metrics) throw new Error('DejaVuSans.ttf must parse');
    const glyphHex = (value: string) =>
      Array.from(value)
        .map((char) =>
          (metrics.cmap.get(char.codePointAt(0) as number) ?? 0)
            .toString(16)
            .padStart(4, '0'),
        )
        .join('');

    const rendered = renderWith(
      { PROGRESS_PDF_FONT_PATH: fontPath },
      layout({ elements: [{ kind: 'paragraph', text: 'سلام' }] }),
    );
    const content = parsePdf(rendered.buffer)
      .pages.map((page) => page.content)
      .join('\n');
    // wrapRtl used to return already-shaped lines and textRtl shaped them
    // again, reversing paragraphs back into unreadable logical order.
    expect(content).toContain(`<${glyphHex(visualText('سلام'))}> Tj`);
  });

  it('ships the PDF-materialised Estedad build', () => {
    const pdfFontPath = `${__dirname}/../../../../assets/fonts/Estedad-Regular-pdf.ttf`;
    expect(fs.existsSync(pdfFontPath)).toBe(true);
    const metrics = parseTtfMetrics(fs.readFileSync(pdfFontPath));
    if (!metrics) throw new Error('Estedad-Regular-pdf.ttf must parse');
    expect(metrics.postscriptName).toBe('Estedad-Regular-PDFForms');

    // Upstream Estedad leaves these cmap entries as empty placeholders with
    // generic advances; scripts/build-pdf-font.py materialises HarfBuzz's
    // stem+mark sequences into them, hence the shaped advances below.
    const advanceFor = (codepoint: number) =>
      metrics.advances[metrics.cmap.get(codepoint) as number];
    expect(advanceFor(0xfe8d)).toBe(255); // ا isolated
    expect(advanceFor(0xfeb3)).toBe(816); // س initial
    expect(advanceFor(0xfbff)).toBe(390); // ی medial
    expect(advanceFor(0xfee5)).toBe(787); // ن isolated
  });

  it('finds the bundled Estedad PDF font without production env configuration', () => {
    const rendered = renderWith({}, layout());
    expect(rendered.embedded_font).toBe(true);
    expect(rendered.font_family).toContain('Estedad');
  });

  it('keeps RTL table cells in logical reading order at RTL geometry', () => {
    const base = layout();
    const rendered = renderWith(
      {
        PROGRESS_PDF_FONT_PATH: '/nonexistent/Vazirmatn.ttf',
        PROGRESS_PDF_FONT_SEARCH_PATHS: '/nonexistent-font-root',
      },
      {
        ...base,
        elements: [
          { kind: 'section', title: 'Scores' },
          {
            kind: 'table',
            columns: [
              { key: 'date', label: 'DateColumn', width: 1 },
              { key: 'score', label: 'ScoreColumn', width: 3 },
            ],
            rows: [{ date: '1405/06/01', score: '24' }],
            dir: 'rtl',
          },
        ],
      },
    );

    const bytes = rendered.buffer.toString('latin1');
    const content = parsePdf(rendered.buffer).pages[0].content;
    const lines = content.split('\n');
    const xFor = (needle: string): number => {
      const index = lines.findIndex((line) => line.includes(`(${needle}) Tj`));
      expect(index).toBeGreaterThan(0);
      const match = lines[index - 1].match(/1 0 0 1 ([0-9.]+) [0-9.]+ Tm/);
      expect(match).not.toBeNull();
      return Number(match?.[1]);
    };

    expect(bytes).toContain('/S /Table');
    expect(bytes).toContain('/S /TR');
    expect(bytes).toContain('/S /TH');
    expect(bytes).toContain('/S /TD');
    expect(content.indexOf('(DateColumn) Tj')).toBeLessThan(
      content.indexOf('(ScoreColumn) Tj'),
    );
    expect(xFor('DateColumn')).toBeGreaterThan(xFor('ScoreColumn'));
  });

  it('reports A4 geometry so the layout math matches the drawn box', () => {
    expect(PDF_PAGE_WIDTH).toBeCloseTo(595.28, 2);
    expect(PDF_PAGE_HEIGHT).toBeCloseTo(841.89, 2);
  });
});
