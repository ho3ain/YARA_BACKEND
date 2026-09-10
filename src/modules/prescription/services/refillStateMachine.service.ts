import { BadRequestException, Injectable } from '@nestjs/common';

import {
  REFILL_TERMINAL_STATUSES,
  REFILL_TRANSITIONS,
  type RefillRequestStatus,
} from '../../../entities/medication/refill-request.entity';

/**
 * Refill State Machine (OPS-060) — the authoritative transition authority
 * for `pharmacy.refill_requests`, mirroring the PrescriptionStateMachine
 * architecture (PRE-004 / OPS-042 pattern):
 *
 *   1. Read the current RefillRequest with its current status.
 *   2. assertTransition(current, next) — 400 on an illegal move.
 *   3. UPDATE refill_requests SET status = next
 *      WHERE id = :id AND status = :current  → atomic.
 *   4. affected = 0 ⇒ the row changed concurrently ⇒ 409 REFILL_CHANGED.
 *
 * The machine is intentionally NON-MUTATING: the caller persists. No
 * service may assign `refill.status = ...` outside this mechanism (static
 * audit: the only status writes are create-default PENDING, this machine's
 * gated updates, and none in migrations).
 */
@Injectable()
export class RefillStateMachineService {
  /** True if `from` is terminal (REJECTED | FULFILLED) — no outgoing moves. */
  isTerminal(status: RefillRequestStatus): boolean {
    return REFILL_TERMINAL_STATUSES.includes(status);
  }

  /** The legal next statuses from `from` (empty for terminal states). */
  validNextStatuses(
    from: RefillRequestStatus,
  ): ReadonlyArray<RefillRequestStatus> {
    return REFILL_TRANSITIONS[from] ?? [];
  }

  /**
   * Throws BadRequestException when `from → to` is not a legal transition.
   * Terminal/already-moved states are the CALLER's 409 REFILL_CHANGED
   * concern (stale writer), not a validation error — the caller checks
   * `isTerminal`/same-status BEFORE calling this.
   */
  assertTransition(from: RefillRequestStatus, to: RefillRequestStatus): void {
    const allowed = this.validNextStatuses(from);
    if (!allowed.includes(to)) {
      throw new BadRequestException(
        `Illegal refill transition: ${from} -> ${to}. Allowed: ${allowed.join(', ') || '(none)'}`,
      );
    }
  }
}
