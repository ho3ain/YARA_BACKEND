import { NotFoundException } from '@nestjs/common';

import { PharmacyMedicationInteractionsController } from './pharmacy-medication-interactions.controller';

/**
 * Pharmacy Phase-2 — GET /pharmacy/medication-interactions.
 *
 * The controller is a thin AUTHORIZATION wrapper around the ONE existing
 * interaction engine (DrugInteractionService): membership-scoped pharmacy
 * (server-derived, fail closed) + the Phase-1 ACTIVE connection gate. These
 * specs pin the wiring — the engine's own matching semantics are covered
 * where the engine lives.
 */
function buildController() {
  const pharmacistContext = {
    getPharmacistWithPharmacy: jest
      .fn()
      .mockResolvedValue({ pharmacist: {}, pharmacyId: 'pharmacy-a' }),
  };
  const connectionQuery = {
    assertConnectedPatient: jest
      .fn()
      .mockResolvedValue({ patient_user_id: 'u-1', patient_ref: '90ab1234' }),
  };
  const interactions = {
    checkInteractionsForNewMedication: jest.fn().mockResolvedValue([
      {
        id: 'di-1',
        severity: 'MODERATE',
        description: 'Monitor blood sugar',
        medication_a_id: 'med-a',
        medication_b_id: 'med-b',
        medication_a: { name: 'Warfarin' },
        medication_b: { name: 'Aspirin' },
      },
    ]),
  };

  const controller = new PharmacyMedicationInteractionsController(
    pharmacistContext as never,
    connectionQuery as never,
    interactions as never,
  );
  return { controller, pharmacistContext, connectionQuery, interactions };
}

const PHARMACIST = { user_id: 'user-p', role: 'pharmacist' } as never;

describe('PharmacyMedicationInteractionsController — GET /pharmacy/medication-interactions', () => {
  it('1. gates on the membership pharmacy + ACTIVE connection before consulting the engine', async () => {
    const { controller, pharmacistContext, connectionQuery, interactions } =
      buildController();

    const out = await controller.check(PHARMACIST, 'p-1', 'med-new');

    expect(pharmacistContext.getPharmacistWithPharmacy).toHaveBeenCalledWith(
      'user-p',
    );
    expect(connectionQuery.assertConnectedPatient).toHaveBeenCalledWith(
      'pharmacy-a',
      'p-1',
    );
    expect(interactions.checkInteractionsForNewMedication).toHaveBeenCalledWith(
      'p-1',
      'med-new',
    );
    expect(out.state).toBe('ok');
    expect(out.patient_ref).toBe('90ab1234');
    expect(out.interactions).toEqual([
      {
        id: 'di-1',
        severity: 'MODERATE',
        description: 'Monitor blood sugar',
        medication_a_id: 'med-a',
        medication_b_id: 'med-b',
        medication_a_name: 'Warfarin',
        medication_b_name: 'Aspirin',
      },
    ]);
  });

  it('2. an unconnected/other-org patient is a 404 and the engine is NEVER consulted (no medication probing)', async () => {
    const { controller, connectionQuery, interactions } = buildController();
    connectionQuery.assertConnectedPatient.mockRejectedValue(
      new NotFoundException({
        message: 'Patient not found',
        error_code: 'PATIENT_NOT_CONNECTABLE',
      }),
    );

    await expect(
      controller.check(PHARMACIST, 'p-other-org', 'med-new'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(
      interactions.checkInteractionsForNewMedication,
    ).not.toHaveBeenCalled();
  });

  it('3. an empty engine result stays an empty list — honest "nothing matched", never a fabricated claim', async () => {
    const { controller, interactions } = buildController();
    interactions.checkInteractionsForNewMedication.mockResolvedValue([]);

    const out = await controller.check(PHARMACIST, 'p-1', 'med-new');
    expect(out.state).toBe('ok');
    expect(out.interactions).toEqual([]);
  });

  it('4. a suspended/absent membership fails closed before anything else', async () => {
    const { controller, pharmacistContext, connectionQuery } =
      buildController();
    pharmacistContext.getPharmacistWithPharmacy.mockRejectedValue(
      new NotFoundException('No active membership'),
    );

    await expect(
      controller.check(PHARMACIST, 'p-1', 'med-new'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(connectionQuery.assertConnectedPatient).not.toHaveBeenCalled();
  });
});
