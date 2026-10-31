import { validateIndicationImport } from './indication-import';
const med = '11111111-1111-4111-8111-111111111111';
const condition = '22222222-2222-4222-8222-222222222222';
const row = {
  medication_id: med,
  condition_id: condition,
  source_reference: 'Reviewed reference',
  reviewed_by: 'Reviewer',
  reviewed_at: '2026-01-01T00:00:00Z',
};
describe('reviewed catalog indication import', () => {
  it('accepts empty template and a reviewed relation', () => {
    expect(
      validateIndicationImport({ version: 1, conditions: [], indications: [] }),
    ).toEqual({ version: 1, conditions: [], indications: [] });
    expect(
      validateIndicationImport({
        version: 1,
        conditions: [
          { condition_id: condition, name: 'Condition', category: null },
        ],
        indications: [row],
      }).indications,
    ).toHaveLength(1);
  });
  it('rejects missing evidence, bad UUIDs and duplicate links', () => {
    expect(() =>
      validateIndicationImport({
        version: 1,
        conditions: [],
        indications: [{ ...row, source_reference: '' }],
      }),
    ).toThrow();
    expect(() =>
      validateIndicationImport({
        version: 1,
        conditions: [],
        indications: [{ ...row, medication_id: 'fake' }],
      }),
    ).toThrow();
    expect(() =>
      validateIndicationImport({
        version: 1,
        conditions: [],
        indications: [row, row],
      }),
    ).toThrow();
  });
});
