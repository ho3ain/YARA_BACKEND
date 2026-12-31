import { MedicationAdherenceQueryService } from './medicationAdherenceQuery.service';

describe('MedicationAdherenceQueryService.getPatientAdherence', () => {
  it('returns user-recorded intake logs (including notes, dose and appearance) instead of the projection', async () => {
    const recorded = [
      {
        adherence_id: 'log-1',
        patient_medication_id: 'pm-1',
        expected_at: '2026-05-10T04:30:00.000Z',
        taken_at: '2026-05-10T05:37:00.000Z',
        created_at: '2026-05-10T05:37:00.000Z',
        recorded_at: '2026-05-10T05:37:00.000Z',
        status: 'TAKEN',
        note: 'با شام خوردم',
        dose_taken: 2,
        scheduled_time: '09:00',
        appearance_icon: 'tablet_round',
        appearance_color: 'blue',
      },
      {
        adherence_id: 'log-2',
        patient_medication_id: 'pm-1',
        expected_at: '2026-05-09T04:30:00.000Z',
        taken_at: null,
        created_at: '2026-05-09T06:00:00.000Z',
        recorded_at: '2026-05-09T06:00:00.000Z',
        status: 'MISSED',
        note: null,
        dose_taken: null,
        scheduled_time: null,
        appearance_icon: 'tablet_round',
        appearance_color: 'blue',
      },
    ];

    const qb = {
      innerJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      clone: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(2),
      getRawMany: jest.fn().mockResolvedValue(recorded),
    };
    const repo = { createQueryBuilder: jest.fn().mockReturnValue(qb) };
    const rls = {
      withActor: jest.fn(async (fn: (manager: unknown) => unknown) =>
        fn({ getRepository: () => repo }),
      ),
    };
    const service = new MedicationAdherenceQueryService(
      {} as never,
      {} as never,
      rls as never,
    );

    const result = await service.getPatientAdherence('pm-1', {
      limit: 100,
    } as never);

    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({
      adherence_id: 'log-1',
      status: 'taken',
      note: 'با شام خوردم',
      dose_taken: 2,
      appearance_icon: 'tablet_round',
      appearance_color: 'blue',
    });
    expect(result.items[1]).toMatchObject({
      adherence_id: 'log-2',
      status: 'missed',
      recorded_at: '2026-05-09T06:00:00.000Z',
    });
    expect(qb.innerJoin).toHaveBeenCalledWith(
      expect.anything(),
      'patient_medication',
      expect.any(String),
    );
    expect(qb.select).toHaveBeenCalledWith(
      expect.arrayContaining([expect.stringContaining('intake.note AS note')]),
    );
    expect(result.meta).toMatchObject({ page: 1, limit: 100, total: 2 });
  });
});
