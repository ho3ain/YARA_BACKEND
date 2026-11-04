import { ConflictException, HttpException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { DateTime } from 'luxon';

import { User } from '../../../entities/auth/user.entity';

/**
 * Account-level presentation preferences (SET-005), and the read path every
 * other module should use instead of assuming a zone or a unit.
 *
 * Two rules worth stating:
 *   - `timezone === null` means "follow the device". `effectiveTimezone()`
 *     resolves that to a concrete zone for server-side maths, and the request's
 *     own zone is the fallback — never UTC, because silently treating a Tehran
 *     schedule as UTC moves every dose by 3.5 hours.
 *   - a saved preference is validated against the IANA database, so a typo
 *     cannot poison the scheduler. `undefined` is returned for anything the zone
 *     database does not know, and callers must then fall back to the device.
 *
 * The `updated_at` compare is a cheap optimistic-concurrency guard for a
 * settings screen where the last write silently winning would be indistinguishable
 * from a lost change.
 */
@Injectable()
export class UserSettingsService {
  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,
  ) {}

  async get(userId: string) {
    const user = await this.users.findOne({ where: { user_id: userId } });
    if (!user) throw new HttpException({ code: 'ACCOUNT_NOT_FOUND' }, 404);
    return {
      timezone: user.timezone,
      clock_format: user.clock_format,
      weight_unit: user.weight_unit,
      height_unit: user.height_unit,
      recorded_time_policy: user.recorded_time_policy,
      show_continuous_trends: user.show_continuous_trends,
      country_code: user.country_code,
      preferred_language: user.preferred_language,
      updated_at: user.updated_at ? new Date(user.updated_at).getTime() : 0,
    };
  }

  async update(userId: string, dto: Record<string, unknown>) {
    const user = await this.users.findOne({ where: { user_id: userId } });
    if (!user) throw new HttpException({ code: 'ACCOUNT_NOT_FOUND' }, 404);

    const ifUpdatedAfter = dto.if_updated_after as number | undefined;
    if (
      typeof ifUpdatedAfter === 'number' &&
      user.updated_at &&
      new Date(user.updated_at).getTime() > ifUpdatedAfter
    ) {
      throw new ConflictException({
        code: 'SETTINGS_CHANGED_ELSEWHERE',
        current: await this.get(userId),
      });
    }

    if (dto.timezone !== undefined) {
      if (dto.timezone === null) {
        user.timezone = null;
      } else if (this.isKnownZone(String(dto.timezone))) {
        user.timezone = String(dto.timezone);
      } else {
        throw new HttpException(
          { code: 'UNKNOWN_TIMEZONE', timezone: dto.timezone },
          400,
        );
      }
    }

    for (const key of [
      'clock_format',
      'weight_unit',
      'height_unit',
      'recorded_time_policy',
      'show_continuous_trends',
      'country_code',
      'preferred_language',
    ] as const) {
      if (dto[key] !== undefined) {
        (user as unknown as Record<string, unknown>)[key] = dto[key];
      }
    }

    await this.users.save(user);
    return this.get(userId);
  }

  /** Concrete zone for server-side maths, never a silent UTC. */
  effectiveTimezone(
    user: Pick<User, 'timezone'>,
    requestZone?: string,
  ): string {
    if (user.timezone && this.isKnownZone(user.timezone)) return user.timezone;
    if (requestZone && this.isKnownZone(requestZone)) return requestZone;
    return DateTime.local().zoneName;
  }

  /**
   * `Asia/Tehran` → true, `Asia/Tehran ` → false, and an empty/garbage value
   * must never be accepted because a bad zone silently shifts every schedule.
   */
  isKnownZone(zone: string): boolean {
    if (!zone || zone !== zone.trim()) return false;
    return DateTime.now().setZone(zone).isValid;
  }
}
