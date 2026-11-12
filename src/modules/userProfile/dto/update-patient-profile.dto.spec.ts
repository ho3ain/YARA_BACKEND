import { validate } from 'class-validator';

import { UpdatePatientProfileDto } from './update-patient-profile.dto';

/**
 * P6 §9 — the avatar fields are user-controlled input. The DTO is the
 * enforcement point: format allowlist for the color, id allowlist for the
 * icon, explicit null-clear, and hostile payloads rejected at the door.
 */
async function validateAvatar(fields: {
  avatar_color?: string | null;
  avatar_icon?: string | null;
}) {
  const dto = new UpdatePatientProfileDto();
  dto.first_name = 'علی';
  dto.last_name = 'کریمی';
  Object.assign(dto, fields);
  const errors = await validate(dto, { skipMissingProperties: true });
  return errors.filter(
    (error) =>
      error.property === 'avatar_color' || error.property === 'avatar_icon',
  );
}

describe('UpdatePatientProfileDto — avatar validation (P6 §9)', () => {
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

  it('rejects a color that is not strict #RRGGBB', async () => {
    for (const bad of ['#7358E', '7358E8', '#7358E88', 'red', '']) {
      const errors = await validateAvatar({ avatar_color: bad });
      expect(errors.map((e) => e.property)).toEqual(['avatar_color']);
    }
  });

  it('rejects injection-shaped color payloads (URL / SVG / CSS)', async () => {
    for (const hostile of [
      'url(https://evil.example/x.png)',
      '<svg onload=alert(1)>',
      'background:red',
      'javascript:alert(1)',
    ]) {
      const errors = await validateAvatar({ avatar_color: hostile });
      expect(errors.map((e) => e.property)).toEqual(['avatar_color']);
    }
  });

  it('rejects icon ids outside the curated allowlist', async () => {
    for (const bad of [
      'panda',
      'Bomb',
      '<script>',
      'user; DROP TABLE patients',
      '',
    ]) {
      const errors = await validateAvatar({ avatar_icon: bad });
      expect(errors.map((e) => e.property)).toEqual(['avatar_icon']);
    }
  });
});

describe('UpdatePatientProfileDto — partial PATCH (B-FIX contract)', () => {
  it('accepts an avatar-only PATCH — names are OPTIONAL on update', async () => {
    // The exact payload `useUpdatePatientAvatar` sends. Required names here
    // made every avatar save a guaranteed 400.
    const dto = new UpdatePatientProfileDto();
    dto.avatar_color = '#7358E8';
    dto.avatar_icon = 'Heart';
    const errors = await validate(dto, { skipMissingProperties: true });
    expect(errors).toEqual([]);
  });

  it('still rejects a present-but-empty name (length contract survives)', async () => {
    const dto = new UpdatePatientProfileDto();
    dto.first_name = '';
    const errors = await validate(dto, { skipMissingProperties: true });
    expect(errors.map((e) => e.property)).toContain('first_name');
  });
});
