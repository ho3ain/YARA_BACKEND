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
exports.MedicationCatalogService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const medication_entity_1 = require("../../../entities/medication/medication.entity");
const patient_medication_entity_1 = require("../../../entities/medication/patient-medication.entity");
let MedicationCatalogService = class MedicationCatalogService {
    constructor(medicationRepo, patientMedicationRepo) {
        this.medicationRepo = medicationRepo;
        this.patientMedicationRepo = patientMedicationRepo;
    }
    async getMedicationOrFail(id) {
        const med = await this.medicationRepo.findOne({
            where: { medication_id: id },
        });
        if (!med) {
            throw new common_1.NotFoundException('Medication not found');
        }
        return med;
    }
    async listMedications(query) {
        const { q, brand, dosageForm, limit = 20, offset = 0, orderBy = 'name', orderDir = 'ASC', } = query;
        const allowedOrderFields = [
            'name',
            'brand_name',
            'dosage_form',
            'strength',
            'created_at',
            'updated_at',
        ];
        const safeOrderBy = allowedOrderFields.includes(orderBy) ? orderBy : 'name';
        const safeOrderDir = orderDir === 'DESC' ? 'DESC' : 'ASC';
        const qb = this.medicationRepo.createQueryBuilder('m');
        if (q) {
            qb.andWhere(`(m.name ILIKE :q OR m.generic_name ILIKE :q OR m.brand_name ILIKE :q OR m.manufacturer ILIKE :q)`, { q: `%${q}%` });
        }
        if (brand) {
            qb.andWhere('m.brand_name ILIKE :brand', { brand: `%${brand}%` });
        }
        if (dosageForm) {
            qb.andWhere('m.dosage_form = :dosageForm', { dosageForm });
        }
        qb.orderBy(`m.${safeOrderBy}`, safeOrderDir).skip(offset).take(limit);
        const [items, total] = await qb.getManyAndCount();
        return { items, total, limit, offset };
    }
    async createMedication(dto) {
        await this.ensureMedicationIsNotDuplicate(dto);
        const entity = this.medicationRepo.create({
            ...dto,
            warnings: dto.warnings ?? [],
        });
        return this.medicationRepo.save(entity);
    }
    async getMedicationById(id) {
        return this.getMedicationOrFail(id);
    }
    async updateMedication(id, dto) {
        const med = await this.getMedicationOrFail(id);
        await this.ensureMedicationIsNotDuplicate({
            name: dto.name ?? med.name,
            brand_name: dto.brand_name ?? med.brand_name ?? undefined,
            dosage_form: dto.dosage_form ?? med.dosage_form ?? undefined,
            strength: dto.strength ?? med.strength ?? undefined,
        }, id);
        Object.assign(med, dto);
        return this.medicationRepo.save(med);
    }
    async deleteMedication(id) {
        await this.getMedicationOrFail(id);
        const used = await this.patientMedicationRepo.exist({
            where: { medication_id: id },
        });
        if (used) {
            throw new common_1.BadRequestException('Medication is used by patients and cannot be deleted');
        }
        await this.medicationRepo.delete({ medication_id: id });
        return { deleted: true };
    }
    async ensureMedicationIsNotDuplicate(dto, excludeMedicationId) {
        const qb = this.medicationRepo
            .createQueryBuilder('m')
            .where('LOWER(m.name) = LOWER(:name)', { name: dto.name })
            .andWhere(`COALESCE(LOWER(m.brand_name), '') = COALESCE(LOWER(:brandName), '')`, { brandName: dto.brand_name ?? '' })
            .andWhere(`COALESCE(LOWER(m.dosage_form), '') = COALESCE(LOWER(:dosageForm), '')`, { dosageForm: dto.dosage_form ?? '' })
            .andWhere(`COALESCE(LOWER(m.strength), '') = COALESCE(LOWER(:strength), '')`, { strength: dto.strength ?? '' });
        if (excludeMedicationId) {
            qb.andWhere('m.medication_id != :excludeMedicationId', {
                excludeMedicationId,
            });
        }
        const exists = await qb.getExists();
        if (exists) {
            throw new common_1.ConflictException('Medication with same name, brand, dosage form and strength already exists');
        }
    }
};
exports.MedicationCatalogService = MedicationCatalogService;
exports.MedicationCatalogService = MedicationCatalogService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(medication_entity_1.Medication)),
    __param(1, (0, typeorm_1.InjectRepository)(patient_medication_entity_1.PatientMedication)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository])
], MedicationCatalogService);
