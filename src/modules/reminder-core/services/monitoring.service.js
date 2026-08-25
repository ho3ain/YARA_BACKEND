"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var MonitoringService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.MonitoringService = void 0;
// src/modules/reminder-core/services/monitoring.service.ts
const common_1 = require("@nestjs/common");
const config_1 = require("@nestjs/config");
const winston = __importStar(require("winston"));
let MonitoringService = MonitoringService_1 = class MonitoringService {
    constructor(configService) {
        this.configService = configService;
        this.initializeWinstonLogger();
        this.initializeNestLogger();
    }
    initializeNestLogger() {
        this.logger = new common_1.Logger(MonitoringService_1.name);
    }
    initializeWinstonLogger() {
        const isProduction = this.configService.get('NODE_ENV') === 'production';
        const transports = [
            new winston.transports.Console({
                level: isProduction ? 'info' : 'debug',
                format: winston.format.combine(winston.format.timestamp(), winston.format.ms(), winston.format.colorize(), winston.format.simple()),
            }),
        ];
        if (isProduction) {
            transports.push(new winston.transports.File({
                level: 'error',
                filename: 'error.log',
                dirname: 'logs',
                format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
                handleExceptions: true,
            }));
        }
        this.winstonLogger = winston.createLogger({
            level: 'debug',
            transports,
            exitOnError: false,
        });
    }
    log(message, context) {
        this.winstonLogger.info(message, { context: context || 'global' });
        this.logger.log(message, context);
    }
    error(message, error, context) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        const errorStack = error instanceof Error ? error.stack : undefined;
        this.winstonLogger.error(message, {
            message: errorMessage,
            stack: errorStack,
            context: context || 'global',
        });
        this.logger.error(message, errorStack, context);
    }
    warn(message, context) {
        this.winstonLogger.warn(message, { context: context || 'global' });
        this.logger.warn(message, context);
    }
    debug(message, context) {
        this.winstonLogger.debug(message, { context: context || 'global' });
    }
    async sendAlert(reminder, execution) {
        const alertMessage = `ALERT: Reminder failure or DLQ item detected.`;
        let details = `Timestamp: ${new Date().toISOString()}.`;
        if (reminder) {
            details += ` Reminder ID: ${reminder.reminder_id}, Entity: ${reminder.entity_type}/${reminder.entity_id}.`;
        }
        if (execution) {
            details += ` Execution ID: ${execution.execution_id}, Status: ${execution.status}, Error: ${execution.error_message || 'N/A'}.`;
        }
        // Pass context as a named argument
        this.error(`${alertMessage} Details: ${details}`, new Error(details), 'alerting');
    }
    async recordMetric(metricName, value, tags) {
        this.logger.verbose(`Recording metric: ${metricName} = ${value}`, tags ? JSON.stringify(tags) : '');
    }
};
exports.MonitoringService = MonitoringService;
exports.MonitoringService = MonitoringService = MonitoringService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [config_1.ConfigService])
], MonitoringService);
