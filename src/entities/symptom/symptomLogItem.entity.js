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
exports.SymptomLogItem = void 0;
const typeorm_1 = require("typeorm");
const symptomLog_entity_1 = require("./symptomLog.entity");
const symptom_entity_1 = require("./symptom.entity");
let SymptomLogItem = class SymptomLogItem {
};
exports.SymptomLogItem = SymptomLogItem;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], SymptomLogItem.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'log_id' }),
    __metadata("design:type", String)
], SymptomLogItem.prototype, "log_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'symptom_id' }),
    __metadata("design:type", String)
], SymptomLogItem.prototype, "symptom_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int' }),
    __metadata("design:type", Number)
], SymptomLogItem.prototype, "severity", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => symptomLog_entity_1.SymptomLog, (log) => log.items, {
        onDelete: 'CASCADE',
    }),
    (0, typeorm_1.JoinColumn)({ name: 'log_id' }),
    __metadata("design:type", symptomLog_entity_1.SymptomLog)
], SymptomLogItem.prototype, "log", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => symptom_entity_1.Symptom, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'symptom_id' }),
    __metadata("design:type", symptom_entity_1.Symptom)
], SymptomLogItem.prototype, "symptom", void 0);
exports.SymptomLogItem = SymptomLogItem = __decorate([
    (0, typeorm_1.Entity)({ schema: 'symptom', name: 'symptom_log_items' }),
    (0, typeorm_1.Index)(['log_id', 'symptom_id'], { unique: true }),
    (0, typeorm_1.Check)('CHK_symptom_log_item_severity_range', '"severity" >= 0 AND "severity" <= 10')
], SymptomLogItem);
