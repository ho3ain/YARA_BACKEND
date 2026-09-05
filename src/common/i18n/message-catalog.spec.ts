import {
  renderMessage,
  resolveMessageLanguage,
  type MessageKey,
} from './message-catalog';

const KEYS: MessageKey[] = [
  'export.subject',
  'export.body',
  'challenge.subject.pin',
  'challenge.body.pin',
  'challenge.subject.erase',
  'challenge.body.erase',
];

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
      for (const key of KEYS) {
        const text = renderMessage(language, key, { code: '123456' });
        expect(text.length).toBeGreaterThan(20);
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
