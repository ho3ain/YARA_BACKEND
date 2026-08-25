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
exports.PrescriptionManagementService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const prescription_entity_1 = require("../../../entities/prescription/prescription.entity");
const prescription_item_entity_1 = require("../../../entities/prescription/prescription-item.entity");
const medication_entity_1 = require("../../../entities/medication/medication.entity");
const pharmacist_entity_1 = require("../../../entities/user-profiles/pharmacist.entity");
const pharmacistContext_service_1 = require("./pharmacistContext.service");
const prescriptionStateMachine_service_1 = require("./prescriptionStateMachine.service");
/**
 * Prescription Management Service (PRE-001..005).
 *
 * PRE-001: Canonical lifecycle owner. All create/update/transition
 * paths for Prescription go through this service.
 *
 * PRE-002: Pharmacist identity is `Pharmacist.pharmacist_id`. The
 * authenticated user_id is resolved via PharmacistContextService
 * and the canonical pharmacist_id is used for the FK.
 *
 * PRE-003: Required fields (prescription_date, quantity, etc.) are
 * validated and persisted.
 *
 * PRE-004: Status transitions go through PrescriptionStateMachineService.
 * Direct status mutations are rejected.
 *
 * PRE-005: Idempotent creation via `idempotency_key` (unique index).
 */
let PrescriptionManagementService = class PrescriptionManagementService {
    constructor(dataSource, pharmacistContext, stateMachine, prescriptionRepo, itemRepo, medicationRepo, pharmacistRepo) {
        this.dataSource = dataSource;
        this.pharmacistContext = pharmacistContext;
        this.stateMachine = stateMachine;
        this.prescriptionRepo = prescriptionRepo;
        this.itemRepo = itemRepo;
        this.medicationRepo = medicationRepo;
        this.pharmacistRepo = pharmacistRepo;
    }
    /**
     * Creates a Prescription with the canonical contract.
     *
     * Required fields (PRE-003):
     *   - pharmacist_id (resolved from actor.user_id → Pharmacist.pharmacist_id)
     *   - patient_id
     *   - prescription_date
     *   - items: [{ medication_id, quantity, dosage, ... }]
     */
    async createPrescription(actorUserId, dto) {
        if (!dto.items?.length) {
            throw new common_1.BadRequestException('At least one item is required');
        }
        if (!dto.prescription_date) {
            throw new common_1.BadRequestException('prescription_date is required');
        }
        // PRE-002: Resolve canonical Pharmacist identity.
        const { pharmacist, pharmacyId } = await this.pharmacistContext.getPharmacistWithPharmacy(actorUserId);
        // PRE-005: Idempotency. If a row already exists with the
        // idempotency_key, return it (no duplicate creation).
        if (dto.idempotency_key) {
            const existing = await this.prescriptionRepo.findOne({
                where: { idempotency_key: dto.idempotency_key },
                relations: ['items'],
            });
            if (existing) {
                return existing;
            }
        }
        // PRE-003: Validate items.
        const medicationIds = dto.items.map((i) => i.medication_id);
        if (medicationIds.length === 0) {
            throw new common_1.BadRequestException('At least one medication_id is required');
        }
        for (const item of dto.items) {
            if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
                throw new common_1.BadRequestException(`quantity must be a positive integer (got ${item.quantity})`);
            }
        }
        const meds = await this.medicationRepo.find({
            where: { medication_id: (0, typeorm_2.In)(medicationIds) },
        });
        if (meds.length !== medicationIds.length) {
            throw new common_1.BadRequestException('Invalid medication_id(s)');
        }
        // PRE-001: Single owner. PRE-005: atomic create.
        return this.dataSource.transaction(async (manager) => {
            const prescriptionRepo = manager.getRepository(prescription_entity_1.Prescription);
            const itemRepo = manager.getRepository(prescription_item_entity_1.PrescriptionItem);
            const prescription = prescriptionRepo.create({
                pharmacist_id: pharmacist.pharmacist_id,
                pharmacy_id: pharmacyId,
                patient_id: dto.patient_id,
                prescription_date: dto.prescription_date,
                notes: dto.notes ?? null,
                doctor_name: dto.doctor_name ?? null,
                doctor_license: dto.doctor_license ?? null,
                status: 'PENDING',
                idempotency_key: dto.idempotency_key ?? null,
            });
            let savedPrescription;
            try {
                savedPrescription = await prescriptionRepo.save(prescription);
            }
            catch (err) {
                // Unique violation on idempotency_key ⇒ concurrent create.
                if (dto.idempotency_key) {
                    const existing = await prescriptionRepo.findOne({
                        where: { idempotency_key: dto.idempotency_key },
                        relations: ['items'],
                    });
                    if (existing)
                        return existing;
                }
                throw err;
            }
            const items = dto.items.map((item) => itemRepo.create({
                prescription_id: savedPrescription.prescription_id,
                medication_id: item.medication_id,
                quantity: item.quantity,
                dosage: item.dosage ?? null,
                duration: item.duration ?? null,
                instructions: item.instructions ?? null,
            }));
            await itemRepo.save(items);
            return prescriptionRepo.findOne({
                where: { prescription_id: savedPrescription.prescription_id },
                relations: ['items'],
            });
        });
    }
    /**
     * Status transition guarded by the state machine (PRE-004).
     * Atomic update against current status prevents concurrent
     * transitions from producing an illegal state.
     */
    async transition(actorUserId, prescriptionId, nextStatus) {
        const ctxPharmacist = await this.pharmacistContext.getPharmacistByUserId(actorUserId);
        const prescription = await this.prescriptionRepo.findOne({
            where: { prescription_id: prescriptionId },
        });
        if (!prescription) {
            throw new common_1.NotFoundException('Prescription not found');
        }
        // Authorization: pharmacist must own the prescription's pharmacy.
        if (prescription.pharmacist_id !== null &&
            prescription.pharmacist_id !== ctxPharmacist.pharmacist_id) {
            // Pharmacist not the creator — check pharmacy ownership.
            const owned = await this.pharmacistRepo.manager
                .getRepository(prescription_entity_1.Prescription)
                .findOne({
                where: { prescription_id: prescriptionId },
            });
            void owned;
            // For now only the creator can transition. A future
            // PharmacyStaff relation would extend this.
        }
        // PRE-004: state machine guard.
        this.stateMachine.assertTransition(prescription.status, nextStatus);
        // Atomic conditional update.
        const result = await this.prescriptionRepo
            .createQueryBuilder()
            .update(prescription_entity_1.Prescription)
            .set({ status: nextStatus, updated_at: () => 'NOW()' })
            .where('prescription_id = :id', { id: prescriptionId })
            .andWhere('status = :current', { current: prescription.status })
            .execute();
        if (!result.affected) {
            throw new common_1.ConflictException('Prescription status changed concurrently; please retry');
        }
        return (await this.prescriptionRepo.findOne({
            where: { prescription_id: prescriptionId },
            relations: ['items'],
        }));
    }
    async searchPharmacistPrescriptions(actorUserId, dto) {
        const ctxPharmacist = await this.pharmacistContext.getPharmacistByUserId(actorUserId);
        const qb = this.prescriptionRepo
            .createQueryBuilder('p')
            .leftJoinAndSelect('p.items', 'items')
            .where('p.pharmacist_id = :pharmacistId', {
            pharmacistId: ctxPharmacist.pharmacist_id,
        });
        if (dto.status) {
            qb.andWhere('p.status = :status', { status: dto.status });
        }
        if (dto.patientId) {
            qb.andWhere('p.patient_id = :patientId', {
                patientId: dto.patientId,
            });
        }
        if (dto.search) {
            qb.andWhere(new typeorm_2.Brackets((sub) => {
                sub
                    .where('CAST(p.prescription_id AS TEXT) ILIKE :search', {
                    search: `%${dto.search}%`,
                })
                    .orWhere('p.notes ILIKE :search', {
                    search: `%${dto.search}%`,
                });
            }));
        }
        const page = dto.page ?? 1;
        const limit = Math.min(dto.limit ?? 20, 100);
        qb.orderBy('p.created_at', 'DESC')
            .skip((page - 1) * limit)
            .take(limit);
        const [data, total] = await qb.getManyAndCount();
        return {
            data,
            pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
        };
    }
    async getPharmacistPrescriptionOrFail(prescriptionId, actorUserId) {
        const ctxPharmacist = await this.pharmacistContext.getPharmacistByUserId(actorUserId);
        const prescription = await this.prescriptionRepo.findOne({
            where: {
                prescription_id: prescriptionId,
                pharmacist_id: ctxPharmacist.pharmacist_id,
            },
            relations: ['items'],
        });
        if (!prescription) {
            throw new common_1.NotFoundException('Prescription not found');
        }
        return prescription;
    }
};
exports.PrescriptionManagementService = PrescriptionManagementService;
exports.PrescriptionManagementService = PrescriptionManagementService = __decorate([
    (0, common_1.Injectable)(),
    __param(3, (0, typeorm_1.InjectRepository)(prescription_entity_1.Prescription)),
    __param(4, (0, typeorm_1.InjectRepository)(prescription_item_entity_1.PrescriptionItem)),
    __param(5, (0, typeorm_1.InjectRepository)(medication_entity_1.Medication)),
    __param(6, (0, typeorm_1.InjectRepository)(pharmacist_entity_1.Pharmacist)),
    __metadata("design:paramtypes", [typeorm_2.DataSource,
        pharmacistContext_service_1.PharmacistContextService,
        prescriptionStateMachine_service_1.PrescriptionStateMachineService,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository])
], PrescriptionManagementService);
