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
exports.DrugInteractionService = void 0;
exports.canonicalMedicationPair = canonicalMedicationPair;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const drug_interaction_entity_1 = require("../../../entities/medication/drug-interaction.entity");
const patient_medication_entity_1 = require("../../../entities/medication/patient-medication.entity");
function canonicalMedicationPair(medicationAId, medicationBId) {
    if (medicationAId === medicationBId) {
        throw new common_1.BadRequestException('A medication cannot interact with itself');
    }
    return medicationAId < medicationBId
        ? [medicationAId, medicationBId]
        : [medicationBId, medicationAId];
}
let DrugInteractionService = class DrugInteractionService {
    constructor(drugInteractionRepo, patientMedicationRepo) {
        this.drugInteractionRepo = drugInteractionRepo;
        this.patientMedicationRepo = patientMedicationRepo;
    }
    async createInteraction(input) {
        const [medication_a_id, medication_b_id] = canonicalMedicationPair(input.medication_a_id, input.medication_b_id);
        return this.drugInteractionRepo.save(this.drugInteractionRepo.create({
            ...input,
            medication_a_id,
            medication_b_id,
        }));
    }
    async checkInteractionsForNewMedication(patientId, newMedicationId) {
        const meds = await this.patientMedicationRepo.find({
            where: { patient_id: patientId, is_active: true },
            select: ['medication_id'],
        });
        const medicationIds = [
            ...new Set(meds
                .map((medication) => medication.medication_id)
                .filter((id) => id && id !== newMedicationId)),
        ];
        if (!medicationIds.length)
            return [];
        return this.drugInteractionRepo.find({
            where: [
                {
                    medication_a_id: newMedicationId,
                    medication_b_id: (0, typeorm_2.In)(medicationIds),
                },
                {
                    medication_b_id: newMedicationId,
                    medication_a_id: (0, typeorm_2.In)(medicationIds),
                },
            ],
            relations: ['medication_a', 'medication_b'],
        });
    }
};
exports.DrugInteractionService = DrugInteractionService;
exports.DrugInteractionService = DrugInteractionService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(drug_interaction_entity_1.DrugInteraction)),
    __param(1, (0, typeorm_1.InjectRepository)(patient_medication_entity_1.PatientMedication)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository])
], DrugInteractionService);
