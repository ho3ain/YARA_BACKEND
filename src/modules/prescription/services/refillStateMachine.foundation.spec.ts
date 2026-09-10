import { BadRequestException } from '@nestjs/common';

import { RefillStateMachineService } from './refillStateMachine.service';
import {
  REFILL_TERMINAL_STATUSES,
  REFILL_TRANSITIONS,
  type RefillRequestStatus,
} from '../../../entities/medication/refill-request.entity';

/**
 * OPS-060 gate — the authoritative refill transition graph. The vocabulary
 * is the LOCKED four-state one (OPS-004 added no INFO_REQUESTED/READY);
 * the signed Phase-6 decision: REJECTED and FULFILLED are terminal,
 * FULFILLED is irreversible, APPROVED→REJECTED exists (pre-delivery
 * reversal), REJECTED→APPROVED does not.
 */
describe('RefillStateMachineService (OPS-060)', () => {
  const machine = new RefillStateMachineService();

  it('allows exactly the locked graph: PENDING→APPROVED|REJECTED, APPROVED→FULFILLED|REJECTED', () => {
    expect(REFILL_TRANSITIONS.PENDING).toEqual(['APPROVED', 'REJECTED']);
    expect(REFILL_TRANSITIONS.APPROVED).toEqual(['FULFILLED', 'REJECTED']);
    expect(REFILL_TRANSITIONS.REJECTED).toEqual([]);
    expect(REFILL_TRANSITIONS.FULFILLED).toEqual([]);
  });

  it('the vocabulary is EXACTLY the locked four statuses (no INFO_REQUESTED/READY invented)', () => {
    const statuses = Object.keys(REFILL_TRANSITIONS).sort();
    expect(statuses).toEqual(['APPROVED', 'FULFILLED', 'PENDING', 'REJECTED']);
  });

  it('marks REJECTED and FULFILLED terminal', () => {
    expect(REFILL_TERMINAL_STATUSES).toEqual(['REJECTED', 'FULFILLED']);
    expect(machine.isTerminal('FULFILLED')).toBe(true);
    expect(machine.isTerminal('REJECTED')).toBe(true);
    expect(machine.isTerminal('PENDING')).toBe(false);
    expect(machine.isTerminal('APPROVED')).toBe(false);
  });

  it('accepts every legal transition', () => {
    const legal: Array<[RefillRequestStatus, RefillRequestStatus]> = [
      ['PENDING', 'APPROVED'],
      ['PENDING', 'REJECTED'],
      ['APPROVED', 'FULFILLED'],
      ['APPROVED', 'REJECTED'],
    ];
    for (const [from, to] of legal) {
      expect(() => machine.assertTransition(from, to)).not.toThrow();
    }
  });

  it('rejects every illegal transition with a stable 400', () => {
    const illegal: Array<[RefillRequestStatus, RefillRequestStatus]> = [
      ['PENDING', 'FULFILLED'],
      ['REJECTED', 'APPROVED'],
      ['REJECTED', 'PENDING'],
      ['REJECTED', 'FULFILLED'],
      ['FULFILLED', 'APPROVED'],
      ['FULFILLED', 'PENDING'],
      ['APPROVED', 'APPROVED'],
      ['PENDING', 'PENDING'],
    ];
    for (const [from, to] of illegal) {
      expect(() => machine.assertTransition(from, to)).toThrow(
        BadRequestException,
      );
    }
  });
});
