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
exports.RoutineItem = void 0;
const typeorm_1 = require("typeorm");
const routine_block_entity_1 = require("./routine-block.entity");
const routine_item_type_enum_1 = require("../../modules/routine/enums/routine-item-type.enum");
const schedule_type_enum_1 = require("../../modules/routine/enums/schedule-type.enum");
/**
 * RoutineItem.
 *
 * A RoutineItem belongs to one RoutineBlock. `reference_id` is a
 * polymorphic reference to a domain entity (medication, activity,
 * etc.). This column is intentionally raw (no FK) because the
 * referenced entity depends on `item_type`. Application code MUST
 * validate that `reference_id` corresponds to an existing entity
 * of the matching type before insert/update.
 */
let RoutineItem = class RoutineItem {
};
exports.RoutineItem = RoutineItem;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], RoutineItem.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'block_id' }),
    __metadata("design:type", String)
], RoutineItem.prototype, "block_id", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => routine_block_entity_1.RoutineBlock, {
        onDelete: 'CASCADE',
    }),
    (0, typeorm_1.JoinColumn)({ name: 'block_id' }),
    __metadata("design:type", routine_block_entity_1.RoutineBlock)
], RoutineItem.prototype, "block", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'enum',
        enum: routine_item_type_enum_1.RoutineItemType,
        name: 'item_type',
    }),
    __metadata("design:type", String)
], RoutineItem.prototype, "item_type", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'reference_id' }),
    __metadata("design:type", String)
], RoutineItem.prototype, "reference_id", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'enum',
        enum: schedule_type_enum_1.ScheduleType,
        name: 'schedule_type',
    }),
    __metadata("design:type", String)
], RoutineItem.prototype, "schedule_type", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'jsonb', name: 'schedule_config' }),
    __metadata("design:type", Object)
], RoutineItem.prototype, "schedule_config", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', nullable: true, name: 'duration_minutes' }),
    __metadata("design:type", Number)
], RoutineItem.prototype, "duration_minutes", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'text', nullable: true }),
    __metadata("design:type", String)
], RoutineItem.prototype, "instructions", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', default: 0, name: 'order_index' }),
    __metadata("design:type", Number)
], RoutineItem.prototype, "order_index", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], RoutineItem.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.UpdateDateColumn)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], RoutineItem.prototype, "updated_at", void 0);
exports.RoutineItem = RoutineItem = __decorate([
    (0, typeorm_1.Entity)({ schema: 'routine', name: 'items' }),
    (0, typeorm_1.Index)(['block_id']),
    (0, typeorm_1.Index)(['reference_id']),
    (0, typeorm_1.Index)(['item_type'])
], RoutineItem);
