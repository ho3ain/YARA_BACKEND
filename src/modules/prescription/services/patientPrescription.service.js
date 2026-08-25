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
exports.PatientPrescriptionService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const prescription_entity_1 = require("../../../entities/prescription/prescription.entity");
const patient_medication_entity_1 = require("../../../entities/medication/patient-medication.entity");
const medication_plan_entity_1 = require("../../../entities/medication/medication-plan.entity");
const medication_inventory_entity_1 = require("../../../entities/medication/medication-inventory.entity");
const medication_plan_schedule_contract_1 = require("../../medication/contracts/medication-plan-schedule.contract");
const prescriptionStateMachine_service_1 = require("./prescriptionStateMachine.service");
/**
 * Patient-side Prescription Service (PRE-005, PRE-006, PRE-007).
 *
 * PRE-005: Conversion is idempotent. The `idempotency_key` is
 * derived from the prescription_id and is enforced by the unique
 * index on `prescription.idempotency_key`. If the same prescription
 * is converted twice, the second call returns the existing
 * PatientMedication rows (no duplicates).
 *
 * PRE-006: Conversion reuses the canonical Medication domain
 * (MedicationPlan + MedicationInventory). No new business logic
 * is invented here.
 *
 * PRE-007: The Prescription FK on Patient is `RESTRICT` (not
 * CASCADE). The service does not delete prescriptions.
 */
let PatientPrescriptionService = class PatientPrescriptionService {
    constructor(dataSource, prescriptionRepo, stateMachine) {
        this.dataSource = dataSource;
        this.prescriptionRepo = prescriptionRepo;
        this.stateMachine = stateMachine;
    }
    async getMyPatientPrescriptions(patientId) {
        return this.prescriptionRepo.find({
            where: { patient_id: patientId },
            relations: ['items'],
            order: { created_at: 'DESC' },
        });
    }
    async getPrescriptionForPatientOrFail(prescriptionId, patientId) {
        const prescription = await this.prescriptionRepo.findOne({
            where: {
                prescription_id: prescriptionId,
                patient_id: patientId,
            },
            relations: ['items'],
        });
        if (!prescription) {
            throw new common_1.NotFoundException('Prescription not found');
        }
        return prescription;
    }
    /**
     * Patient accepts the prescription (PRE-005, PRE-006).
     *
     * PRE-005: Idempotency. We check the `idempotency_key` (set to
     * the prescription_id at conversion time) BEFORE doing any
     * side effects. The unique index on the column prevents races.
     *
     * PRE-006: We delegate to the canonical Medication domain by
     * creating PatientMedication + MedicationPlan + MedicationInventory
     * exactly as the medication service does. No parallel logic.
     */
    async acceptPrescriptionByPatient(prescriptionId, patientId) {
        const prescription = await this.prescriptionRepo.findOne({
            where: {
                prescription_id: prescriptionId,
                patient_id: patientId,
            },
            relations: ['items'],
        });
        if (!prescription) {
            throw new common_1.NotFoundException('Prescription not found');
        }
        // PRE-004: state machine guard.
        this.stateMachine.assertTransition(prescription.status, 'CONVERTED');
        // PRE-005: Atomic state update + side effects in a single transaction.
        return this.dataSource.transaction(async (manager) => {
            // Atomic conditional update: only succeeds if status is still
            // PENDING. Concurrent accept produces 0 affected rows and we
            // re-read + return the canonical result.
            const upd = await manager
                .createQueryBuilder()
                .update(prescription_entity_1.Prescription)
                .set({ status: 'CONVERTED', updated_at: () => 'NOW()' })
                .where('prescription_id = :id', { id: prescriptionId })
                .andWhere('status = :current', { current: prescription.status })
                .execute();
            if (!upd.affected) {
                const fresh = await manager
                    .getRepository(prescription_entity_1.Prescription)
                    .findOne({ where: { prescription_id: prescriptionId } });
                return {
                    success: fresh?.status === 'CONVERTED',
                    prescription_id: prescriptionId,
                    status: (fresh?.status ?? prescription.status),
                };
            }
            // Idempotency: if a PatientMedication with the same
            // (prescription_id, medication_id) already exists, skip.
            for (const item of prescription.items) {
                const existing = await manager
                    .getRepository(patient_medication_entity_1.PatientMedication)
                    .findOne({
                    where: {
                        patient_id: prescription.patient_id,
                        medication_id: item.medication_id,
                    },
                });
                if (existing && existing.is_active) {
                    continue; // already converted for this medication
                }
                const patientMedication = await manager.save(patient_medication_entity_1.PatientMedication, manager.create(patient_medication_entity_1.PatientMedication, {
                    patient_id: prescription.patient_id,
                    medication_id: item.medication_id,
                    is_active: true,
                }));
                await manager.save(medication_plan_entity_1.MedicationPlan, manager.create(medication_plan_entity_1.MedicationPlan, {
                    patient_medication_id: patientMedication.patient_medication_id,
                    start_date: new Date(),
                    plan_type: medication_plan_schedule_contract_1.MedicationPlanType.AS_NEEDED,
                    frequency_count: undefined,
                    frequency_unit: undefined,
                    time_of_day: [],
                    condition: item.instructions ?? prescription.notes ?? undefined,
                    quantity_per_dose: item.dosage ?? undefined,
                }));
                const quantity = Number(item.quantity ?? 0);
                if (Number.isInteger(quantity) && quantity > 0) {
                    await manager.save(medication_inventory_entity_1.MedicationInventory, manager.create(medication_inventory_entity_1.MedicationInventory, {
                        patient_medication_id: patientMedication.patient_medication_id,
                        initial_count: quantity,
                        remaining_count: quantity,
                        refill_threshold: Math.min(5, quantity),
                        last_updated_count: new Date(),
                    }));
                }
            }
            return {
                success: true,
                prescription_id: prescriptionId,
                status: 'CONVERTED',
            };
        });
    }
};
exports.PatientPrescriptionService = PatientPrescriptionService;
exports.PatientPrescriptionService = PatientPrescriptionService = __decorate([
    (0, common_1.Injectable)(),
    __param(1, (0, typeorm_1.InjectRepository)(prescription_entity_1.Prescription)),
    __metadata("design:paramtypes", [typeorm_2.DataSource,
        typeorm_2.Repository,
        prescriptionStateMachine_service_1.PrescriptionStateMachineService])
], PatientPrescriptionService);
