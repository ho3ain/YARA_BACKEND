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
exports.Routine = void 0;
const typeorm_1 = require("typeorm");
const routine_block_entity_1 = require("./routine-block.entity");
const routine_status_enum_1 = require("../../modules/routine/enums/routine-status.enum");
const patient_entity_1 = require("../user-profiles/patient.entity");
const user_entity_1 = require("../auth/user.entity");
/**
 * Routine entity (ROU-001).
 *
 * Owner/Recipient separation (canonical):
 *   - `owner_user_id` → User (Actor): the user who created/owns the routine.
 *   - `patient_id` → Patient (Subject): the patient whose routine this is.
 *
 * Legacy columns preserved for backfill:
 *   - `recipient_id` → raw UUID. Use `patient_id` instead.
 *
 * If owner_user_id is the same as patient.user_id, the routine is
 * for the actor's Self patient. Otherwise, the actor must have a
 * `PatientCaregiver` relationship and the required permission
 * (route through `PatientAccessService`).
 */
let Routine = class Routine {
};
exports.Routine = Routine;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], Routine.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'owner_user_id' }),
    __metadata("design:type", String)
], Routine.prototype, "owner_user_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'patient_id' }),
    __metadata("design:type", String)
], Routine.prototype, "patient_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], Routine.prototype, "recipient_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 150 }),
    __metadata("design:type", String)
], Routine.prototype, "title", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'text', nullable: true }),
    __metadata("design:type", String)
], Routine.prototype, "description", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'enum',
        enum: routine_status_enum_1.RoutineStatus,
        default: routine_status_enum_1.RoutineStatus.DRAFT,
    }),
    __metadata("design:type", String)
], Routine.prototype, "status", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz', nullable: true }),
    __metadata("design:type", Date)
], Routine.prototype, "start_date", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz', nullable: true }),
    __metadata("design:type", Date)
], Routine.prototype, "end_date", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 50, default: 'UTC' }),
    __metadata("design:type", String)
], Routine.prototype, "timezone", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'boolean', default: false }),
    __metadata("design:type", Boolean)
], Routine.prototype, "is_template", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], Routine.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.UpdateDateColumn)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], Routine.prototype, "updated_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => user_entity_1.User, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'owner_user_id' }),
    __metadata("design:type", user_entity_1.User)
], Routine.prototype, "owner", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => patient_entity_1.Patient, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'patient_id' }),
    __metadata("design:type", patient_entity_1.Patient)
], Routine.prototype, "patient", void 0);
__decorate([
    (0, typeorm_1.OneToMany)(() => routine_block_entity_1.RoutineBlock, (block) => block.routine),
    __metadata("design:type", Array)
], Routine.prototype, "blocks", void 0);
exports.Routine = Routine = __decorate([
    (0, typeorm_1.Entity)({ schema: 'routine', name: 'routines' }),
    (0, typeorm_1.Index)(['owner_user_id']),
    (0, typeorm_1.Index)(['patient_id']),
    (0, typeorm_1.Index)(['patient_id', 'status']),
    (0, typeorm_1.Index)(['status'])
], Routine);
