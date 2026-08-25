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
exports.RoutineTask = void 0;
const typeorm_1 = require("typeorm");
const routine_entity_1 = require("./routine.entity");
const patient_entity_1 = require("../user-profiles/patient.entity");
const user_entity_1 = require("../auth/user.entity");
/**
 * RoutineTask (ROU-002, ROU-003).
 *
 * A RoutineTask is a generated occurrence for a RoutineItem at a
 * specific moment in the Patient's timezone. It is the operational
 * truth for "this item was supposed to happen at this time".
 *
 * ROU-003: One occurrence per (routine_id, item_id, scheduled_at).
 * The unique index prevents duplicate task generation under
 * concurrent scheduling.
 *
 * ROU-002: FK to User (Actor) and Patient (Subject) is required so
 * the task is owned and discoverable without traversing the parent
 * Routine.
 */
let RoutineTask = class RoutineTask {
};
exports.RoutineTask = RoutineTask;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], RoutineTask.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'routine_id' }),
    __metadata("design:type", String)
], RoutineTask.prototype, "routine_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'block_id' }),
    __metadata("design:type", String)
], RoutineTask.prototype, "block_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'item_id' }),
    __metadata("design:type", String)
], RoutineTask.prototype, "item_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'owner_user_id' }),
    __metadata("design:type", String)
], RoutineTask.prototype, "owner_user_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'patient_id' }),
    __metadata("design:type", String)
], RoutineTask.prototype, "patient_id", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'timestamptz',
        name: 'scheduled_at',
    }),
    __metadata("design:type", Date)
], RoutineTask.prototype, "scheduled_at", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 20,
        default: 'pending',
    }),
    __metadata("design:type", String)
], RoutineTask.prototype, "status", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'timestamptz',
        nullable: true,
        name: 'completed_at',
    }),
    __metadata("design:type", Date)
], RoutineTask.prototype, "completed_at", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'completed_by_user_id' }),
    __metadata("design:type", String)
], RoutineTask.prototype, "completed_by_user_id", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], RoutineTask.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.UpdateDateColumn)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], RoutineTask.prototype, "updated_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => routine_entity_1.Routine, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'routine_id' }),
    __metadata("design:type", routine_entity_1.Routine)
], RoutineTask.prototype, "routine", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => patient_entity_1.Patient, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'patient_id' }),
    __metadata("design:type", patient_entity_1.Patient)
], RoutineTask.prototype, "patient", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => user_entity_1.User, {
        onDelete: 'SET NULL',
        nullable: true,
    }),
    (0, typeorm_1.JoinColumn)({ name: 'completed_by_user_id' }),
    __metadata("design:type", user_entity_1.User)
], RoutineTask.prototype, "completed_by", void 0);
exports.RoutineTask = RoutineTask = __decorate([
    (0, typeorm_1.Entity)({
        schema: 'routine',
        name: 'tasks',
    }),
    (0, typeorm_1.Unique)('UQ_routine_task_occurrence', [
        'routine_id',
        'item_id',
        'scheduled_at',
    ]),
    (0, typeorm_1.Index)(['routine_id', 'scheduled_at']),
    (0, typeorm_1.Index)(['patient_id', 'status']),
    (0, typeorm_1.Index)(['item_id', 'status']),
    (0, typeorm_1.Index)(['status', 'scheduled_at'])
], RoutineTask);
