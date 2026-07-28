import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config'; // Assuming you use @nestjs/config

@Injectable()
export class ConfigurationService {
  private readonly logger = new Logger(ConfigurationService.name);

  constructor(private configService: ConfigService) {}

  // --- Reminder Specific Configurations ---

  getMaxRetries(): number {
    const maxRetries = this.configService.get<number>(
      'REMINDER_MAX_RETRIES',
      3,
    );
    this.logger.debug(`Using Max Retries: ${maxRetries}`);
    return maxRetries;
  }

  getRetryDelay(): number {
    // Delay in milliseconds
    const retryDelay = this.configService.get<number>(
      'REMINDER_RETRY_DELAY_MS',
      5 * 60 * 1000,
    ); // Default 5 minutes
    this.logger.debug(`Using Retry Delay: ${retryDelay}ms`);
    return retryDelay;
  }

  getSchedulerLimit(): number {
    const limit = this.configService.get<number>(
      'REMINDER_SCHEDULER_LIMIT',
      50,
    );
    this.logger.debug(`Using Scheduler Limit: ${limit}`);
    return limit;
  }

  getExecutionGuardWindow(): number {
    // Window in milliseconds
    const window = this.configService.get<number>(
      'REMINDER_EXECUTION_GUARD_WINDOW_MS',
      30 * 1000,
    ); // Default 30 seconds
    this.logger.debug(`Using Execution Guard Window: ${window}ms`);
    return window;
  }

  // --- General Configurations ---

  getNodeEnvironment(): string {
    return this.configService.get<string>('NODE_ENV', 'development');
  }

  // Add more configuration getters as needed
}
