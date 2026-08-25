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
Object.defineProperty(exports, "__esModule", { value: true });
exports.ActivateRoutineService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("typeorm");
const routine_entity_1 = require("../../../entities/routine/routine.entity");
const routine_status_enum_1 = require("../enums/routine-status.enum");
const routine_validator_service_1 = require("./routine-validator.service");
let ActivateRoutineService = class ActivateRoutineService {
    constructor(dataSource, validator) {
        this.dataSource = dataSource;
        this.validator = validator;
    }
    async execute(routineId) {
        return this.dataSource.transaction(async (manager) => {
            const routine = await manager
                .getRepository(routine_entity_1.Routine)
                .createQueryBuilder('routine')
                .leftJoinAndSelect('routine.blocks', 'block')
                .leftJoinAndSelect('block.items', 'item')
                .where('routine.id = :id', { id: routineId })
                .getOne();
            if (!routine) {
                throw new common_1.NotFoundException('Routine not found');
            }
            this.validator.validateBeforeActivation(routine);
            routine.status = routine_status_enum_1.RoutineStatus.ACTIVE;
            return manager.save(routine);
        });
    }
};
exports.ActivateRoutineService = ActivateRoutineService;
exports.ActivateRoutineService = ActivateRoutineService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [typeorm_1.DataSource,
        routine_validator_service_1.RoutineValidatorService])
], ActivateRoutineService);
