import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { CreateSymptomLogDto } from './createSymptomLog.dto';

async function validateDto(input: Record<string, unknown>) {
  return validate(plainToInstance(CreateSymptomLogDto, input), {
    whitelist: true,
  });
}

describe('CreateSymptomLogDto — Mood & Symptoms entry', () => {
  it('accepts a manual entry with no plan, mood, symptoms, or severity', async () => {
    const errors = await validateDto({
      plan_id: null,
      mood_score: null,
      note: null,
      items: [],
    });

    expect(errors).toEqual([]);
  });

  it('accepts a symptom item when severity is omitted', async () => {
    const errors = await validateDto({
      patient_id: '550e8400-e29b-41d4-a716-446655440000',
      logged_at: '2026-10-29T08:30:00.000Z',
      items: [{ symptom_id: '550e8400-e29b-41d4-a716-446655440001' }],
    });

    expect(errors).toEqual([]);
  });

  it('accepts the current entry severity boundaries 1 and 10 per symptom', async () => {
    const errors = await validateDto({
      logged_at: '2026-10-29T08:30:00.000Z',
      items: [
        {
          symptom_id: '550e8400-e29b-41d4-a716-446655440001',
          severity: 1,
        },
        {
          symptom_id: '550e8400-e29b-41d4-a716-446655440002',
          severity: 10,
        },
      ],
    });

    expect(errors).toEqual([]);
  });

  it('counts the note limit by Unicode code points, not UTF-16 code units', async () => {
    const atLimit = '😊'.repeat(200);
    const overLimit = '😊'.repeat(201);

    await expect(validateDto({ note: atLimit })).resolves.toEqual([]);
    const errors = await validateDto({ note: overLimit });
    expect(errors.map((error) => error.property)).toContain('note');
  });

  it('still rejects an explicitly supplied severity outside [0, 10]', async () => {
    const errors = await validateDto({
      items: [
        {
          symptom_id: '550e8400-e29b-41d4-a716-446655440001',
          severity: 11,
        },
      ],
    });

    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('items');
  });
});
