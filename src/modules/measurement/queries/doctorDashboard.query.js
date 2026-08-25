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
exports.DoctorDashboardQuery = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("typeorm");
let DoctorDashboardQuery = class DoctorDashboardQuery {
    constructor(dataSource) {
        this.dataSource = dataSource;
    }
    async latestMeasurements(recipientId) {
        return this.dataSource.query(`
      SELECT
      r.measurement_definition_id,
      c.component_key,
      c.normalized_value,
      r.recorded_at
      FROM measurement.records r
      JOIN measurement.record_components c
      ON c.measurement_record_id = r.id
      WHERE r.recipient_id = $1
      ORDER BY r.recorded_at DESC
      LIMIT 50
      `, [recipientId]);
    }
    async abnormalReadings(recipientId) {
        return this.dataSource.query(`
      SELECT *
      FROM measurement.record_components
      WHERE normalized_value > 180
      LIMIT 20
      `);
    }
};
exports.DoctorDashboardQuery = DoctorDashboardQuery;
exports.DoctorDashboardQuery = DoctorDashboardQuery = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [typeorm_1.DataSource])
], DoctorDashboardQuery);
