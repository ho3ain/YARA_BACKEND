"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PrescriptionStatusService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const prescription_entity_1 = require("../../../entities/prescription/prescription.entity");
const prescriptionStateMachine_service_1 = require("../../prescription/services/prescriptionStateMachine.service");
/**
 * Pharmacy-side prescription status service.
 *
 * The canonical state machine is PrescriptionStateMachineService
 * (PRE-004). This service delegates to it AND uses atomic
 * conditional UPDATE to prevent race conditions (PH1-CONC-001).
 *
 * Atomicity contract:
 *   - `assertTransition` validates the from->to rule.
 *   - The actual mutation uses `UPDATE ... WHERE id = ? AND status = ?`
 *     so that concurrent transitions cannot silently overwrite each other.
 *   - If the update affects 0 rows, we re-read; if the row no longer
 *     exists -> 404, if its status changed -> 409 Conflict.
 */
let PrescriptionStatusService = class PrescriptionStatusService {
    constructor(prescriptionRepo, stateMachine) {
        this.prescriptionRepo = prescriptionRepo;
        this.stateMachine = stateMachine;
    }
    async updatePrescriptionStatus(prescription_id, nextStatus) {
        const current = await this.prescriptionRepo.findOne({
            where: { prescription_id },
        });
        if (!current) {
            throw new common_1.BadRequestException('Prescription not found');
        }
        this.stateMachine.assertTransition(current.status, nextStatus);
        // Atomic conditional UPDATE: prevents lost updates from
        // concurrent transitions (PH1-CONC-001).
        const updateResult = await this.prescriptionRepo
            .createQueryBuilder()
            .update(prescription_entity_1.Prescription)
            .set({ status: nextStatus })
            .where('prescription_id = :id AND status = :from', {
            id: prescription_id,
            from: current.status,
        })
            .execute();
        if (updateResult.affected === 0) {
            // Another writer changed the status between our READ and UPDATE.
            const fresh = await this.prescriptionRepo.findOne({
                where: { prescription_id },
            });
            if (!fresh) {
                throw new common_1.BadRequestException('Prescription not found');
            }
            throw new common_1.BadRequestException(`Prescription status changed concurrently (now ${fresh.status}); retry with fresh state`);
        }
        return this.prescriptionRepo.findOne({ where: { prescription_id } });
    }
    async approvePrescription(prescription_id) {
        return this.updatePrescriptionStatus(prescription_id, 'ACCEPTED');
    }
    async rejectPrescription(prescription_id, reason) {
        const current = await this.prescriptionRepo.findOne({
            where: { prescription_id },
        });
        if (!current) {
            throw new common_1.BadRequestException('Prescription not found');
        }
        this.stateMachine.assertTransition(current.status, 'REJECTED');
        // Atomic conditional UPDATE on both status AND notes to
        // prevent lost updates of either field (PH1-CONC-001).
        const newNotes = `${current.notes ?? ''}\nRejected reason: ${reason}`;
        const updateResult = await this.prescriptionRepo
            .createQueryBuilder()
            .update(prescription_entity_1.Prescription)
            .set({ status: 'REJECTED', notes: newNotes })
            .where('prescription_id = :id AND status = :from', {
            id: prescription_id,
            from: current.status,
        })
            .execute();
        if (updateResult.affected === 0) {
            const fresh = await this.prescriptionRepo.findOne({
                where: { prescription_id },
            });
            if (!fresh) {
                throw new common_1.BadRequestException('Prescription not found');
            }
            throw new common_1.BadRequestException(`Prescription status changed concurrently (now ${fresh.status}); retry with fresh state`);
        }
        return this.prescriptionRepo.findOne({ where: { prescription_id } });
    }
    async confirmPrescriptionByPatient(prescription_id) {
        return this.updatePrescriptionStatus(prescription_id, 'CONVERTED');
    }
};
exports.PrescriptionStatusService = PrescriptionStatusService;
exports.PrescriptionStatusService = PrescriptionStatusService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(prescription_entity_1.Prescription)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        prescriptionStateMachine_service_1.PrescriptionStateMachineService])
], PrescriptionStatusService);
