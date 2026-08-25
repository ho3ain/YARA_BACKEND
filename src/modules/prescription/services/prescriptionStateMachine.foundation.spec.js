"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const prescriptionStateMachine_service_1 = require("./prescriptionStateMachine.service");
const common_1 = require("@nestjs/common");
describe('PrescriptionStateMachineService (PRE-004)', () => {
    const sm = new prescriptionStateMachine_service_1.PrescriptionStateMachineService();
    describe('isTerminal', () => {
        it('REJECTED, CONVERTED, CANCELLED, EXPIRED, FILLED are terminal', () => {
            expect(sm.isTerminal('REJECTED')).toBe(true);
            expect(sm.isTerminal('CONVERTED')).toBe(true);
            expect(sm.isTerminal('CANCELLED')).toBe(true);
            expect(sm.isTerminal('EXPIRED')).toBe(true);
            expect(sm.isTerminal('FILLED')).toBe(true);
        });
        it('PENDING and ACCEPTED are not terminal', () => {
            expect(sm.isTerminal('PENDING')).toBe(false);
            expect(sm.isTerminal('ACCEPTED')).toBe(false);
        });
    });
    describe('valid transitions', () => {
        it('PENDING → ACCEPTED is valid', () => {
            expect(() => sm.assertTransition('PENDING', 'ACCEPTED')).not.toThrow();
        });
        it('PENDING → REJECTED is valid', () => {
            expect(() => sm.assertTransition('PENDING', 'REJECTED')).not.toThrow();
        });
        it('PENDING → CONVERTED is valid', () => {
            expect(() => sm.assertTransition('PENDING', 'CONVERTED')).not.toThrow();
        });
        it('PENDING → FILLED is NOT valid (must go via ACCEPTED)', () => {
            expect(() => sm.assertTransition('PENDING', 'FILLED')).toThrow(common_1.BadRequestException);
        });
        it('ACCEPTED → FILLED is valid', () => {
            expect(() => sm.assertTransition('ACCEPTED', 'FILLED')).not.toThrow();
        });
    });
    describe('illegal transitions', () => {
        it('REJECTED → anything is rejected', () => {
            const targets = [
                'PENDING',
                'ACCEPTED',
                'REJECTED',
                'CONVERTED',
                'CANCELLED',
                'EXPIRED',
                'FILLED',
            ];
            for (const target of targets) {
                expect(() => sm.assertTransition('REJECTED', target)).toThrow(common_1.BadRequestException);
            }
        });
        it('CONVERTED → anything is rejected', () => {
            expect(() => sm.assertTransition('CONVERTED', 'PENDING')).toThrow(common_1.BadRequestException);
        });
        it('FILLED → PENDING is rejected', () => {
            expect(() => sm.assertTransition('FILLED', 'PENDING')).toThrow(common_1.BadRequestException);
        });
        it('PENDING → PENDING is rejected (no self-transition)', () => {
            expect(() => sm.assertTransition('PENDING', 'PENDING')).toThrow(common_1.BadRequestException);
        });
    });
});
