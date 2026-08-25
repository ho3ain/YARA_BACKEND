"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const prescription_entity_1 = require("../../../entities/prescription/prescription.entity");
/**
 * Validates the canonical entity-level contracts (PRE-004).
 * These constants are the source of truth for the state machine.
 */
describe('Prescription entity constants (PRE-004)', () => {
    it('every status has a transition entry', () => {
        const allStatuses = [
            'PENDING',
            'ACCEPTED',
            'REJECTED',
            'CONVERTED',
            'CANCELLED',
            'EXPIRED',
            'FILLED',
        ];
        for (const s of allStatuses) {
            expect(prescription_entity_1.PRESCRIPTION_TRANSITIONS).toHaveProperty(s);
            expect(Array.isArray(prescription_entity_1.PRESCRIPTION_TRANSITIONS[s])).toBe(true);
        }
    });
    it('terminal states have empty transition list', () => {
        for (const s of prescription_entity_1.PRESCRIPTION_TERMINAL_STATUSES) {
            expect(prescription_entity_1.PRESCRIPTION_TRANSITIONS[s]).toEqual([]);
        }
    });
    it('non-terminal states have at least one valid transition', () => {
        const nonTerminal = [
            'PENDING',
            'ACCEPTED',
        ];
        for (const s of nonTerminal) {
            expect(prescription_entity_1.PRESCRIPTION_TRANSITIONS[s].length).toBeGreaterThan(0);
        }
    });
    it('all valid transitions point to defined statuses', () => {
        const allStatuses = new Set([
            'PENDING',
            'ACCEPTED',
            'REJECTED',
            'CONVERTED',
            'CANCELLED',
            'EXPIRED',
            'FILLED',
        ]);
        for (const from of Object.keys(prescription_entity_1.PRESCRIPTION_TRANSITIONS)) {
            for (const to of prescription_entity_1.PRESCRIPTION_TRANSITIONS[from]) {
                expect(allStatuses.has(to)).toBe(true);
            }
        }
    });
});
