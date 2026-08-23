import { Repository } from 'typeorm';
import { MedicationAdherence } from '../../../entities/medication/medication-adherence.entity';
import { AdherenceStatus } from '../enums/adherence-status.enum';
import { MedicationAdherenceSyncService } from './medicationAdherence.service';

describe('MedicationAdherence occurrence ownership', () => {
  it('matches and updates an occurrence without reading expected_at from Plan', async () => {
    const occurrence = {
      adherence_id: 'a1',
      patient_medication_id: 'pm1',
      medication_plan_id: 'plan1',
      expected_at: new Date('2026-08-23T08:00:00Z'),
      taken_at: null,
      status: AdherenceStatus.PENDING,
    } as MedicationAdherence;
    const query = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      setParameter: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(occurrence),
    };
    const repository = {
      createQueryBuilder: jest.fn().mockReturnValue(query),
      save: jest.fn((value: MedicationAdherence) => Promise.resolve(value)),
    };
    const service = new MedicationAdherenceSyncService(
      repository as unknown as Repository<MedicationAdherence>,
    );

    const result = await service.syncTakenDose({
      patientMedicationId: 'pm1',
      medicationPlanId: 'plan1',
      takenAt: new Date('2026-08-23T08:10:00Z'),
    });

    expect(result).toEqual(
      expect.objectContaining({ synced: true, status: AdherenceStatus.TAKEN }),
    );
    expect(repository.save).toHaveBeenCalledWith(occurrence);
  });
});
