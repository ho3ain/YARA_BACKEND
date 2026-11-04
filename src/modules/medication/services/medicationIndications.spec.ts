import { NotFoundException } from '@nestjs/common';
import { MedicationCatalogService } from './medicationCatalog.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import type { Repository } from 'typeorm';
import type { Medication } from '../../../entities/medication/medication.entity';
import type { PatientMedication } from '../../../entities/medication/patient-medication.entity';

describe('medication catalog indications', () => {
  it('queries only the requested medication and returns curated rows unchanged', async () => {
    const query = jest
      .fn()
      .mockResolvedValue([
        { condition_id: 'c1', name: 'Condition', category: null },
      ]);
    const meds = {
      findOne: jest.fn().mockResolvedValue({ medication_id: 'm1' }),
      manager: { query },
    };
    const service = new MedicationCatalogService(
      meds as unknown as Repository<Medication>,
      {} as Repository<PatientMedication>,
      // Catalog-only surfaces never touch the patient record here; the RLS
      // context is only needed by deleteMedication's "is it in use?" probe.
      { withService: jest.fn() } as unknown as RlsContextService,
    );
    await expect(service.listIndications('m1')).resolves.toEqual([
      { condition_id: 'c1', name: 'Condition', category: null },
    ]);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('WHERE i.medication_id = $1'),
      ['m1'],
    );
  });
  it('fails for an unknown medication before querying associations', async () => {
    const query = jest.fn();
    const meds = {
      findOne: jest.fn().mockResolvedValue(null),
      manager: { query },
    };
    const service = new MedicationCatalogService(
      meds as unknown as Repository<Medication>,
      {} as Repository<PatientMedication>,
      // Catalog-only surfaces never touch the patient record here; the RLS
      // context is only needed by deleteMedication's "is it in use?" probe.
      { withService: jest.fn() } as unknown as RlsContextService,
    );
    await expect(service.listIndications('missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(query).not.toHaveBeenCalled();
  });
});
