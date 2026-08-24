import {
  PRESCRIPTION_TRANSITIONS,
  PRESCRIPTION_TERMINAL_STATUSES,
  PrescriptionStatus,
} from '../../../entities/prescription/prescription.entity';

/**
 * Validates the canonical entity-level contracts (PRE-004).
 * These constants are the source of truth for the state machine.
 */
describe('Prescription entity constants (PRE-004)', () => {
  it('every status has a transition entry', () => {
    const allStatuses: PrescriptionStatus[] = [
      'PENDING',
      'ACCEPTED',
      'REJECTED',
      'CONVERTED',
      'CANCELLED',
      'EXPIRED',
      'FILLED',
    ];
    for (const s of allStatuses) {
      expect(PRESCRIPTION_TRANSITIONS).toHaveProperty(s);
      expect(Array.isArray(PRESCRIPTION_TRANSITIONS[s])).toBe(true);
    }
  });

  it('terminal states have empty transition list', () => {
    for (const s of PRESCRIPTION_TERMINAL_STATUSES) {
      expect(PRESCRIPTION_TRANSITIONS[s]).toEqual([]);
    }
  });

  it('non-terminal states have at least one valid transition', () => {
    const nonTerminal: PrescriptionStatus[] = [
      'PENDING',
      'ACCEPTED',
    ];
    for (const s of nonTerminal) {
      expect(PRESCRIPTION_TRANSITIONS[s].length).toBeGreaterThan(0);
    }
  });

  it('all valid transitions point to defined statuses', () => {
    const allStatuses = new Set<PrescriptionStatus>([
      'PENDING',
      'ACCEPTED',
      'REJECTED',
      'CONVERTED',
      'CANCELLED',
      'EXPIRED',
      'FILLED',
    ]);
    for (const from of Object.keys(PRESCRIPTION_TRANSITIONS) as PrescriptionStatus[]) {
      for (const to of PRESCRIPTION_TRANSITIONS[from]) {
        expect(allStatuses.has(to)).toBe(true);
      }
    }
  });
});
