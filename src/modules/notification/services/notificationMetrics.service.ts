import { Injectable } from '@nestjs/common';

@Injectable()
export class NotificationMetricsService {
  private sent = 0;
  private failed = 0;

  incrementSent() {
    this.sent++;
  }

  incrementFailed() {
    this.failed++;
  }

  getMetrics() {
    return {
      sent: this.sent,
      failed: this.failed,
    };
  }
}
