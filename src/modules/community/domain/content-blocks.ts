/**
 * YARA Care Community — Structured Content Block AST & Markdown Bridge.
 *
 * Provides a secure, deterministic AST for long-form medical articles and educational posts.
 * Raw HTML is prevented at the parser boundary. All URLs pass through safeUrl validation.
 */

export type BlogInline =
  | { t: 'text'; v: string }
  | { t: 'strong'; c: BlogInline[] }
  | { t: 'em'; c: BlogInline[] }
  | { t: 'code'; v: string }
  | { t: 'link'; href: string; c: BlogInline[] }
  | { t: 'br' };

export type BlogCalloutKind = 'note' | 'tip' | 'warning' | 'evidence';

export interface BlogListItem {
  c: BlogInline[];
  children?: { ordered: boolean; items: BlogListItem[] };
}

export type BlogBlock =
  | {
      type: 'heading';
      level: 2 | 3 | 4;
      id: string;
      text: string;
      c: BlogInline[];
    }
  | { type: 'paragraph'; c: BlogInline[] }
  | { type: 'list'; ordered: boolean; items: BlogListItem[] }
  | { type: 'quote'; kind: BlogCalloutKind | null; paragraphs: BlogInline[][] }
  | { type: 'code'; lang: string | null; code: string }
  | { type: 'image'; src: string; alt: string; caption: string | null }
  | {
      type: 'table';
      align: Array<'left' | 'center' | 'right' | null>;
      header: BlogInline[][];
      rows: BlogInline[][][];
    }
  | {
      type: 'reference_block';
      referenceId: string;
      citationIndex: number;
      title: string;
      doi?: string | null;
      pmid?: string | null;
      url?: string | null;
      evidenceType?: string | null;
    }
  | { type: 'hr' };

export interface BlogTocEntry {
  id: string;
  text: string;
  level: 2 | 3 | 4;
}

export interface BlogRenderedBody {
  blocks: BlogBlock[];
  toc: BlogTocEntry[];
  plainText: string;
  wordCount: number;
  readingMinutes: number;
}

export const READING_WORDS_PER_MINUTE = 200;

const ALLOWED_PROTOCOLS = ['http:', 'https:', 'mailto:', 'tel:'];

/**
 * Validates that a URL is safe. Prevents javascript:, data:, and control characters.
 */
export function safeUrl(raw: string): string | null {
  if (!raw) return null;
  const url = raw.trim();
  if (!url || /[\u0000-\u001f\u007f]/.test(url)) return null;
  if (url.startsWith('#')) return /^#[\p{L}\p{N}_-]+$/u.test(url) ? url : null;
  if (url.startsWith('/')) return url.startsWith('//') ? null : url;
  try {
    const parsed = new URL(url);
    return ALLOWED_PROTOCOLS.includes(parsed.protocol) ? parsed.href : null;
  } catch {
    return null;
  }
}

/**
 * Generates unicode-aware anchor ID for headings.
 */
export function headingAnchor(text: string): string {
  if (!text) return '';
  const base = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u200c\u200d]/g, '-')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'heading';
}

/**
 * Extracts plain text from inline nodes.
 */
export function inlineText(inlines: BlogInline[]): string {
  if (!inlines || !Array.isArray(inlines)) return '';
  return inlines
    .map((node) => {
      switch (node.t) {
        case 'text':
          return node.v;
        case 'code':
          return node.v;
        case 'strong':
        case 'em':
        case 'link':
          return inlineText(node.c);
        case 'br':
          return ' ';
        default:
          return '';
      }
    })
    .join('');
}

/**
 * Extracts plain text from an entire block tree.
 */
export function blocksPlainText(blocks: BlogBlock[]): string {
  if (!blocks || !Array.isArray(blocks)) return '';
  const pieces: string[] = [];

  for (const block of blocks) {
    switch (block.type) {
      case 'heading':
        pieces.push(block.text || inlineText(block.c));
        break;
      case 'paragraph':
        pieces.push(inlineText(block.c));
        break;
      case 'quote':
        for (const p of block.paragraphs) {
          pieces.push(inlineText(p));
        }
        break;
      case 'list': {
        const walkItems = (items: BlogListItem[]) => {
          for (const item of items) {
            pieces.push(inlineText(item.c));
            if (item.children) walkItems(item.children.items);
          }
        };
        walkItems(block.items);
        break;
      }
      case 'code':
        pieces.push(block.code);
        break;
      case 'table':
        for (const cell of block.header) pieces.push(inlineText(cell));
        for (const row of block.rows) {
          for (const cell of row) pieces.push(inlineText(cell));
        }
        break;
      case 'reference_block':
        pieces.push(`[${block.citationIndex}] ${block.title}`);
        break;
      case 'image':
      case 'hr':
      default:
        break;
    }
  }

  return pieces.filter(Boolean).join('\n\n');
}

/**
 * Parses inline markdown formatted text (**bold**, *italic*, `code`, [link](url)).
 */
export function parseInlineMarkdown(text: string): BlogInline[] {
  if (!text) return [];
  const inlines: BlogInline[] = [];
  let remaining = text;

  // Simple tokenizing loop for common inline patterns
  while (remaining.length > 0) {
    // 1. Link: [text](href)
    const linkMatch = remaining.match(/^\[([^\]]+)\]\(([^)]+)\)/);
    if (linkMatch) {
      const linkText = linkMatch[1];
      const rawHref = linkMatch[2];
      const validUrl = safeUrl(rawHref);
      inlines.push({
        t: 'link',
        href: validUrl || '#',
        c: parseInlineMarkdown(linkText),
      });
      remaining = remaining.slice(linkMatch[0].length);
      continue;
    }

    // 2. Bold: **text** or __text__
    const boldMatch = remaining.match(/^(\*\*|__)(.*?)\1/);
    if (boldMatch) {
      inlines.push({
        t: 'strong',
        c: parseInlineMarkdown(boldMatch[2]),
      });
      remaining = remaining.slice(boldMatch[0].length);
      continue;
    }

    // 3. Italic: *text* or _text_
    const italicMatch = remaining.match(/^(\*|_)(.*?)\1/);
    if (italicMatch && italicMatch[2]) {
      inlines.push({
        t: 'em',
        c: parseInlineMarkdown(italicMatch[2]),
      });
      remaining = remaining.slice(italicMatch[0].length);
      continue;
    }

    // 4. Code: `code`
    const codeMatch = remaining.match(/^`([^`]+)`/);
    if (codeMatch) {
      inlines.push({
        t: 'code',
        v: codeMatch[1],
      });
      remaining = remaining.slice(codeMatch[0].length);
      continue;
    }

    // Plain text chunk up to next special character
    const nextSpecial = remaining.search(/(\[|\*\*|__|\*|_|`)/);
    if (nextSpecial === -1) {
      inlines.push({ t: 'text', v: remaining });
      break;
    } else if (nextSpecial === 0) {
      // Unmatched single character
      inlines.push({ t: 'text', v: remaining[0] });
      remaining = remaining.slice(1);
    } else {
      inlines.push({ t: 'text', v: remaining.slice(0, nextSpecial) });
      remaining = remaining.slice(nextSpecial);
    }
  }

  return inlines;
}

/**
 * Parses Markdown source text into structured BlogBlocks.
 */
export function parseMarkdownToBlocks(markdown: string): BlogRenderedBody {
  if (!markdown) {
    return {
      blocks: [],
      toc: [],
      plainText: '',
      wordCount: 0,
      readingMinutes: 0,
    };
  }

  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: BlogBlock[] = [];
  const toc: BlogTocEntry[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // 1. Heading: ## H2, ### H3, #### H4
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const hashes = headingMatch[1].length;
      // Demote H1 to H2 because article title is H1
      const level = (hashes === 1 ? 2 : Math.min(hashes, 4)) as 2 | 3 | 4;
      const text = headingMatch[2].trim();
      const id = headingAnchor(text);
      const c = parseInlineMarkdown(text);
      blocks.push({ type: 'heading', level, id, text, c });
      toc.push({ id, text, level });
      i++;
      continue;
    }

    // 2. Horizontal Rule: --- or ***
    if (/^(\-{3,}|\*{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    // 3. Image: ![alt](src "caption")
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]+)")?\)/);
    if (imgMatch) {
      const alt = imgMatch[1] || '';
      const src = safeUrl(imgMatch[2]) || '';
      const caption = imgMatch[3] || null;
      blocks.push({ type: 'image', src, alt, caption });
      i++;
      continue;
    }

    // 4. Code Block: ```lang ... ```
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim() || null;
      i++;
      const codeLines: string[] = [];
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing ```
      blocks.push({ type: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    // 5. Quote / Callout Box: > [!NOTE] or > text
    if (trimmed.startsWith('>')) {
      let kind: BlogCalloutKind | null = null;
      const quoteParagraphs: BlogInline[][] = [];
      const quoteLines: string[] = [];

      while (i < lines.length && lines[i].trim().startsWith('>')) {
        let qLine = lines[i].trim().slice(1).trim();
        const calloutMatch = qLine.match(/^\[!(NOTE|TIP|WARNING|EVIDENCE)\]/i);
        if (calloutMatch) {
          kind = calloutMatch[1].toLowerCase() as BlogCalloutKind;
          qLine = qLine.replace(/^\[!(NOTE|TIP|WARNING|EVIDENCE)\]/i, '').trim();
        }
        if (qLine) quoteLines.push(qLine);
        i++;
      }

      if (quoteLines.length > 0) {
        quoteParagraphs.push(parseInlineMarkdown(quoteLines.join(' ')));
      }
      blocks.push({ type: 'quote', kind, paragraphs: quoteParagraphs });
      continue;
    }

    // 6. List Item: - item, * item, 1. item
    const listMatch = trimmed.match(/^(\*|-|\d+\.)\s+(.+)$/);
    if (listMatch) {
      const isOrdered = /^\d+\./.test(listMatch[1]);
      const items: BlogListItem[] = [];

      while (i < lines.length) {
        const curLine = lines[i].trim();
        const curMatch = curLine.match(/^(\*|-|\d+\.)\s+(.+)$/);
        if (!curMatch) break;
        items.push({ c: parseInlineMarkdown(curMatch[2]) });
        i++;
      }

      blocks.push({ type: 'list', ordered: isOrdered, items });
      continue;
    }

    // 7. Regular Paragraph
    const paragraphLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('#') &&
      !lines[i].trim().startsWith('>') &&
      !lines[i].trim().startsWith('```') &&
      !lines[i].trim().startsWith('---') &&
      !lines[i].trim().match(/^(\*|-|\d+\.)\s+/) &&
      !lines[i].trim().match(/^!\[/)
    ) {
      paragraphLines.push(lines[i].trim());
      i++;
    }

    if (paragraphLines.length > 0) {
      const pText = paragraphLines.join(' ');
      blocks.push({ type: 'paragraph', c: parseInlineMarkdown(pText) });
    }
  }

  const plainText = blocksPlainText(blocks);
  const words = plainText.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const readingMinutes = Math.max(1, Math.ceil(wordCount / READING_WORDS_PER_MINUTE));

  return {
    blocks,
    toc,
    plainText,
    wordCount,
    readingMinutes,
  };
}
