import { Injectable } from '@nestjs/common';

@Injectable()
export class NotificationRateLimiterService {
  private timestamps: number[] = [];

  allow(limit = 50, windowMs = 1000): boolean {
    const now = Date.now();

    this.timestamps = this.timestamps.filter((t) => now - t < windowMs);

    if (this.timestamps.length >= limit) {
      return false;
    }

    this.timestamps.push(now);

    return true;
  }
}
