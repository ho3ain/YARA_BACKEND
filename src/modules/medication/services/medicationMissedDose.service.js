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
var MedicationMissedDoseService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.MedicationMissedDoseService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const medication_intake_log_entity_1 = require("../../../entities/medication/medication-intake-log.entity");
const reminderCore_service_1 = require("../../reminder-core/services/reminderCore.service");
const medicationIntakeStatus_enum_1 = require("../utils/medicationIntakeStatus.enum");
let MedicationMissedDoseService = MedicationMissedDoseService_1 = class MedicationMissedDoseService {
    constructor(intakeRepo, reminderCore) {
        this.intakeRepo = intakeRepo;
        this.reminderCore = reminderCore;
        this.logger = new common_1.Logger(MedicationMissedDoseService_1.name);
    }
    async detectMissedDoses() {
        const now = new Date();
        const missed = await this.intakeRepo.find({
            where: {
                status: medicationIntakeStatus_enum_1.MedicationIntakeStatus.MISSED,
                expected_at: (0, typeorm_2.LessThan)(now),
            },
            relations: ['patient_medication'],
        });
        for (const log of missed) {
            try {
                const activeReminder = await this.reminderCore.findActiveReminder('missed_dose', log.log_id);
                if (activeReminder) {
                    continue;
                }
                await this.reminderCore.createReminder({
                    patient_id: log.patient_medication.patient_id,
                    entity_type: 'missed_dose',
                    entity_id: log.log_id,
                    timezone: 'UTC',
                    schedule_config: {
                        type: 'once',
                    },
                });
            }
            catch (error) {
                this.logger.error(`Failed to create missed-dose reminder for log ${log.log_id}`, error instanceof Error ? error.stack : String(error));
            }
        }
    }
};
exports.MedicationMissedDoseService = MedicationMissedDoseService;
exports.MedicationMissedDoseService = MedicationMissedDoseService = MedicationMissedDoseService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(medication_intake_log_entity_1.MedicationIntakeLog)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        reminderCore_service_1.ReminderCoreService])
], MedicationMissedDoseService);
