import { ForbiddenException } from '@nestjs/common';
import { ConnectionRequestController } from './connectionRequest.controller';
import { ConnectionType } from '../enums/connection-type.enum';

/**
 * Pharmacy Phase-1 — the accept gate on the ONE shared connection contract.
 *
 * The Patient App and the Pharmacy Panel use the SAME endpoints (no parallel
 * system). PHARMACY-type accepts are hardened here:
 *   - role must be pharmacist (403 CONNECTION_PHARMACY_ROLE_REQUIRED)
 *   - the pharmacy scope is resolved server-side from the ACTIVE membership
 *     (PharmacistContextService — fail closed; never taken from input)
 *   - every other type keeps the exact V1 behavior
 */

function buildController(opts: {
  requestType?: ConnectionType;
  membershipError?: Error;
} = {}) {
  const requestService = {
    getById: jest.fn().mockResolvedValue({
      id: 'req-1',
      connection_type: opts.requestType ?? ConnectionType.PHARMACY,
      requested_permissions: ['view_prescriptions', 'manage_refills'],
    }),
  };

  const connectionService = {
    acceptRequest: jest.fn().mockResolvedValue({ id: 'conn-1' }),
  };

  const pharmacistContext = {
    getPharmacistWithPharmacy: opts.membershipError
      ? jest.fn().mockRejectedValue(opts.membershipError)
      : jest
          .fn()
          .mockResolvedValue({ pharmacist: {}, pharmacyId: 'pharmacy-a' }),
  };

  const controller = new ConnectionRequestController(
    requestService as never,
    connectionService as never,
    pharmacistContext as never,
  );

  return { controller, requestService, connectionService, pharmacistContext };
}

const PHARMACIST = { user_id: 'user-p', role: 'pharmacist' } as never;
const PATIENT = { user_id: 'user-x', role: 'patient' } as never;

describe('ConnectionRequestController.accept — pharmacy gate', () => {
  it('1. refuses a PHARMACY accept from a non-pharmacist role (403, stable code, nothing created)', async () => {
    const { controller, connectionService, pharmacistContext } =
      buildController();
    await expect(controller.accept('req-1', PATIENT)).rejects.toMatchObject({
      status: 403,
      response: expect.objectContaining({
        error_code: 'CONNECTION_PHARMACY_ROLE_REQUIRED',
      }),
    });
    expect(connectionService.acceptRequest).not.toHaveBeenCalled();
    expect(pharmacistContext.getPharmacistWithPharmacy).not.toHaveBeenCalled();
  });

  it('2. a pharmacist with an ACTIVE membership accepts with the membership pharmacy pinned (server-resolved scope)', async () => {
    const { controller, connectionService, pharmacistContext } =
      buildController();
    await controller.accept('req-1', PHARMACIST);
    expect(pharmacistContext.getPharmacistWithPharmacy).toHaveBeenCalledWith(
      'user-p',
    );
    expect(connectionService.acceptRequest).toHaveBeenCalledWith({
      requestId: 'req-1',
      acceptorAccountId: 'user-p',
      acceptorPersonId: 'user-p',
      acceptorPersonType: 'pharmacist',
      permissions: ['view_prescriptions', 'manage_refills'],
      pharmacyId: 'pharmacy-a',
    });
  });

  it('3. a pharmacist WITHOUT an active membership fails closed (403 from the canonical scope path, nothing created)', async () => {
    const { controller, connectionService } = buildController({
      membershipError: new ForbiddenException(
        'Pharmacist has no active pharmacy membership',
      ),
    });
    await expect(controller.accept('req-1', PHARMACIST)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(connectionService.acceptRequest).not.toHaveBeenCalled();
  });

  it('4. non-PHARMACY types keep the exact V1 accept path (caregiver unchanged) — and now persist the requested permissions', async () => {
    const { controller, connectionService, pharmacistContext } =
      buildController({ requestType: ConnectionType.CAREGIVER });
    await controller.accept('req-1', { user_id: 'user-c', role: 'caregiver' } as never);
    expect(pharmacistContext.getPharmacistWithPharmacy).not.toHaveBeenCalled();
    expect(connectionService.acceptRequest).toHaveBeenCalledWith({
      requestId: 'req-1',
      acceptorAccountId: 'user-c',
      acceptorPersonId: 'user-c',
      acceptorPersonType: 'caregiver',
      permissions: ['view_prescriptions', 'manage_refills'],
    });
  });
});
