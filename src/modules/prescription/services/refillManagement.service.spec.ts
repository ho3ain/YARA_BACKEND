import { readFileSync } from 'fs';
import { join } from 'path';

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';

import { RefillManagementService } from './refillManagement.service';
import { RefillStateMachineService } from './refillStateMachine.service';
import type { RefillRequest } from '../../../entities/medication/refill-request.entity';

/**
 * OPS-060 gate — the refill lifecycle management surface: state-machine
 * gating, ATOMIC gated updates (WHERE id AND status), 409 REFILL_CHANGED on
 * races and terminal states, membership-based scoping (the deprecated
 * Pharmacist.pharmacy_id is NOT the boundary), transactional audit, and
 * best-effort idempotency-keyed patient notifications.
 */

const refill = (over: Partial<RefillRequest> = {}): RefillRequest =>
  ({
    id: 'refill-1',
    patient_id: 'patient-1',
    patient_medication_id: 'pm-1',
    pharmacy_id: 'pharmacy-A',
    status: 'PENDING',
    note: null,
    created_at: new Date(),
    updated_at: new Date(),
    ...over,
  }) as RefillRequest;

function buildService() {
  const auditLog = jest.fn();
  auditLog.mockResolvedValue(undefined);
  const notificationCreate = jest.fn();
  notificationCreate.mockResolvedValue([]);

  const scopedRows: Record<string, RefillRequest> = {
    'refill-1': refill(),
    'refill-approved': refill({ id: 'refill-approved', status: 'APPROVED' }),
    'refill-fulfilled': refill({ id: 'refill-fulfilled', status: 'FULFILLED' }),
    'refill-rejected': refill({ id: 'refill-rejected', status: 'REJECTED' }),
    'refill-other-pharmacy': refill({
      id: 'refill-other-pharmacy',
      pharmacy_id: 'pharmacy-B',
    }),
  };

  const pharmacistContext = {
    getPharmacistWithPharmacy: jest.fn().mockResolvedValue({
      pharmacist: { pharmacist_id: 'ph-1' },
      pharmacyId: 'pharmacy-A',
    }),
  };

  const updateQb = {
    update: jest.fn().mockReturnThis(),
    set: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    execute: jest.fn(),
  };
  updateQb.execute.mockResolvedValue({ affected: 1 });

  const manager = {
    createQueryBuilder: jest.fn(() => updateQb),
    findOne: jest.fn(
      (
        _entity: unknown,
        opts: { where: { id: string } },
      ): Promise<RefillRequest | null> =>
        Promise.resolve(scopedRows[opts.where.id] ?? null),
    ),
  };

  const dataSource = {
    transaction: jest.fn((cb: (m: typeof manager) => Promise<unknown>) =>
      cb(manager),
    ),
    // Phase-11 repair: notifyPatient resolves the patient's LINKED auth
    // account before creating the in-app notification.
    query: jest.fn().mockResolvedValue([{ user_id: 'user-1' }]),
  };

  const refillRequestRepo = {
    createQueryBuilder: jest.fn(),
    findOne: jest.fn(
      ({ where }: { where: { id: string } }): Promise<RefillRequest | null> =>
        Promise.resolve(scopedRows[where.id] ?? null),
    ),
  };

  // Phase-2 queue projection dependencies: catalog names + patient refs.
  const medicationRepo = {
    find: jest.fn(async (): Promise<Array<Record<string, unknown>>> => []),
  };
  const connectionQuery = {
    getPatientRefs: jest.fn(async () => new Map<string, string>()),
  };

  const service = new RefillManagementService(
    pharmacistContext as never,
    new RefillStateMachineService(),
    { log: auditLog } as never,
    { create: notificationCreate } as never,
    refillRequestRepo as never,
    dataSource as never,
    medicationRepo as never,
    connectionQuery as never,
  );

  return {
    service,
    auditLog,
    notificationCreate,
    pharmacistContext,
    manager,
    updateQb,
    scopedRows,
    dataSource,
    refillRequestRepo,
    medicationRepo,
    connectionQuery,
  };
}

/** Typed finder over audit.log.mock.calls (mock.calls is any[]). */
const auditCall = (
  audit: jest.Mock,
  index: number,
): { action: string; payload: Record<string, unknown> } =>
  (
    audit.mock.calls as Array<
      [{ action: string; payload: Record<string, unknown> }]
    >
  )[index][0];

/** Typed finder over notifications.create.mock.calls (mock.calls is any[]). */
const notificationCall = (
  notifications: jest.Mock,
  index: number,
): { idempotency_key: string; user_id: string } =>
  (
    notifications.mock.calls as Array<
      [{ idempotency_key: string; user_id: string }]
    >
  )[index][0];

describe('RefillManagementService — lifecycle (OPS-060)', () => {
  it('1-2. PENDING → APPROVED and PENDING → REJECTED go through the gated atomic update', async () => {
    const { service, updateQb } = buildService();
    await service.approveRefill('pharmacist-1', 'refill-1', 'ready tomorrow');
    expect(updateQb.set).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'APPROVED' }),
    );
    expect(updateQb.where).toHaveBeenCalledWith(
      'id = :id AND status = :current',
      { id: 'refill-1', current: 'PENDING' },
    );

    const { service: s2, updateQb: u2 } = buildService();
    await s2.rejectRefill('pharmacist-1', 'refill-1', 'out of stock');
    expect(u2.set).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'REJECTED' }),
    );
    expect(u2.where).toHaveBeenCalledWith('id = :id AND status = :current', {
      id: 'refill-1',
      current: 'PENDING',
    });
  });

  it('3. APPROVED → FULFILLED is legal', async () => {
    const { service, updateQb } = buildService();
    await service.fulfillRefill('pharmacist-1', 'refill-approved');
    expect(updateQb.where).toHaveBeenCalledWith(
      'id = :id AND status = :current',
      { id: 'refill-approved', current: 'APPROVED' },
    );
  });

  it('4. an illegal non-terminal transition (PENDING → FULFILLED) is a 400 from the machine', async () => {
    const { service } = buildService();
    await expect(
      service.fulfillRefill('pharmacist-1', 'refill-1'),
    ).rejects.toThrow(BadRequestException);
  });

  it('5-6. FULFILLED is irreversible: approve/reject/fulfill again → 409 REFILL_CHANGED', async () => {
    const { service } = buildService();
    for (const attempt of [
      () => service.approveRefill('pharmacist-1', 'refill-fulfilled'),
      () => service.rejectRefill('pharmacist-1', 'refill-fulfilled', 'reason'),
      () => service.fulfillRefill('pharmacist-1', 'refill-fulfilled'),
    ]) {
      await expect(attempt()).rejects.toBeInstanceOf(ConflictException);
      await expect(attempt()).rejects.toMatchObject({
        response: { error_code: 'REFILL_CHANGED' },
      });
    }
  });

  it('REJECTED is terminal: no re-approval (409), per the signed decision', async () => {
    const { service } = buildService();
    await expect(
      service.approveRefill('pharmacist-1', 'refill-rejected'),
    ).rejects.toMatchObject({ response: { error_code: 'REFILL_CHANGED' } });
  });

  it('a same-status request (already approved) is a 409 stale-writer conflict', async () => {
    const { service } = buildService();
    await expect(
      service.approveRefill('pharmacist-1', 'refill-approved'),
    ).rejects.toMatchObject({ response: { error_code: 'REFILL_CHANGED' } });
  });

  it('reject REQUIRES a reason — 400 BadRequest (input validation), enforced before any load', async () => {
    const { service, pharmacistContext } = buildService();
    await expect(
      service.rejectRefill('pharmacist-1', 'refill-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.rejectRefill('pharmacist-1', 'refill-1', '   '),
    ).rejects.toMatchObject({
      response: { error_code: 'REFILL_REJECT_REASON_REQUIRED' },
    });
    expect(pharmacistContext.getPharmacistWithPharmacy).not.toHaveBeenCalled();
  });

  it('7-8. a race (affected = 0) surfaces 409 REFILL_CHANGED — the loser never overwrites', async () => {
    const { service, updateQb, manager } = buildService();
    updateQb.execute.mockResolvedValueOnce({ affected: 0 });
    await expect(
      service.approveRefill('pharmacist-1', 'refill-1'),
    ).rejects.toMatchObject({ response: { error_code: 'REFILL_CHANGED' } });
    // the gated WHERE is what makes the race safe
    expect(updateQb.where).toHaveBeenCalledWith(
      'id = :id AND status = :current',
      { id: 'refill-1', current: 'PENDING' },
    );
    expect(manager.findOne).not.toHaveBeenCalled(); // nothing was re-read as success
  });

  it('9. cross-pharmacy refill is 403 — never a silent success or empty read', async () => {
    const { service } = buildService();
    await expect(
      service.approveRefill('pharmacist-1', 'refill-other-pharmacy'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('10-12. authorization derives from MEMBERSHIP context; the deprecated pharmacy_id column is never consulted by this service', async () => {
    const { service, pharmacistContext } = buildService();
    // The context service is the ONLY scope source; a suspended membership
    // makes it throw before any refill row is touched (its own spec pins the
    // membership tiers; the deprecated column is a documented read-only
    // fallback INSIDE the context service, never here).
    await service.approveRefill('pharmacist-1', 'refill-1');
    expect(pharmacistContext.getPharmacistWithPharmacy).toHaveBeenCalledWith(
      'pharmacist-1',
    );
    const source = readFileSync(
      join(__dirname, 'refillManagement.service.ts'),
      'utf8',
    );
    expect(source).not.toMatch(/pharmacist\.pharmacy_id/);
    expect(source).not.toMatch(/Pharmacist\.pharmacy_id/);
  });

  it('13. duplicate PENDING stays blocked at creation (partial unique + pre-check)', () => {
    // The create-side guard lives in medication/refillRequest.service.ts
    // (pre-check 409 + UQ_refill_requests_pending_patient_medication);
    // its repaired spec asserts the conflict — here we pin the schema truth:
    const entitySource = readFileSync(
      join(__dirname, '../../../entities/medication/refill-request.entity.ts'),
      'utf8',
    );
    expect(entitySource).toContain(
      'UQ_refill_requests_pending_patient_medication',
    );
    // raw source carries escaped quotes; assert the stable prefix + PENDING
    expect(entitySource).toContain('"status" = ');
  });

  it('14. every transition audits pharmacy.refill.approve|reject|fulfill with the status change and note LENGTH (never the note text)', async () => {
    const { service, auditLog } = buildService();
    await service.approveRefill(
      'pharmacist-1',
      'refill-1',
      'secret pickup note',
    );
    expect(auditCall(auditLog, 0)).toMatchObject({
      entityType: 'refill_request',
      entityId: 'refill-1',
      action: 'pharmacy.refill.approve',
      userId: 'pharmacist-1',
      result: 'success',
      payload: {
        pharmacy_id: 'pharmacy-A',
        from_status: 'PENDING',
        to_status: 'APPROVED',
        patient_medication_id: 'pm-1',
        note_length: 'secret pickup note'.length,
      },
    });
    // the approve note TEXT is never audited
    expect(JSON.stringify(auditCall(auditLog, 0))).not.toContain(
      'secret pickup note',
    );

    const { service: s2, auditLog: a2 } = buildService();
    await s2.rejectRefill('pharmacist-1', 'refill-1', 'no stock this week');
    // OWNER-SIGNED Phase-6 decision: the REJECT audit carries the reason
    // verbatim (plus actor, refill id, status change; the audit service
    // stamps the timestamp) — disclosed in the Decision Log.
    expect(auditCall(a2, 0)).toMatchObject({
      action: 'pharmacy.refill.reject',
      payload: { reason: 'no stock this week' },
    });

    const { service: s3, auditLog: a3 } = buildService();
    await s3.fulfillRefill('pharmacist-1', 'refill-approved');
    expect(auditCall(a3, 0)).toMatchObject({
      action: 'pharmacy.refill.fulfill',
      payload: { from_status: 'APPROVED', to_status: 'FULFILLED' },
    });
  });

  it('15. the audit happens INSIDE the transition transaction (rolls back together)', async () => {
    const { service, auditLog, dataSource } = buildService();
    await service.approveRefill('pharmacist-1', 'refill-1');
    // the transaction callback ran the audit before resolving
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(auditLog).toHaveBeenCalledTimes(1);

    // and a failing transaction (race) leaves NO audit row behind
    const ctx2 = buildService();
    ctx2.updateQb.execute.mockResolvedValueOnce({ affected: 0 });
    await expect(
      ctx2.service.approveRefill('pharmacist-1', 'refill-1'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(ctx2.auditLog).not.toHaveBeenCalled();
  });

  it('16. the patient is notified in-app, idempotency-keyed per logical event; a notification failure never fails the mutation', async () => {
    const { service, notificationCreate } = buildService();
    await service.approveRefill('pharmacist-1', 'refill-1');
    // Phase-11 repair: the notification targets the patient's LINKED auth
    // account (user-1) — the old code passed the patient PROFILE id, which
    // can never satisfy the notifications FK, so the side effect never landed.
    expect(notificationCall(notificationCreate, 0)).toMatchObject({
      user_id: 'user-1',
      idempotency_key: 'pharmacy.refill:APPROVED:refill-1',
    });

    const ctx2 = buildService();
    ctx2.notificationCreate.mockRejectedValueOnce(new Error('down'));
    const result = await ctx2.service.approveRefill('pharmacist-1', 'refill-1');
    expect(result.success).toBe(true); // best-effort only

    // same logical event again → SAME key (dedupe), not a new identity
    expect(notificationCall(ctx2.notificationCreate, 0).idempotency_key).toBe(
      'pharmacy.refill:APPROVED:refill-1',
    );
  });

  it('17. the status vocabulary is unchanged for mobile consumers (/medication/my/refill-requests)', () => {
    // No new statuses were introduced — the four locked values only, so the
    // patient endpoint's contract is byte-compatible.
    const entitySource = readFileSync(
      join(__dirname, '../../../entities/medication/refill-request.entity.ts'),
      'utf8',
    );
    expect(entitySource).toMatch(
      /'PENDING' \| 'APPROVED' \| 'REJECTED' \| 'FULFILLED'/,
    );
    // negative check ignores doc comments that EXPLAIN the locked vocabulary
    const codeOnly = entitySource
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    expect(codeOnly).not.toMatch(/INFO_REQUESTED|'READY'/);
  });

  it('18. the service never assigns refill.status directly — every write is the gated update', () => {
    const source = readFileSync(
      join(__dirname, 'refillManagement.service.ts'),
      'utf8',
    );
    // no direct literal status assignment anywhere in the service
    expect(/\.status\s*=\s*'[^']*'/.test(source)).toBe(false);
    // and the only UPDATE is the gated one (id AND status)
    expect(source).toContain('update(RefillRequest)');
    expect(source).toContain('status = :current');
  });
});

describe('RefillManagementService — queue projection (Phase-2, PII minimization)', () => {
  const buildQueue = (rows: unknown[]) => {
    const ctx = buildService();
    ctx.pharmacistContext.getPharmacistWithPharmacy.mockResolvedValue({
      pharmacyId: 'pharmacy-A',
    });
    const qb: any = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn(async () => rows),
    };
    (ctx.refillRequestRepo as any).createQueryBuilder = jest.fn(() => qb);
    return { ...ctx, qb };
  };

  it('projects rows to the safe shape: patient_ref + medication_name, NO raw patient UUID', async () => {
    const row = refill({ id: 'refill-1' });
    (row as any).patientMedication = {
      custom_name: null,
      medication_id: 'med-1',
    };
    const { service, connectionQuery, medicationRepo } = buildQueue([row]);
    connectionQuery.getPatientRefs.mockResolvedValue(
      new Map([['patient-1', 'aa12bb34']]),
    );
    medicationRepo.find.mockResolvedValue([
      { medication_id: 'med-1', name: 'Metformin 500mg' },
    ]);

    const result = await service.getPharmacistRefillRequests('user-1');

    expect(result.pharmacy_id).toBe('pharmacy-A');
    expect(result.data).toHaveLength(1);
    expect(result.data[0]).toEqual(
      expect.objectContaining({
        id: 'refill-1',
        patient_ref: 'aa12bb34',
        patient_medication_id: 'pm-1',
        medication_name: 'Metformin 500mg',
        status: 'PENDING',
      }),
    );
    // The raw patient UUID never leaves the server on this surface.
    expect(result.data[0]).not.toHaveProperty('patient_id');
    expect(result.data[0]).not.toHaveProperty('pharmacy_id');
  });

  it("prefers the patient's custom medication label over the catalog name, and stays honest (null) when neither exists", async () => {
    const withCustom = refill({ id: 'r-custom' });
    (withCustom as any).patientMedication = {
      custom_name: 'قرص قند شبانه',
      medication_id: 'med-1',
    };
    const withoutName = refill({
      id: 'r-unknown',
      patient_medication_id: 'pm-x',
    });
    (withoutName as any).patientMedication = {
      custom_name: null,
      medication_id: 'med-unknown',
    };

    const { service, medicationRepo } = buildQueue([withCustom, withoutName]);
    medicationRepo.find.mockResolvedValue([
      { medication_id: 'med-1', name: 'Metformin 500mg' },
    ]);

    const result = await service.getPharmacistRefillRequests('user-1');
    expect(result.data[0].medication_name).toBe('قرص قند شبانه');
    expect(result.data[1].medication_name).toBeNull();
  });

  it('persists the reject reason on the row (note) so the UI can show WHY without a second call', async () => {
    const rejected = refill({
      id: 'refill-rejected',
      status: 'REJECTED',
      note: 'دارو در حال حاضر موجود نیست',
    });
    (rejected as any).patientMedication = null;
    const { service } = buildQueue([rejected]);

    const result = await service.getPharmacistRefillRequests('user-1');
    expect(result.data[0].note).toBe('دارو در حال حاضر موجود نیست');
    expect(result.data[0].medication_name).toBeNull();
    expect(result.data[0].patient_ref).toBeNull();
  });
});
