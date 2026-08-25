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
exports.CreateRoutineService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const routine_entity_1 = require("../../../entities/routine/routine.entity");
const routine_status_enum_1 = require("../enums/routine-status.enum");
const patientAccess_service_1 = require("../../userProfile/services/patientAccess.service");
const caregiver_permission_enum_1 = require("../../userProfile/enums/caregiver-permission.enum");
/**
 * CreateRoutineService (ROU-001).
 *
 * ROU-001: Routine ownership is canonical.
 *   - `owner_user_id` (Actor) is `actor.user_id`.
 *   - `patient_id` (Subject) is resolved by `PatientAccessService`.
 *
 * Self access: `actor.user_id == patient.user_id`.
 * Managed access: `PatientCaregiver` + required `EDIT_*` permission.
 * The legacy `recipient_id` field is preserved as nullable and
 * mirrors `patient_id` for backfill.
 */
let CreateRoutineService = class CreateRoutineService {
    constructor(routineRepo, patientAccess) {
        this.routineRepo = routineRepo;
        this.patientAccess = patientAccess;
    }
    async execute(actor, dto) {
        // ROU-001: resolve Patient via canonical access service.
        const patient = await this.patientAccess.resolvePatientForActor(actor, dto.patient_id, caregiver_permission_enum_1.CaregiverPermission.EDIT_ROUTINES);
        const routine = this.routineRepo.create({
            owner_user_id: actor.user_id,
            patient_id: patient.patient_id,
            recipient_id: patient.patient_id, // legacy mirror
            title: dto.title,
            description: dto.description ?? null,
            start_date: dto.start_date ? new Date(dto.start_date) : null,
            end_date: dto.end_date ? new Date(dto.end_date) : null,
            timezone: dto.timezone ?? patient.timezone ?? 'UTC',
            is_template: dto.is_template ?? false,
            status: routine_status_enum_1.RoutineStatus.DRAFT,
        });
        return this.routineRepo.save(routine);
    }
};
exports.CreateRoutineService = CreateRoutineService;
exports.CreateRoutineService = CreateRoutineService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(routine_entity_1.Routine)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        patientAccess_service_1.PatientAccessService])
], CreateRoutineService);
