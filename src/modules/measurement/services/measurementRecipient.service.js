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
exports.MeasurementRecipientService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const measurement_recipient_entity_1 = require("../../../entities/measurement/measurement-recipient.entity");
let MeasurementRecipientService = class MeasurementRecipientService {
    constructor(repo) {
        this.repo = repo;
    }
    async create(userId, dto) {
        const entity = this.repo.create({
            ...dto,
            owner_user_id: userId,
        });
        return this.repo.save(entity);
    }
    async list(userId) {
        return this.repo.find({
            where: {
                owner_user_id: userId,
                is_active: true,
            },
            order: { created_at: 'ASC' },
        });
    }
    async update(id, userId, dto) {
        const entity = await this.repo.findOne({
            where: { id, owner_user_id: userId },
        });
        if (!entity) {
            throw new common_1.NotFoundException('Recipient not found');
        }
        Object.assign(entity, dto);
        return this.repo.save(entity);
    }
};
exports.MeasurementRecipientService = MeasurementRecipientService;
exports.MeasurementRecipientService = MeasurementRecipientService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(measurement_recipient_entity_1.MeasurementRecipient)),
    __metadata("design:paramtypes", [typeorm_2.Repository])
], MeasurementRecipientService);
