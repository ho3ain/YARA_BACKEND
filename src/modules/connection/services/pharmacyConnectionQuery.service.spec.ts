import { NotFoundException } from '@nestjs/common';

import {
  PATIENT_NOT_CONNECTABLE_CODE,
  PharmacyConnectionQueryService,
} from './pharmacyConnectionQuery.service';

/**
 * Phase-2 connection gate — the single bridge between the prescription
 * patient_id space (user_profiles.patients.patient_id) and the connection
 * target space (patients.user_id), and the single source of the opaque
 * patient_ref derivation used by every pharmacy surface.
 */
describe('PharmacyConnectionQueryService (Phase-2 connection gate)', () => {
  const build = () => {
    const connectionRepo = { count: jest.fn() } as any;
    const patientRepo = {
      findOne: jest.fn(),
      find: jest.fn(async () => []),
    } as any;
    const service = new PharmacyConnectionQueryService(
      connectionRepo,
      patientRepo,
    );
    return { service, connectionRepo, patientRepo };
  };

  describe('assertConnectedPatient', () => {
    it('404 PATIENT_NOT_CONNECTABLE when the patient row does not exist', async () => {
      const { service, patientRepo, connectionRepo } = build();
      patientRepo.findOne.mockResolvedValue(null);

      await expect(
        service.assertConnectedPatient('ph-1', 'missing'),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        service.assertConnectedPatient('ph-1', 'missing'),
      ).rejects.toMatchObject({
        response: { error_code: PATIENT_NOT_CONNECTABLE_CODE },
      });
      expect(connectionRepo.count).not.toHaveBeenCalled();
    });

    it('404 when the patient has no linked user account (unbridgeable to a connection)', async () => {
      const { service, patientRepo } = build();
      patientRepo.findOne.mockResolvedValue({
        patient_id: 'p-1',
        user_id: null,
      });

      await expect(
        service.assertConnectedPatient('ph-1', 'p-1'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('404 when no ACTIVE pharmacy connection exists (never connected / revoked / other pharmacy)', async () => {
      const { service, patientRepo, connectionRepo } = build();
      patientRepo.findOne.mockResolvedValue({
        patient_id: 'p-1',
        user_id: 'u-1',
      });
      connectionRepo.count.mockResolvedValue(0);

      await expect(
        service.assertConnectedPatient('ph-1', 'p-1'),
      ).rejects.toBeInstanceOf(NotFoundException);

      // The check is scoped by pharmacy + person + type + status — the
      // canonical Phase-1 columns, no re-implementation of their meaning.
      expect(connectionRepo.count).toHaveBeenCalledWith({
        where: [
          expect.objectContaining({
            pharmacy_id: 'ph-1',
            target_person_id: 'u-1',
            connection_type: 'pharmacy',
            status: 'active',
            revoked_at: expect.anything(),
            expires_at: expect.anything(),
          }),
          expect.objectContaining({
            pharmacy_id: 'ph-1',
            target_person_id: 'u-1',
            connection_type: 'pharmacy',
            status: 'active',
            revoked_at: expect.anything(),
            expires_at: expect.anything(),
          }),
        ],
      });
    });

    it('passes with the bridged identity + opaque ref when an ACTIVE connection exists', async () => {
      const { service, patientRepo, connectionRepo } = build();
      patientRepo.findOne.mockResolvedValue({
        patient_id: 'p-1',
        user_id: '11111111-2222-3333-4444-555566667777',
      });
      connectionRepo.count.mockResolvedValue(1);

      await expect(
        service.assertConnectedPatient('ph-1', 'p-1'),
      ).resolves.toEqual({
        patient_user_id: '11111111-2222-3333-4444-555566667777',
        patient_ref: '66667777',
      });
    });
  });

  describe('getPatientRefs (batch, no N+1)', () => {
    it('maps patient_id → ref in ONE query, skipping unbridgeable patients', async () => {
      const { service, patientRepo } = build();
      patientRepo.find.mockResolvedValue([
        { patient_id: 'p-1', user_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeffff0000' },
        { patient_id: 'p-2', user_id: null },
      ]);

      const refs = await service.getPatientRefs(['p-1', 'p-2', 'p-1', '']);

      expect(patientRepo.find).toHaveBeenCalledTimes(1);
      // last 8 hex chars of 'aaaaaaaabbbbccccddddeeeeffff0000'
      expect(refs.get('p-1')).toBe('ffff0000');
      expect(refs.has('p-2')).toBe(false);
      expect(refs.size).toBe(1);
    });

    it('short-circuits on an empty id list (no query at all)', async () => {
      const { service, patientRepo } = build();
      const refs = await service.getPatientRefs([]);
      expect(refs.size).toBe(0);
      expect(patientRepo.find).not.toHaveBeenCalled();
    });
  });

  describe('getPatientIdsByUserIds (reverse bridge, batch)', () => {
    it('maps user_id → patient_id in ONE query; unbridgeable users are absent', async () => {
      const { service, patientRepo } = build();
      patientRepo.find.mockResolvedValue([
        { patient_id: 'p-1', user_id: 'u-1' },
        { patient_id: 'p-3', user_id: 'u-3' },
      ]);

      const map = await service.getPatientIdsByUserIds([
        'u-1',
        'u-2',
        'u-3',
        'u-1',
      ]);

      expect(patientRepo.find).toHaveBeenCalledTimes(1);
      expect(map.get('u-1')).toBe('p-1');
      expect(map.get('u-3')).toBe('p-3');
      expect(map.has('u-2')).toBe(false);
      expect(map.size).toBe(2);
    });
  });
});
