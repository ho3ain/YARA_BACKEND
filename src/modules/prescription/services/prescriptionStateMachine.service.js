"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PrescriptionStateMachineService = void 0;
const common_1 = require("@nestjs/common");
const prescription_entity_1 = require("../../../entities/prescription/prescription.entity");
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
let PrescriptionStateMachineService = class PrescriptionStateMachineService {
    /**
     * Returns true if `from` is a terminal status (no transitions allowed).
     */
    isTerminal(status) {
        return prescription_entity_1.PRESCRIPTION_TERMINAL_STATUSES.includes(status);
    }
    /**
     * Returns the list of valid next statuses from `from`.
     */
    validNextStatuses(from) {
        return prescription_entity_1.PRESCRIPTION_TRANSITIONS[from] ?? [];
    }
    /**
     * Throws BadRequestException if the transition is not allowed.
     */
    assertTransition(from, to) {
        if (this.isTerminal(from)) {
            throw new common_1.BadRequestException(`Prescription is in terminal state ${from}; cannot transition to ${to}`);
        }
        const allowed = this.validNextStatuses(from);
        if (!allowed.includes(to)) {
            throw new common_1.BadRequestException(`Illegal prescription transition: ${from} -> ${to}. Allowed: ${allowed.join(', ') || '(none)'}`);
        }
    }
};
exports.PrescriptionStateMachineService = PrescriptionStateMachineService;
exports.PrescriptionStateMachineService = PrescriptionStateMachineService = __decorate([
    (0, common_1.Injectable)()
], PrescriptionStateMachineService);
