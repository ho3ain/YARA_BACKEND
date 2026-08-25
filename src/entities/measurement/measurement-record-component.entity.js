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
exports.MeasurementRecordComponent = void 0;
const typeorm_1 = require("typeorm");
const measurement_record_entity_1 = require("./measurement-record.entity");
let MeasurementRecordComponent = class MeasurementRecordComponent {
};
exports.MeasurementRecordComponent = MeasurementRecordComponent;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], MeasurementRecordComponent.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid' }),
    __metadata("design:type", String)
], MeasurementRecordComponent.prototype, "measurement_record_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 50 }),
    __metadata("design:type", String)
], MeasurementRecordComponent.prototype, "component_key", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'decimal', precision: 14, scale: 6 }),
    __metadata("design:type", Number)
], MeasurementRecordComponent.prototype, "value", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'decimal', precision: 14, scale: 6 }),
    __metadata("design:type", Number)
], MeasurementRecordComponent.prototype, "normalized_value", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => measurement_record_entity_1.MeasurementRecord, (record) => record.components, {
        onDelete: 'CASCADE',
    }),
    (0, typeorm_1.JoinColumn)({ name: 'measurement_record_id' }),
    __metadata("design:type", measurement_record_entity_1.MeasurementRecord)
], MeasurementRecordComponent.prototype, "record", void 0);
exports.MeasurementRecordComponent = MeasurementRecordComponent = __decorate([
    (0, typeorm_1.Entity)({ schema: 'measurement', name: 'record_components' }),
    (0, typeorm_1.Index)(['measurement_record_id']),
    (0, typeorm_1.Index)('UQ_measurement_record_component_key', ['measurement_record_id', 'component_key'], { unique: true })
], MeasurementRecordComponent);
