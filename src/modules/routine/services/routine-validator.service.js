"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.RoutineValidatorService = void 0;
const common_1 = require("@nestjs/common");
let RoutineValidatorService = class RoutineValidatorService {
    validateBeforeActivation(routine) {
        if (!routine) {
            throw new common_1.BadRequestException('Routine not found');
        }
        if (!routine.blocks || routine.blocks.length === 0) {
            throw new common_1.BadRequestException('Routine must have at least one block');
        }
        for (const block of routine.blocks) {
            const items = block.items;
            if (!items || items.length === 0) {
                throw new common_1.BadRequestException(`Block ${block.id} must contain at least one item`);
            }
        }
        return true;
    }
};
exports.RoutineValidatorService = RoutineValidatorService;
exports.RoutineValidatorService = RoutineValidatorService = __decorate([
    (0, common_1.Injectable)()
], RoutineValidatorService);
