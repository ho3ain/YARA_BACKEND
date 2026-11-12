/**
 * Minimal TrueType metric reader (sfnt) — no dependencies.
 *
 * Only what a PDF writer needs: unitsPerEm, ascender/descender, glyph count
 * and the advance widths of cmap-mapped codepoints. Supports `cmap` formats 4
 * and 12 (which cover every modern desktop font) and `loca` short/long.
 *
 * Deliberately strict: a font we cannot parse returns `null` and the renderer
 * falls back to WinAnsi/Helvetica instead of emitting a corrupt PDF.
 */

export interface TtfMetrics {
  /** Original file bytes — embedded as FontFile2 (Flate-compressed). */
  raw: Buffer;
  postscriptName: string;
  unitsPerEm: number;
  ascender: number;
  descender: number;
  numberOfHMetrics: number;
  numGlyphs: number;
  /** codepoint → glyph id */
  cmap: Map<number, number>;
  /** glyph id → advance width (in font units) */
  advances: Int32Array;
}

const TAGS = {
  head: 'head',
  hhea: 'hhea',
  hmtx: 'hmtx',
  maxp: 'maxp',
  cmap: 'cmap',
  loca: 'loca',
  glyf: 'glyf',
  name: 'name',
  post: 'post',
} as const;

export function parseTtfMetrics(buffer: Buffer): TtfMetrics | null {
  try {
    return parse(buffer);
  } catch {
    return null;
  }
}

function parse(buf: Buffer): TtfMetrics | null {
  if (buf.length < 12) return null;
  const version = buf.readUInt32BE(0);
  const isTtc = version === 0x74746366; // 'ttcf'
  let offset = 0;
  if (isTtc) {
    const numFonts = buf.readUInt32BE(8);
    if (!numFonts) return null;
    offset = buf.readUInt32BE(12); // first font's offset table
  }

  const numTables = buf.readUInt16BE(offset + 4);
  const tables = new Map<string, { offset: number; length: number }>();
  for (let i = 0; i < numTables; i += 1) {
    const record = offset + 12 + i * 16;
    const tag = buf.toString('ascii', record, record + 4);
    tables.set(tag, {
      offset: buf.readUInt32BE(record + 8),
      length: buf.readUInt32BE(record + 12),
    });
  }

  const head = tables.get(TAGS.head);
  const hhea = tables.get(TAGS.hhea);
  const hmtx = tables.get(TAGS.hmtx);
  const maxp = tables.get(TAGS.maxp);
  const cmap = tables.get(TAGS.cmap);
  const loca = tables.get(TAGS.loca);
  if (!head || !hhea || !hmtx || !maxp || !cmap || !loca) return null;

  const unitsPerEm = buf.readUInt16BE(head.offset + 18);
  const indexToLocFormat = buf.readInt16BE(head.offset + 50);
  if (!unitsPerEm) return null;

  const ascender = buf.readInt16BE(hhea.offset + 4);
  const descender = buf.readInt16BE(hhea.offset + 6);
  const numberOfHMetrics = buf.readUInt16BE(hhea.offset + 34);

  const version0 = buf.readUInt32BE(maxp.offset);
  const numGlyphs =
    version0 === 0x00005000 || version0 === 0x00010000
      ? buf.readUInt16BE(maxp.offset + 4)
      : 0;
  if (!numGlyphs) return null;

  const glyphIndex = parseCmap(buf, cmap.offset);
  if (!glyphIndex) return null;

  const advances = readAdvances(
    buf,
    hmtx,
    loca,
    indexToLocFormat,
    numberOfHMetrics,
    numGlyphs,
  );

  return {
    raw: buf,
    postscriptName:
      readPostScriptName(buf, tables.get(TAGS.name)) ?? 'SalamatFont',
    unitsPerEm,
    ascender,
    descender,
    numberOfHMetrics,
    numGlyphs,
    cmap: glyphIndex,
    advances,
  };
}

function parseCmap(
  buf: Buffer,
  tableOffset: number,
): Map<number, number> | null {
  const numTables = buf.readUInt16BE(tableOffset + 2);
  const candidates: Array<{ offset: number; score: number }> = [];

  for (let i = 0; i < numTables; i += 1) {
    const record = tableOffset + 4 + i * 8;
    const platformID = buf.readUInt16BE(record);
    const encodingID = buf.readUInt16BE(record + 2);
    const subtable = buf.readUInt32BE(record + 4);
    let score = 0;
    if (platformID === 3 && (encodingID === 10 || encodingID === 1)) score = 3;
    else if (platformID === 0) score = 2;
    else if (platformID === 3) score = 1;
    if (score > 0) candidates.push({ offset: tableOffset + subtable, score });
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score);

  const map = new Map<number, number>();
  for (const candidate of candidates) {
    const format = buf.readUInt16BE(candidate.offset);
    if (format === 4) readFormat4(buf, candidate.offset, map);
    else if (format === 12) readFormat12(buf, candidate.offset, map);
    if (map.size > 0) break;
  }
  return map.size ? map : null;
}

function readFormat4(buf: Buffer, at: number, map: Map<number, number>): void {
  const segCountX2 = buf.readUInt16BE(at + 6);
  const segCount = segCountX2 / 2;
  const endCodeAt = at + 14;
  const startCodeAt = endCodeAt + segCountX2 + 2;
  const deltaAt = startCodeAt + segCountX2;
  // idDelta and idRangeOffset are each segCount uint16 entries (segCountX2
  // bytes). This previously read one array too far, so every segment that
  // maps through idRangeOffset resolved to garbage glyphs.
  const rangeAt = deltaAt + segCountX2;

  for (let seg = 0; seg < segCount; seg += 1) {
    const endCode = buf.readUInt16BE(endCodeAt + seg * 2);
    const startCode = buf.readUInt16BE(startCodeAt + seg * 2);
    const idDelta = buf.readInt16BE(deltaAt + seg * 2);
    const idRangeOffset = buf.readUInt16BE(rangeAt + seg * 2);

    if (startCode === 0xffff) continue;
    for (let code = startCode; code <= endCode && code <= 0xffff; code += 1) {
      let glyph: number;
      if (idRangeOffset === 0) {
        glyph = (code + idDelta) & 0xffff;
      } else {
        const glyphAddr =
          rangeAt + seg * 2 + idRangeOffset + (code - startCode) * 2;
        if (glyphAddr + 1 >= buf.length) continue;
        const raw = buf.readUInt16BE(glyphAddr);
        if (raw === 0) continue;
        glyph = (raw + idDelta) & 0xffff;
      }
      if (glyph) map.set(code, glyph);
    }
  }
}

function readFormat12(buf: Buffer, at: number, map: Map<number, number>): void {
  const nGroups = buf.readUInt32BE(at + 12);
  for (let i = 0; i < nGroups; i += 1) {
    const group = at + 16 + i * 12;
    const startCharCode = buf.readUInt32BE(group);
    const endCharCode = buf.readUInt32BE(group + 4);
    const startGlyphCode = buf.readUInt32BE(group + 8);
    for (let code = startCharCode; code <= endCharCode; code += 1) {
      map.set(code, startGlyphCode + (code - startCharCode));
    }
  }
}

function readAdvances(
  buf: Buffer,
  hmtx: { offset: number; length: number },
  loca: { offset: number; length: number },
  indexToLocFormat: number,
  numberOfHMetrics: number,
  numGlyphs: number,
): Int32Array {
  // Build a glyph-id → hmtx index map so glyphs past numberOfHMetrics reuse
  // the last advance (per spec).
  const advances = new Int32Array(numGlyphs);
  const last =
    numberOfHMetrics > 0
      ? buf.readUInt16BE(hmtx.offset + (numberOfHMetrics - 1) * 4)
      : 0;

  const hmtxEntries = new Int32Array(Math.min(numberOfHMetrics, numGlyphs));
  for (let i = 0; i < hmtxEntries.length; i += 1) {
    hmtxEntries[i] = buf.readUInt16BE(hmtx.offset + i * 4);
  }

  for (let glyph = 0; glyph < numGlyphs; glyph += 1) {
    const hmtxIndex = glyph < numberOfHMetrics ? glyph : numberOfHMetrics - 1;
    advances[glyph] =
      hmtxIndex >= 0 && hmtxEntries[hmtxIndex] !== undefined
        ? hmtxEntries[hmtxIndex]
        : last;
  }

  void loca;
  void indexToLocFormat;
  return advances;
}

function readPostScriptName(
  buf: Buffer,
  nameTable?: { offset: number; length: number },
): string | null {
  if (!nameTable) return null;
  const count = buf.readUInt16BE(nameTable.offset + 2);
  const stringOffset = buf.readUInt16BE(nameTable.offset + 4);
  let fallback: string | null = null;

  for (let i = 0; i < count; i += 1) {
    const record = nameTable.offset + 6 + i * 12;
    const platformID = buf.readUInt16BE(record);
    const nameID = buf.readUInt16BE(record + 6);
    const length = buf.readUInt16BE(record + 8);
    const offset = buf.readUInt16BE(record + 10);
    if (nameID !== 6) continue;
    const at = nameTable.offset + stringOffset + offset;
    if (at + length > buf.length) continue;
    if (platformID === 3) {
      // Windows names are UTF-16BE; Buffer has no such encoding, so swap the
      // bytes into LE and decode.
      const utf16 = Buffer.from(buf.subarray(at, at + length));
      for (let i = 0; i + 1 < utf16.length; i += 2) {
        const b = utf16[i];
        utf16[i] = utf16[i + 1];
        utf16[i + 1] = b;
      }
      return utf16.toString('utf16le');
    }
    fallback = buf.toString('ascii', at, at + length);
  }
  return fallback;
}

/** Subset table: codepoint → advance, scaled to 1000 em. */
export function widthLookup(
  metrics: TtfMetrics,
): (code: number) => number | null {
  const scale = 1000 / metrics.unitsPerEm;
  return (code: number) => {
    const glyph = metrics.cmap.get(code);
    if (glyph == null) return null;
    const advance = metrics.advances[glyph];
    if (advance == null) return null;
    return Math.round(advance * scale);
  };
}
