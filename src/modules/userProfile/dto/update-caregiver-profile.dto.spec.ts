import { validate } from 'class-validator';

import { UpdateCaregiverProfileDto } from './update-caregiver-profile.dto';

/**
 * B8 — the caregiver avatar rides the SAME DTO enforcement as the patient
 * (P6 §9): format allowlist for the color, curated id allowlist for the icon,
 * explicit null-clear, and hostile payloads rejected at the door. The legacy
 * `profile_picture_url` field is untouched by this contract.
 */
async function validateAvatar(fields: {
  avatar_color?: string | null;
  avatar_icon?: string | null;
}) {
  const dto = new UpdateCaregiverProfileDto();
  dto.first_name = 'سارا';
  dto.last_name = 'محمدی';
  Object.assign(dto, fields);
  const errors = await validate(dto, { skipMissingProperties: true });
  return errors.filter(
    (error) =>
      error.property === 'avatar_color' || error.property === 'avatar_icon',
  );
}

describe('UpdateCaregiverProfileDto — avatar validation (B8)', () => {
  it('accepts a curated avatar (hex + allowlisted icon)', async () => {
    const errors = await validateAvatar({
      avatar_color: '#7358E8',
      avatar_icon: 'Heart',
    });
    expect(errors).toEqual([]);
  });

  it('accepts explicit null on both fields (clearing the avatar is valid)', async () => {
    const errors = await validateAvatar({
      avatar_color: null,
      avatar_icon: null,
    });
    expect(errors).toEqual([]);
  });

  it('accepts omitted avatar fields', async () => {
    const errors = await validateAvatar({});
    expect(errors).toEqual([]);
  });

  it('rejects a non-hex color (URL / svg / css injection attempts)', async () => {
    for (const hostile of [
      'https://evil.example/x.png',
      'url(#7358E8)',
      '<svg onload=alert(1)>',
      '7358E8',
      '#7358E',
      'red',
    ]) {
      const errors = await validateAvatar({ avatar_color: hostile });
      expect(errors).toHaveLength(1);
      expect(errors[0].property).toBe('avatar_color');
    }
  });

  it('rejects an icon id outside the curated allowlist', async () => {
    const errors = await validateAvatar({ avatar_icon: '../../etc/passwd' });
    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('avatar_icon');
  });
});
