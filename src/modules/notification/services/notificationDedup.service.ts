import { Injectable } from '@nestjs/common';

@Injectable()
export class NotificationDedupService {
  private cache = new Map<string, number>();

  isDuplicate(key: string, ttlSeconds = 60): boolean {
    const now = Date.now();
    const existing = this.cache.get(key);

    if (existing && now - existing < ttlSeconds * 1000) {
      return true;
    }

    this.cache.set(key, now);
    return false;
  }
}
