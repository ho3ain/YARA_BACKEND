import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ALL_MESSAGE_KEYS,
  MESSAGE_CODES,
  renderMessage,
  resolveMessageLanguage,
} from './message-catalog';

describe('message catalog', () => {
  it('reads the account preference, ignoring region subtags', () => {
    expect(resolveMessageLanguage('en')).toBe('en');
    expect(resolveMessageLanguage('en-GB')).toBe('en');
    expect(resolveMessageLanguage('fa-IR')).toBe('fa');
  });

  it('falls back to Persian for an unknown or missing language', () => {
    expect(resolveMessageLanguage('zz')).toBe('fa');
    expect(resolveMessageLanguage(null)).toBe('fa');
    expect(resolveMessageLanguage(undefined)).toBe('fa');
  });

  it('has every message in every language, so nothing sends a raw key', () => {
    for (const language of ['fa', 'en']) {
      for (const key of ALL_MESSAGE_KEYS) {
        const text = renderMessage(language, key, { code: '123456' });
        expect(text.length).toBeGreaterThan(0);
        expect(text).not.toContain('{{');
        expect(text).not.toContain(key);
      }
    }
  });

  it('sends the export in the language the account chose', () => {
    const persian = renderMessage('fa', 'export.body', { rows: 12, tables: 3 });
    const english = renderMessage('en', 'export.body', { rows: 12, tables: 3 });
    expect(persian).toContain('12 رکورد در 3 جدول');
    expect(persian).toContain('سلام');
    expect(english).toContain('12 rows across 3 tables');
    expect(persian).not.toEqual(english);
  });

  it('never re-scans interpolated values for placeholders', () => {
    const text = renderMessage('en', 'challenge.body.pin', {
      code: '{{code}}',
    });
    expect(text).toContain('{{code}}');
  });
});

describe('OPS-101 message codes and catalog hygiene', () => {
  it('declares no duplicate catalog keys (source-level, not object semantics)', () => {
    const source = readFileSync(join(__dirname, 'message-catalog.ts'), 'utf8');
    // Quoted object keys may contain letters, digits, dots and underscores.
    const keyRegex = /['"]([A-Za-z][A-Za-z0-9._]*[A-Za-z0-9])['"]\s*:/g;
    const messagesStart = source.indexOf('const MESSAGES');
    const renderStart = source.indexOf('export function renderMessage');
    const block = source.slice(messagesStart, renderStart);
    const faStart = block.indexOf('fa: {');
    const enStart = block.indexOf('en: {');
    const perLanguage = [
      [...block.slice(faStart, enStart).matchAll(keyRegex)].map((m) => m[1]),
      [...block.slice(enStart).matchAll(keyRegex)].map((m) => m[1]),
    ];
    // Each language lists every key exactly once — no dupes, no gaps.
    for (const names of perLanguage) {
      expect(names.length).toBe(ALL_MESSAGE_KEYS.length);
      expect(new Set(names).size).toBe(ALL_MESSAGE_KEYS.length);
      expect(new Set(names)).toEqual(new Set(ALL_MESSAGE_KEYS));
    }
  });

  it('declares unique, well-shaped message codes', () => {
    expect(new Set(MESSAGE_CODES).size).toBe(MESSAGE_CODES.length);
    for (const code of MESSAGE_CODES) {
      expect(code).toMatch(/^[A-Z]+\.[A-Z0-9_]+$/);
    }
  });

  it('keeps the catalog codes the modules actually emit (spot checks)', () => {
    const emitted = [
      'AUTH.PASSWORD_MIN_LENGTH',
      'AUTH.PHONE_E164_FORMAT',
      'ORGANIZATION.KIND_NOT_ALLOWED',
      'PHARMACY.INVITE_EMAIL_INVALID',
      'SHARE.CODE_INVALID',
      'SHARE.CODE_MALFORMED',
      'SHARE.SCOPE_DENIED',
      'EXPORT.FUTURE_MONTH_FORBIDDEN',
    ];
    for (const code of emitted) {
      expect(MESSAGE_CODES).toContain(code);
    }
  });

  it('renders placeholders only when params are given, empty string otherwise', () => {
    const filled = renderMessage('fa', 'notification.refill.status.body', {
      from: 'A',
      to: 'B',
    });
    expect(filled).toContain('A');
    const empty = renderMessage('fa', 'notification.refill.status.body', {});
    expect(empty).not.toContain('{{');
    const english = renderMessage('en', 'verification.rejected.body', {
      name: 'X',
      note: 'Y',
    });
    expect(english).toContain('X');
    const bare = renderMessage('en', 'verification.rejected.body', {});
    expect(bare).not.toContain('{{');
  });

  it('fails deterministically on an unknown key instead of sending a raw key', () => {
    expect(() => renderMessage('fa', 'not.a.key' as never)).toThrow();
  });
});
