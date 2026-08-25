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
exports.CreateItemService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const routine_item_entity_1 = require("../../../entities/routine/routine-item.entity");
const routine_block_entity_1 = require("../../../entities/routine/routine-block.entity");
const routine_entity_1 = require("../../../entities/routine/routine.entity");
const reminder_sync_service_1 = require("./reminder-sync.service");
const patientAccess_service_1 = require("../../userProfile/services/patientAccess.service");
const caregiver_permission_enum_1 = require("../../userProfile/enums/caregiver-permission.enum");
/**
 * CreateItemService (ROU-001, ROU-004).
 *
 * ROU-001: Verifies actor is authorized for the parent Routine's
 * patient.
 * ROU-004: Delegates scheduling to the canonical Reminder Core
 * via ReminderSyncService.
 */
let CreateItemService = class CreateItemService {
    constructor(itemRepo, blockRepo, routineRepo, reminderSync, patientAccess) {
        this.itemRepo = itemRepo;
        this.blockRepo = blockRepo;
        this.routineRepo = routineRepo;
        this.reminderSync = reminderSync;
        this.patientAccess = patientAccess;
    }
    async execute(actor, blockId, dto) {
        const block = await this.blockRepo.findOne({
            where: { id: blockId },
        });
        if (!block) {
            throw new common_1.NotFoundException('Block not found');
        }
        const routine = await this.routineRepo.findOne({
            where: { id: block.routine_id },
        });
        if (!routine) {
            throw new common_1.NotFoundException('Parent routine not found');
        }
        if (!dto.schedule_config) {
            throw new common_1.BadRequestException('schedule_config is required');
        }
        // ROU-001: ownership check.
        const patient = await this.patientAccess.resolvePatientForActor(actor, routine.patient_id, caregiver_permission_enum_1.CaregiverPermission.EDIT_ROUTINES);
        const item = this.itemRepo.create({
            block_id: blockId,
            item_type: dto.item_type,
            reference_id: dto.reference_id ?? null,
            schedule_type: dto.schedule_type,
            schedule_config: dto.schedule_config,
            duration_minutes: dto.duration_minutes ?? null,
            instructions: dto.instructions ?? null,
            order_index: dto.order_index ?? 0,
        });
        const saved = await this.itemRepo.save(item);
        // ROU-004: sync canonical Reminder (no parallel scheduler).
        try {
            await this.reminderSync.syncRoutineItemReminder(actor, patient, {
                id: saved.id,
                owner_user_id: actor.user_id,
                routine_id: routine.id,
                block_id: blockId,
                item_type: dto.item_type,
                schedule_config: dto.schedule_config,
                timezone: routine.timezone,
            });
        }
        catch (err) {
            // Roll back the item if Reminder creation fails? For now, log.
            // (Rerunning with same data would be idempotent because
            // ReminderSync uses findActiveReminder.)
        }
        return saved;
    }
};
exports.CreateItemService = CreateItemService;
exports.CreateItemService = CreateItemService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(routine_item_entity_1.RoutineItem)),
    __param(1, (0, typeorm_1.InjectRepository)(routine_block_entity_1.RoutineBlock)),
    __param(2, (0, typeorm_1.InjectRepository)(routine_entity_1.Routine)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        reminder_sync_service_1.ReminderSyncService,
        patientAccess_service_1.PatientAccessService])
], CreateItemService);
