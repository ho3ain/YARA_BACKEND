"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var MedicationRefillPolicyService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.MedicationRefillPolicyService = void 0;
const common_1 = require("@nestjs/common");
let MedicationRefillPolicyService = MedicationRefillPolicyService_1 = class MedicationRefillPolicyService {
    getPharmacyLeadTimeDays() {
        return 2;
    }
    getRefillWindowDays() {
        return 3;
    }
    shouldTriggerRefill(depletionDate) {
        if (!depletionDate) {
            return false;
        }
        const depletionTime = depletionDate.getTime();
        if (Number.isNaN(depletionTime)) {
            return false;
        }
        const lead = this.getPharmacyLeadTimeDays();
        const window = this.getRefillWindowDays();
        if (lead < 0 || window < 0) {
            return false;
        }
        const now = new Date();
        const triggerDate = new Date(depletionTime -
            (lead + window) * MedicationRefillPolicyService_1.MS_PER_DAY);
        return now >= triggerDate;
    }
};
exports.MedicationRefillPolicyService = MedicationRefillPolicyService;
MedicationRefillPolicyService.MS_PER_DAY = 24 * 60 * 60 * 1000;
exports.MedicationRefillPolicyService = MedicationRefillPolicyService = MedicationRefillPolicyService_1 = __decorate([
    (0, common_1.Injectable)()
], MedicationRefillPolicyService);
