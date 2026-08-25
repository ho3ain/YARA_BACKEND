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
exports.RoutineBlock = void 0;
const typeorm_1 = require("typeorm");
const routine_entity_1 = require("./routine.entity");
/**
 * RoutineBlock.
 *
 * A RoutineBlock belongs to one Routine. CASCADE is acceptable
 * because a Block has no independent clinical value outside the
 * parent Routine.
 */
let RoutineBlock = class RoutineBlock {
};
exports.RoutineBlock = RoutineBlock;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], RoutineBlock.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'routine_id' }),
    __metadata("design:type", String)
], RoutineBlock.prototype, "routine_id", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => routine_entity_1.Routine, (routine) => routine.blocks, {
        onDelete: 'CASCADE',
    }),
    (0, typeorm_1.JoinColumn)({ name: 'routine_id' }),
    __metadata("design:type", routine_entity_1.Routine)
], RoutineBlock.prototype, "routine", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 100 }),
    __metadata("design:type", String)
], RoutineBlock.prototype, "title", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', default: 0 }),
    __metadata("design:type", Number)
], RoutineBlock.prototype, "order_index", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], RoutineBlock.prototype, "created_at", void 0);
exports.RoutineBlock = RoutineBlock = __decorate([
    (0, typeorm_1.Entity)({ schema: 'routine', name: 'blocks' }),
    (0, typeorm_1.Index)(['routine_id']),
    (0, typeorm_1.Unique)('UQ_routine_block_order', ['routine_id', 'order_index'])
], RoutineBlock);
