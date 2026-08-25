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
exports.PharmacyPrescriptionService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const prescription_entity_1 = require("../../../entities/prescription/prescription.entity");
const prescription_item_entity_1 = require("../../../entities/prescription/prescription-item.entity");
const medication_entity_1 = require("../../../entities/medication/medication.entity");
const pharmacyManagement_service_1 = require("./pharmacyManagement.service");
let PharmacyPrescriptionService = class PharmacyPrescriptionService {
    constructor(prescriptionRepo, itemRepo, medicationRepo, dataSource, pharmacyService) {
        this.prescriptionRepo = prescriptionRepo;
        this.itemRepo = itemRepo;
        this.medicationRepo = medicationRepo;
        this.dataSource = dataSource;
        this.pharmacyService = pharmacyService;
    }
    async createPrescriptionWithItems(dto) {
        const pharmacy = await this.pharmacyService.getPharmacyOrFail(dto.pharmacy_id);
        if (!dto.items?.length) {
            throw new common_1.BadRequestException('items are required');
        }
        const medIds = dto.items.map((item) => item.medication_id);
        if (new Set(medIds).size !== medIds.length) {
            throw new common_1.BadRequestException('Duplicate medications in prescription');
        }
        const meds = await this.medicationRepo.findBy({
            medication_id: (0, typeorm_2.In)(medIds),
        });
        if (meds.length !== medIds.length) {
            throw new common_1.NotFoundException('Some medications not found');
        }
        return this.dataSource.transaction(async (manager) => {
            const prescription = manager
                .getRepository(prescription_entity_1.Prescription)
                .create({
                pharmacy_id: pharmacy.pharmacy_id,
                patient_id: dto.patient_id,
                doctor_name: dto.doctor_name,
                doctor_license: dto.doctor_license,
                prescription_date: dto.prescription_date,
                notes: dto.notes,
                status: dto.status?.toUpperCase() ?? 'PENDING',
            });
            const savedPrescription = await manager.save(prescription);
            const items = dto.items.map((item) => manager.getRepository(prescription_item_entity_1.PrescriptionItem).create({
                prescription_id: savedPrescription.prescription_id,
                medication_id: item.medication_id,
                custom_name: item.custom_name,
                quantity: item.quantity,
                dosage: item.dosage,
                duration: item.duration,
                instructions: item.instructions,
                filled_quantity: 0,
                is_filled: false,
            }));
            await manager.insert(prescription_item_entity_1.PrescriptionItem, items);
            return savedPrescription;
        });
    }
    async getPrescriptionById(prescription_id) {
        const prescription = await this.prescriptionRepo.findOne({
            where: { prescription_id },
            relations: ['items'],
        });
        if (!prescription) {
            throw new common_1.NotFoundException('Prescription not found');
        }
        return prescription;
    }
};
exports.PharmacyPrescriptionService = PharmacyPrescriptionService;
exports.PharmacyPrescriptionService = PharmacyPrescriptionService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(prescription_entity_1.Prescription)),
    __param(1, (0, typeorm_1.InjectRepository)(prescription_item_entity_1.PrescriptionItem)),
    __param(2, (0, typeorm_1.InjectRepository)(medication_entity_1.Medication)),
    __param(3, (0, typeorm_1.InjectDataSource)()),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.DataSource,
        pharmacyManagement_service_1.PharmacyManagementService])
], PharmacyPrescriptionService);
