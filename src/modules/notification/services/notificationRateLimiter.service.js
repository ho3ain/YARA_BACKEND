"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.NotificationRateLimiterService = void 0;
const common_1 = require("@nestjs/common");
let NotificationRateLimiterService = class NotificationRateLimiterService {
    constructor() {
        this.timestamps = [];
    }
    allow(limit = 50, windowMs = 1000) {
        const now = Date.now();
        this.timestamps = this.timestamps.filter((t) => now - t < windowMs);
        if (this.timestamps.length >= limit) {
            return false;
        }
        this.timestamps.push(now);
        return true;
    }
};
exports.NotificationRateLimiterService = NotificationRateLimiterService;
exports.NotificationRateLimiterService = NotificationRateLimiterService = __decorate([
    (0, common_1.Injectable)()
], NotificationRateLimiterService);
