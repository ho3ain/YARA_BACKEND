import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AddPatientCaregiverDto } from '../dto/add-patient-caregiver.dto';
import {
  CaregiverPermission,
  normalizeCaregiverPermission,
} from './caregiver-permission.enum';

describe('CaregiverPermission registry', () => {
  it.each([
    ['view_profile', CaregiverPermission.VIEW_PROFILE],
    ['VIEW_MEDICATIONS', CaregiverPermission.VIEW_MEDICATIONS],
    [' edit_measurements ', CaregiverPermission.EDIT_MEASUREMENTS],
  ])('normalizes compatible permission %s', (input, expected) => {
    expect(normalizeCaregiverPermission(input)).toBe(expected);
  });

  it.each([undefined, null, '', 'manage_prescriptions', 'unknown'])(
    'rejects unknown permission %p',
    (input) => {
      expect(normalizeCaregiverPermission(input)).toBeNull();
    },
  );

  it('accepts and normalizes valid DTO permissions', async () => {
    const dto = plainToInstance(AddPatientCaregiverDto, {
      caregiver_id: '5f8f0eb1-1ba6-4f4e-b98b-42f973c54e11',
      permissions: ['VIEW_MEDICATIONS', 'edit_medications'],
    });

    await expect(validate(dto)).resolves.toHaveLength(0);
    expect(dto.permissions).toEqual([
      CaregiverPermission.VIEW_MEDICATIONS,
      CaregiverPermission.EDIT_MEDICATIONS,
    ]);
  });

  it('rejects invalid DTO permissions', async () => {
    const dto = plainToInstance(AddPatientCaregiverDto, {
      caregiver_id: '5f8f0eb1-1ba6-4f4e-b98b-42f973c54e11',
      permissions: ['view_medications', 'manage_prescriptions'],
    });

    expect(await validate(dto)).not.toHaveLength(0);
  });
});
