import { Injectable, BadRequestException } from '@nestjs/common';
import {
  PRESCRIPTION_TRANSITIONS,
  PRESCRIPTION_TERMINAL_STATUSES,
  PrescriptionStatus,
} from '../../../entities/prescription/prescription.entity';

/**
 * Prescription State Machine (PRE-004).
 *
 * Centralized, canonical state machine for Prescription.
 *
 * Every status mutation MUST go through `assertTransition` so that
 * illegal transitions are rejected with a stable 400 error.
 *
 * `assertTransition` is intentionally non-mutating: the caller is
 * responsible for persisting the new status. The atomic update
 * pattern is:
 *
 *   1. Read current Prescription with current status.
 *   2. assertTransition(current, next)
 *   3. UPDATE prescription SET status = next WHERE id = :id AND status = :current
 *   4. If affected = 0, the row was changed concurrently → retry or 409.
 *
 * The step (3) is the database-enforced invariant that prevents
 * race conditions from producing illegal transitions.
 */
@Injectable()
export class PrescriptionStateMachineService {
  /**
   * Returns true if `from` is a terminal status (no transitions allowed).
   */
  isTerminal(status: PrescriptionStatus): boolean {
    return PRESCRIPTION_TERMINAL_STATUSES.includes(status);
  }

  /**
   * Returns the list of valid next statuses from `from`.
   */
  validNextStatuses(from: PrescriptionStatus): ReadonlyArray<PrescriptionStatus> {
    return PRESCRIPTION_TRANSITIONS[from] ?? [];
  }

  /**
   * Throws BadRequestException if the transition is not allowed.
   */
  assertTransition(
    from: PrescriptionStatus,
    to: PrescriptionStatus,
  ): void {
    if (this.isTerminal(from)) {
      throw new BadRequestException(
        `Prescription is in terminal state ${from}; cannot transition to ${to}`,
      );
    }
    const allowed = this.validNextStatuses(from);
    if (!allowed.includes(to)) {
      throw new BadRequestException(
        `Illegal prescription transition: ${from} -> ${to}. Allowed: ${allowed.join(', ') || '(none)'}`,
      );
    }
  }
}
