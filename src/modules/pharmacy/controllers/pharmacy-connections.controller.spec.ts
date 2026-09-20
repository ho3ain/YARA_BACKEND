import { PharmacyConnectionsController } from './pharmacy-connections.controller';
import { ConnectionRequestController } from '../../connection/controllers/connectionRequest.controller';
import { ConnectionStatus } from '../../connection/enums/connection-status.enum';

/**
 * Pharmacy Phase-1 — GET /pharmacy/connections.
 *
 * Tenant isolation: the scope is the membership-resolved pharmacy (the same
 * canonical OPS-012 path as the dashboard and the refill queue) — never an
 * input parameter. A pharmacy can only ever see its own connections.
 * Also pins the brute-force protection on the shared lookup endpoint.
 */

function buildController() {
  const connectionService = {
    listByPharmacy: jest.fn().mockResolvedValue([
      {
        id: 'conn-1',
        patient_ref: '90ab1234',
        connection_type: 'pharmacy',
        status: 'active',
        permissions_count: 2,
        created_at: '2026-09-02T08:00:00.000Z',
        revoked_at: null,
      },
    ]),
  };

  const pharmacistContext = {
    getPharmacistWithPharmacy: jest
      .fn()
      .mockResolvedValue({ pharmacist: {}, pharmacyId: 'pharmacy-a' }),
  };

  const controller = new PharmacyConnectionsController(
    connectionService as never,
    pharmacistContext as never,
  );

  return { controller, connectionService, pharmacistContext };
}

const PHARMACIST = { user_id: 'user-p', role: 'pharmacist' } as never;

describe('PharmacyConnectionsController — GET /pharmacy/connections', () => {
  it('1. scopes strictly to the membership-resolved pharmacy (cross-pharmacy reads impossible by construction)', async () => {
    const { controller, connectionService, pharmacistContext } =
      buildController();
    const out = await controller.list(PHARMACIST, {});

    expect(pharmacistContext.getPharmacistWithPharmacy).toHaveBeenCalledWith(
      'user-p',
    );
    expect(connectionService.listByPharmacy).toHaveBeenCalledWith('pharmacy-a', {
      status: undefined,
    });
    expect(out).toEqual({
      pharmacy_id: 'pharmacy-a',
      generated_at: expect.any(String),
      data: [
        expect.objectContaining({
          id: 'conn-1',
          patient_ref: '90ab1234',
          status: 'active',
        }),
      ],
    });
  });

  it('2. threads the optional status filter (DTO-validated enum) to the scoped query', async () => {
    const { controller, connectionService } = buildController();
    await controller.list(PHARMACIST, { status: ConnectionStatus.REVOKED });
    expect(connectionService.listByPharmacy).toHaveBeenCalledWith('pharmacy-a', {
      status: ConnectionStatus.REVOKED,
    });
  });

  it('3. brute-force protection is pinned on the shared lookup endpoint (5 attempts / minute)', () => {
    // @Throttle({default:{limit:5,ttl:60000}}) stores per-tracker metadata on
    // the method under `THROTTLER:LIMIT<tracker>` / `THROTTLER:TTL<tracker>`
    // (throttler v6 shape; the constants are not exported from the package
    // index, so the stable literal keys are pinned here).
    const lookup = ConnectionRequestController.prototype.lookup;
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', lookup)).toBe(5);
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', lookup)).toBe(60_000);
  });
});
