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
exports.ReminderInteractionService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const reminder_interaction_entity_1 = require("../../../entities/activity/reminder-interaction.entity");
let ReminderInteractionService = class ReminderInteractionService {
    constructor(interactionRepo) {
        this.interactionRepo = interactionRepo;
    }
    async recordExecution(data) {
        const interaction = new reminder_interaction_entity_1.ReminderInteraction();
        interaction.reminder_id = data.reminder_id;
        interaction.activity_plan_id = data.activity_plan_id;
        interaction.profile_id = data.profile_id;
        interaction.scheduled_at = data.scheduled_at;
        // چون در entity nullable نیست
        interaction.responded_at = null;
        interaction.completed = false;
        interaction.ignored = false;
        return this.interactionRepo.save(interaction);
    }
    async recordResponse(reminder_id, responded_at, completed) {
        const interaction = await this.interactionRepo.findOne({
            where: { reminder_id },
            order: { scheduled_at: 'DESC' },
        });
        if (!interaction)
            return;
        interaction.responded_at = responded_at;
        interaction.completed = completed;
        interaction.ignored = !completed;
        return this.interactionRepo.save(interaction);
    }
};
exports.ReminderInteractionService = ReminderInteractionService;
exports.ReminderInteractionService = ReminderInteractionService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(reminder_interaction_entity_1.ReminderInteraction)),
    __metadata("design:paramtypes", [typeorm_2.Repository])
], ReminderInteractionService);
