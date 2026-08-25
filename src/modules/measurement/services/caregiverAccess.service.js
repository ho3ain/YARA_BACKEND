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
exports.CaregiverAccessService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const patient_caregiver_entity_1 = require("src/entities/user-profiles/patient-caregiver.entity");
const typeorm_2 = require("typeorm");
let CaregiverAccessService = class CaregiverAccessService {
    constructor(repo) {
        this.repo = repo;
    }
    async assertAccess(caregiverId, patientId) {
        const exists = await this.repo.exist({
            where: {
                caregiver_id: caregiverId,
                patient_id: patientId,
                deleted_at: (0, typeorm_2.IsNull)(),
            },
        });
        if (!exists) {
            throw new common_1.ForbiddenException('No access to patient');
        }
    }
};
exports.CaregiverAccessService = CaregiverAccessService;
exports.CaregiverAccessService = CaregiverAccessService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(patient_caregiver_entity_1.PatientCaregiver)),
    __metadata("design:paramtypes", [typeorm_2.Repository])
], CaregiverAccessService);
