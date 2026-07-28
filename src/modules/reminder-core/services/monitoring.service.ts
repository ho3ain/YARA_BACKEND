// src/modules/reminder-core/services/monitoring.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as winston from 'winston';

// Placeholder interfaces if actual entities are not imported/available
interface Reminder {
  reminder_id: string;
  entity_type?: string;
  entity_id?: string;
}

interface ReminderExecution {
  execution_id: string;
  reminder_id: string;
  status: string;
  error_message?: string;
}

@Injectable()
export class MonitoringService {
  private logger: Logger;
  private winstonLogger: winston.Logger;

  constructor(private configService: ConfigService) {
    this.initializeWinstonLogger();
    this.initializeNestLogger();
  }

  private initializeNestLogger() {
    this.logger = new Logger(MonitoringService.name);
  }

  private initializeWinstonLogger() {
    const isProduction =
      this.configService.get<string>('NODE_ENV') === 'production';

    const transports: winston.transport[] = [
      new winston.transports.Console({
        level: isProduction ? 'info' : 'debug',
        format: winston.format.combine(
          winston.format.timestamp(),
          winston.format.ms(),
          winston.format.colorize(),
          winston.format.simple(),
        ),
      }),
    ];

    if (isProduction) {
      transports.push(
        new winston.transports.File({
          level: 'error',
          filename: 'error.log',
          dirname: 'logs',
          format: winston.format.combine(
            winston.format.timestamp(),
            winston.format.json(),
          ),
          handleExceptions: true,
        }),
      );
    }

    this.winstonLogger = winston.createLogger({
      level: 'debug',
      transports,
      exitOnError: false,
    });
  }

  log(message: string, context?: string) {
    this.winstonLogger.info(message, { context: context || 'global' });
    this.logger.log(message, context);
  }

  error(message: string, error: Error | any, context?: string) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    const errorStack = error instanceof Error ? error.stack : undefined;

    this.winstonLogger.error(message, {
      message: errorMessage,
      stack: errorStack,
      context: context || 'global',
    });
    this.logger.error(message, errorStack, context);
  }

  warn(message: string, context?: string) {
    this.winstonLogger.warn(message, { context: context || 'global' });
    this.logger.warn(message, context);
  }

  debug(message: string, context?: string) {
    this.winstonLogger.debug(message, { context: context || 'global' });
  }

  async sendAlert(
    reminder: Reminder | null,
    execution: ReminderExecution | null,
  ) {
    const alertMessage = `ALERT: Reminder failure or DLQ item detected.`;
    let details = `Timestamp: ${new Date().toISOString()}.`;

    if (reminder) {
      details += ` Reminder ID: ${reminder.reminder_id}, Entity: ${reminder.entity_type}/${reminder.entity_id}.`;
    }
    if (execution) {
      details += ` Execution ID: ${execution.execution_id}, Status: ${execution.status}, Error: ${execution.error_message || 'N/A'}.`;
    }

    // Pass context as a named argument
    this.error(
      `${alertMessage} Details: ${details}`,
      new Error(details),
      'alerting',
    );
  }

  async recordMetric(
    metricName: string,
    value: number,
    tags?: Record<string, string>,
  ) {
    this.logger.verbose(
      `Recording metric: ${metricName} = ${value}`,
      tags ? JSON.stringify(tags) : '',
    );
  }
}
