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
var ConfigurationService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ConfigurationService = void 0;
const common_1 = require("@nestjs/common");
const config_1 = require("@nestjs/config"); // Assuming you use @nestjs/config
let ConfigurationService = ConfigurationService_1 = class ConfigurationService {
    constructor(configService) {
        this.configService = configService;
        this.logger = new common_1.Logger(ConfigurationService_1.name);
    }
    // --- Reminder Specific Configurations ---
    getMaxRetries() {
        const maxRetries = this.configService.get('REMINDER_MAX_RETRIES', 3);
        this.logger.debug(`Using Max Retries: ${maxRetries}`);
        return maxRetries;
    }
    getRetryDelay() {
        // Delay in milliseconds
        const retryDelay = this.configService.get('REMINDER_RETRY_DELAY_MS', 5 * 60 * 1000); // Default 5 minutes
        this.logger.debug(`Using Retry Delay: ${retryDelay}ms`);
        return retryDelay;
    }
    getSchedulerLimit() {
        const limit = this.configService.get('REMINDER_SCHEDULER_LIMIT', 50);
        this.logger.debug(`Using Scheduler Limit: ${limit}`);
        return limit;
    }
    getExecutionGuardWindow() {
        // Window in milliseconds
        const window = this.configService.get('REMINDER_EXECUTION_GUARD_WINDOW_MS', 30 * 1000); // Default 30 seconds
        this.logger.debug(`Using Execution Guard Window: ${window}ms`);
        return window;
    }
    // --- General Configurations ---
    getNodeEnvironment() {
        return this.configService.get('NODE_ENV', 'development');
    }
};
exports.ConfigurationService = ConfigurationService;
exports.ConfigurationService = ConfigurationService = ConfigurationService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [config_1.ConfigService])
], ConfigurationService);
