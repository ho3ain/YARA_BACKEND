import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EntityManager } from 'typeorm';

import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { RlsContextService } from '../../security/services/rls-context.service';
import type {
  CreateAvailabilitySlotsDto,
  ReplaceAvailabilityWindowsDto,
  UpsertOperationalProfileDto,
} from '../dto/matching.dto';
import {
  ProviderAvailabilitySlot,
  ProviderAvailabilityWindow,
  ProviderOperationalProfile,
  SlotReservation,
} from '../entities/matching.entities';
import { TEHRAN_TIMEZONE } from '../matching.constants';

@Injectable()
export class AvailabilityService {
  constructor(private readonly rls: RlsContextService) {}

  private async assertProviderEligible(
    manager: EntityManager,
    userId: string,
  ): Promise<'doctor' | 'pharmacist'> {
    const [row] = await manager.query<
      Array<{
        role: string;
        eligible: boolean;
      }>
    >(
      `SELECT u.role,
              user_profiles.provider_is_eligible(u.user_id, NULL) AS eligible
       FROM auth.users u
       WHERE u.user_id = $1::uuid AND u.status = 'active'`,
      [userId],
    );
    if (!row || !['doctor', 'pharmacist'].includes(row.role)) {
      throw new ForbiddenException('PROVIDER_ROLE_REQUIRED');
    }
    if (!row.eligible) {
      throw new ForbiddenException('PROVIDER_NOT_ELIGIBLE_OR_UNVERIFIED');
    }
    return row.role as 'doctor' | 'pharmacist';
  }

  async getMyProfile(actor: AuthenticatedUser) {
    return this.rls.withActor(async (manager) => {
      const profile = await manager
        .getRepository(ProviderOperationalProfile)
        .findOne({ where: { user_id: actor.user_id } });
      const windows = await manager
        .getRepository(ProviderAvailabilityWindow)
        .find({
          where: { provider_user_id: actor.user_id, active: true },
          order: { weekday: 'ASC', start_minute: 'ASC' },
        });
      const slots = await manager
        .getRepository(ProviderAvailabilitySlot)
        .createQueryBuilder('s')
        .where('s.provider_user_id = :uid', { uid: actor.user_id })
        .andWhere("s.ends_at > now() - interval '1 hour'")
        .orderBy('s.starts_at', 'ASC')
        .getMany();
      return { profile, windows, slots };
    }, actor.user_id);
  }

  async upsertOperationalProfile(
    actor: AuthenticatedUser,
    dto: UpsertOperationalProfileDto,
  ) {
    return this.rls.withActor(async (manager) => {
      const providerType = await this.assertProviderEligible(
        manager,
        actor.user_id,
      );
      const repo = manager.getRepository(ProviderOperationalProfile);
      let row = await repo.findOne({ where: { user_id: actor.user_id } });
      const countries = (dto.allowed_country_codes ?? ['IR']).map((c) =>
        c.trim().toUpperCase(),
      );
      if (!row) {
        row = repo.create({
          user_id: actor.user_id,
          provider_type: providerType,
          accepting_requests: dto.accepting_requests,
          allowed_modalities: dto.allowed_modalities ?? ['text_consultation'],
          allowed_country_codes: countries,
          advisory_max_active_cases: dto.advisory_max_active_cases ?? 10,
          supported_age_bands: dto.supported_age_bands ?? [
            'under_18',
            '18_39',
            '40_64',
            '65_plus',
          ],
          supported_languages: (dto.supported_languages ?? ['fa']).map((l) =>
            l.trim().toLowerCase(),
          ),
          requires_verified_specialty_for_topics:
            dto.requires_verified_specialty_for_topics ?? false,
          timezone: TEHRAN_TIMEZONE,
          service_city: dto.service_city?.trim() ?? null,
          service_location_note: dto.service_location_note ?? null,
          allowed_service_type_keys: dto.allowed_service_type_keys ?? [],
        });
      } else {
        row.accepting_requests = dto.accepting_requests;
        if (dto.allowed_modalities !== undefined) {
          row.allowed_modalities = dto.allowed_modalities;
        }
        if (dto.allowed_country_codes !== undefined) {
          row.allowed_country_codes = countries;
        }
        if (dto.advisory_max_active_cases !== undefined) {
          row.advisory_max_active_cases = dto.advisory_max_active_cases;
        }
        if (dto.supported_age_bands !== undefined) {
          row.supported_age_bands = dto.supported_age_bands;
        }
        if (dto.supported_languages !== undefined) {
          row.supported_languages = dto.supported_languages.map((l) =>
            l.trim().toLowerCase(),
          );
        }
        if (dto.requires_verified_specialty_for_topics !== undefined) {
          row.requires_verified_specialty_for_topics =
            dto.requires_verified_specialty_for_topics;
        }
        if (dto.service_city !== undefined) {
          row.service_city = dto.service_city?.trim() ?? null;
        }
        if (dto.service_location_note !== undefined) {
          row.service_location_note = dto.service_location_note;
        }
        if (dto.allowed_service_type_keys !== undefined) {
          row.allowed_service_type_keys = dto.allowed_service_type_keys;
        }
      }
      return repo.save(row);
    }, actor.user_id);
  }

  async replaceAvailabilityWindows(
    actor: AuthenticatedUser,
    dto: ReplaceAvailabilityWindowsDto,
  ) {
    for (const w of dto.windows) {
      if (w.end_minute <= w.start_minute) {
        throw new BadRequestException('INVALID_AVAILABILITY_WINDOW_RANGE');
      }
    }
    return this.rls.withActor(async (manager) => {
      await this.assertProviderEligible(manager, actor.user_id);
      const repo = manager.getRepository(ProviderAvailabilityWindow);
      await repo.delete({ provider_user_id: actor.user_id });
      const saved: ProviderAvailabilityWindow[] = [];
      for (const w of dto.windows) {
        saved.push(
          await repo.save(
            repo.create({
              provider_user_id: actor.user_id,
              weekday: w.weekday,
              start_minute: w.start_minute,
              end_minute: w.end_minute,
              modality: w.modality ?? 'any',
              active: true,
            }),
          ),
        );
      }
      return saved;
    }, actor.user_id);
  }

  async createSlots(actor: AuthenticatedUser, dto: CreateAvailabilitySlotsDto) {
    return this.rls.withActor(async (manager) => {
      await this.assertProviderEligible(manager, actor.user_id);
      const repo = manager.getRepository(ProviderAvailabilitySlot);
      const created: ProviderAvailabilitySlot[] = [];
      for (const item of dto.slots) {
        const startsAt = new Date(item.starts_at);
        const endsAt = new Date(item.ends_at);
        if (
          Number.isNaN(startsAt.getTime()) ||
          Number.isNaN(endsAt.getTime()) ||
          endsAt.getTime() <= startsAt.getTime()
        ) {
          throw new BadRequestException('INVALID_SLOT_TIMESTAMPS');
        }
        if (endsAt.getTime() <= Date.now()) {
          throw new BadRequestException('SLOT_MUST_BE_IN_FUTURE');
        }
        // Prevent overlapping active slots for the same provider
        const overlaps = await repo
          .createQueryBuilder('s')
          .where('s.provider_user_id = :uid', { uid: actor.user_id })
          .andWhere("s.status IN ('AVAILABLE','HELD','BOOKED')")
          .andWhere('s.starts_at < :endsAt AND s.ends_at > :startsAt', {
            startsAt,
            endsAt,
          })
          .getCount();
        if (overlaps > 0) {
          throw new ConflictException('SLOT_OVERLAPS_EXISTING_AVAILABILITY');
        }
        created.push(
          await repo.save(
            repo.create({
              provider_user_id: actor.user_id,
              modality: item.modality ?? 'text_consultation',
              starts_at: startsAt,
              ends_at: endsAt,
              status: 'AVAILABLE',
            }),
          ),
        );
      }
      return created;
    }, actor.user_id);
  }

  async deleteSlot(actor: AuthenticatedUser, slotId: string) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(ProviderAvailabilitySlot);
      const slot = await repo.findOne({
        where: { slot_id: slotId, provider_user_id: actor.user_id },
      });
      if (!slot) throw new NotFoundException('SLOT_NOT_FOUND');
      if (slot.status === 'HELD' || slot.status === 'BOOKED') {
        throw new ConflictException('CANNOT_DELETE_HELD_OR_BOOKED_SLOT');
      }
      await repo.delete({ slot_id: slot.slot_id });
      return { deleted: true, slot_id: slot.slot_id };
    }, actor.user_id);
  }

  async listAvailableSlotsForProvider(providerUserId: string) {
    return this.rls.withService('matching-engine', async (manager) => {
      return manager
        .getRepository(ProviderAvailabilitySlot)
        .createQueryBuilder('s')
        .where('s.provider_user_id = :uid', { uid: providerUserId })
        .andWhere("s.status = 'AVAILABLE'")
        .andWhere('s.starts_at > now()')
        .orderBy('s.starts_at', 'ASC')
        .take(25)
        .getMany();
    });
  }

  /**
   * Acquires the per-slot transaction advisory lock and `FOR UPDATE` row lock
   * BEFORE any child `CareMatchOffer` row (whose FK takes `FOR KEY SHARE`) is
   * inserted, guaranteeing deadlock-free concurrency under slot contention.
   */
  async ensureSlotLockedAndAvailable(
    manager: EntityManager,
    slotId: string,
    providerUserId: string,
  ): Promise<ProviderAvailabilitySlot> {
    await manager.query(
      `SELECT pg_advisory_xact_lock(care_matching.slot_lock_key($1::uuid))`,
      [slotId],
    );
    const [slot] = await manager
      .createQueryBuilder(ProviderAvailabilitySlot, 's')
      .setLock('pessimistic_write')
      .where('s.slot_id = :slotId', { slotId })
      .getMany();
    if (!slot || slot.provider_user_id !== providerUserId) {
      throw new NotFoundException('AVAILABILITY_SLOT_NOT_FOUND');
    }
    if (slot.status !== 'AVAILABLE' || slot.starts_at.getTime() <= Date.now()) {
      throw new ConflictException('SLOT_UNAVAILABLE');
    }
    return slot;
  }

  /**
   * Concurrency-safe slot hold: acquires transaction advisory lock on the slot,
   * locks the slot row (`FOR UPDATE`), and inserts an exclusive `HELD` reservation
   * guarded by `uq_slot_reservations_active_slot`.
   */
  async holdSlotWithinTransaction(
    manager: EntityManager,
    params: {
      slotId: string;
      providerUserId: string;
      careRequestId: string;
      offerId: string | null;
      reservedForUserId: string;
      expiresAt: Date;
    },
  ): Promise<SlotReservation> {
    const slot = await this.ensureSlotLockedAndAvailable(
      manager,
      params.slotId,
      params.providerUserId,
    );
    slot.status = 'HELD';
    await manager.getRepository(ProviderAvailabilitySlot).save(slot);

    const resRepo = manager.getRepository(SlotReservation);
    try {
      return await resRepo.save(
        resRepo.create({
          slot_id: slot.slot_id,
          care_request_id: params.careRequestId,
          offer_id: params.offerId,
          reserved_for_user_id: params.reservedForUserId,
          status: 'HELD',
          expires_at: params.expiresAt,
        }),
      );
    } catch {
      throw new ConflictException('SLOT_ALREADY_RESERVED');
    }
  }

  async confirmHeldSlotForRequest(
    manager: EntityManager,
    careRequestId: string,
    offerId: string,
  ): Promise<SlotReservation | null> {
    const resRepo = manager.getRepository(SlotReservation);
    const reservation = await resRepo.findOne({
      where: {
        care_request_id: careRequestId,
        offer_id: offerId,
        status: 'HELD',
      },
    });
    if (!reservation) return null;
    reservation.status = 'CONFIRMED';
    reservation.confirmed_at = new Date();
    await resRepo.save(reservation);
    await manager
      .getRepository(ProviderAvailabilitySlot)
      .update({ slot_id: reservation.slot_id }, { status: 'BOOKED' });
    return reservation;
  }

  async releaseSlotsForRequest(
    manager: EntityManager,
    careRequestId: string,
    offerId?: string,
  ): Promise<void> {
    const resRepo = manager.getRepository(SlotReservation);
    const where: Record<string, unknown> = {
      care_request_id: careRequestId,
      status: 'HELD',
    };
    if (offerId) where.offer_id = offerId;
    const held = await resRepo.find({ where });
    for (const r of held) {
      r.status = 'RELEASED';
      r.released_at = new Date();
      await resRepo.save(r);
      await manager
        .getRepository(ProviderAvailabilitySlot)
        .update(
          { slot_id: r.slot_id, status: 'HELD' },
          { status: 'AVAILABLE' },
        );
    }
  }

  /**
   * Evaluates whether a provider is currently available either via future
   * open slots OR an active weekly availability window in Asia/Tehran.
   */
  async hasActiveAvailability(
    manager: EntityManager,
    providerUserId: string,
    modality: string,
  ): Promise<{
    available: boolean;
    immediate: boolean;
    nextSlotId: string | null;
    nextSlotStartsAt: string | null;
    nextSlotEndsAt: string | null;
  }> {
    const slots = await manager
      .getRepository(ProviderAvailabilitySlot)
      .createQueryBuilder('s')
      .where('s.provider_user_id = :uid', { uid: providerUserId })
      .andWhere("s.status = 'AVAILABLE'")
      .andWhere('s.starts_at > now()')
      .andWhere("(s.modality = :modality OR :modality = 'unsure')", {
        modality,
      })
      .orderBy('s.starts_at', 'ASC')
      .take(1)
      .getMany();

    if (slots.length > 0) {
      const withinTwoHours =
        slots[0].starts_at.getTime() - Date.now() <= 2 * 3_600_000;
      return {
        available: true,
        immediate: withinTwoHours,
        nextSlotId: slots[0].slot_id,
        nextSlotStartsAt: slots[0].starts_at.toISOString(),
        nextSlotEndsAt: slots[0].ends_at.toISOString(),
      };
    }

    const [windowMatch] = await manager.query<Array<{ ok: boolean }>>(
      `SELECT EXISTS (
         SELECT 1
         FROM care_matching.provider_availability_windows w
         WHERE w.provider_user_id = $1::uuid
           AND w.active = true
           AND (w.modality = 'any' OR w.modality = $2 OR $2 = 'unsure')
           AND w.weekday = EXTRACT(DOW FROM (now() AT TIME ZONE 'Asia/Tehran'))::int
           AND (EXTRACT(HOUR FROM (now() AT TIME ZONE 'Asia/Tehran')) * 60
                + EXTRACT(MINUTE FROM (now() AT TIME ZONE 'Asia/Tehran')))::int
               BETWEEN w.start_minute AND w.end_minute - 1
       ) AS ok`,
      [providerUserId, modality],
    );
    if (windowMatch?.ok) {
      return {
        available: true,
        immediate: true,
        nextSlotId: null,
        nextSlotStartsAt: null,
        nextSlotEndsAt: null,
      };
    }

    // Also allow any active future weekly window if provider has windows configured
    const [anyWindow] = await manager.query<Array<{ cnt: number }>>(
      `SELECT count(*)::int AS cnt
       FROM care_matching.provider_availability_windows w
       WHERE w.provider_user_id = $1::uuid
         AND w.active = true
         AND (w.modality = 'any' OR w.modality = $2 OR $2 = 'unsure')`,
      [providerUserId, modality],
    );
    if ((anyWindow?.cnt ?? 0) > 0) {
      return {
        available: true,
        immediate: false,
        nextSlotId: null,
        nextSlotStartsAt: null,
        nextSlotEndsAt: null,
      };
    }

    return {
      available: false,
      immediate: false,
      nextSlotId: null,
      nextSlotStartsAt: null,
      nextSlotEndsAt: null,
    };
  }
}
