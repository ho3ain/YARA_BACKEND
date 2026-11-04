import { Repository } from 'typeorm';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { Caregiver } from '../../../entities/user-profiles/caregiver.entity';
import { Doctor } from '../../../entities/user-profiles/doctor.entity';
import { ConnectionRequestService } from '../services/connectionRequest.service';
import { ConnectionService } from '../services/connection.service';
import { PharmacistContextService } from '../../prescription/services/pharmacistContext.service';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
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

function buildController(
  opts: {
    requestType?: ConnectionType;
    membershipError?: Error;
  } = {},
) {
  const requestService = {
    getById: jest.fn().mockResolvedValue({
      id: 'req-1',
      connection_type: opts.requestType ?? ConnectionType.PHARMACY,
      requested_permissions:
        opts.requestType === ConnectionType.CAREGIVER
          ? ['view_medications']
          : ['view_prescriptions', 'manage_refills'],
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
          .mockResolvedValue({
            pharmacist: { pharmacist_id: 'pharmacist-profile' },
            pharmacyId: 'pharmacy-a',
          }),
  };

  const controller = new ConnectionRequestController(
    requestService as unknown as ConnectionRequestService,
    connectionService as unknown as ConnectionService,
    pharmacistContext as unknown as PharmacistContextService,
    {
      findOne: jest.fn().mockResolvedValue({ patient_id: 'patient-profile' }),
    } as unknown as Repository<Patient>,
    {
      findOne: jest
        .fn()
        .mockResolvedValue({ caregiver_id: 'caregiver-profile' }),
    } as unknown as Repository<Caregiver>,
    {
      findOne: jest.fn().mockResolvedValue({ doctor_id: 'doctor-profile' }),
    } as unknown as Repository<Doctor>,
  );

  return { controller, requestService, connectionService, pharmacistContext };
}

const PHARMACIST: AuthenticatedUser = {
  sub: 'user-p',
  user_id: 'user-p',
  role: UserRole.PHARMACIST,
};
const PATIENT: AuthenticatedUser = {
  sub: 'user-x',
  user_id: 'user-x',
  role: UserRole.PATIENT,
};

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
      acceptorPersonId: 'pharmacist-profile',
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

  it('4. caregiver accepts resolve the server-owned profile and retain requested permissions', async () => {
    const { controller, connectionService, pharmacistContext } =
      buildController({ requestType: ConnectionType.CAREGIVER });
    await controller.accept('req-1', {
      sub: 'user-c',
      user_id: 'user-c',
      role: UserRole.CAREGIVER,
    });
    expect(pharmacistContext.getPharmacistWithPharmacy).not.toHaveBeenCalled();
    expect(connectionService.acceptRequest).toHaveBeenCalledWith({
      requestId: 'req-1',
      acceptorAccountId: 'user-c',
      acceptorPersonId: 'caregiver-profile',
      acceptorPersonType: 'caregiver',
      permissions: ['view_medications'],
    });
  });
});
