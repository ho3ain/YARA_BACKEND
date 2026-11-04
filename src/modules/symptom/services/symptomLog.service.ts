import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ConflictException,
  InternalServerErrorException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import { DataSource, In, QueryFailedError, Repository } from 'typeorm';

import { ApiIdempotencyKey } from '../../../entities/public/idempotency-key.entity';
import { Symptom } from '../../../entities/symptom/symptom.entity';
import { SymptomLog } from '../../../entities/symptom/symptomLog.entity';
import { SymptomLogItem } from '../../../entities/symptom/symptomLogItem.entity';
import { SymptomPlan } from '../../../entities/symptom/symptomPlan.entity';
import {
  CreateSymptomLogDto,
  SYMPTOM_LOG_NOTE_MAX_LENGTH,
} from '../dto/createSymptomLog.dto';
import { SymptomSubjectService } from './symptomSubject.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { AuditService } from '../../audit/services/audit.service';
import { EntityManager } from 'typeorm';

const SEVERITY_MIN = 0;
const SEVERITY_MAX = 10;
const MOOD_MIN = 0;
const MOOD_MAX = 10;
const IDEMPOTENCY_ENDPOINT = 'POST /symptom-logs';

interface NormalizedSymptomLogItem {
  symptom_id: string;
  severity: number | null;
}

@Injectable()
export class SymptomLogService {
  constructor(
    @InjectRepository(SymptomPlan)
    private readonly planRepo: Repository<SymptomPlan>,
    @InjectRepository(SymptomLog)
    private readonly logRepo: Repository<SymptomLog>,
    @InjectRepository(Symptom)
    private readonly symptomRepo: Repository<Symptom>,
    private readonly dataSource: DataSource,
    private readonly subjectService: SymptomSubjectService,
    private readonly patientAccess: PatientAccessService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Creates a symptom/mood entry for the canonical Patient/Actor pair.
   *
   * Contract:
   *   - `plan_id` is optional — manual entries are stored without a plan;
   *   - multiple entries per local day are legitimate entries (only a
   *     repeated Idempotency-Key is a retry, never a second record);
   *   - `items` may be empty and a selected symptom may have no severity
   *     (`null` means “not recorded”, never zero);
   *   - `logged_at` is the client-selected record instant when supplied and
   *     is never replaced by the synchronization/receipt time.
   */
  async createLog(
    actor: AuthenticatedUser,
    patient: Patient,
    dto: CreateSymptomLogDto,
    idempotencyKey?: string,
  ): Promise<SymptomLog> {
    this.subjectService.validateLegacyProfile(
      patient.patient_id,
      dto.profile_id,
    );

    if (dto.patient_id && dto.patient_id !== patient.patient_id) {
      throw new BadRequestException(
        'Requested patient does not match the resolved patient',
      );
    }

    const items = this.normalizeItems(dto.items);
    this.validateMoodScore(dto.mood_score);
    const loggedAt = this.parseLoggedAt(dto.logged_at);
    const note = this.normalizeNote(dto.note);
    const planId = dto.plan_id ?? null;

    const idempotency = this.prepareIdempotency(
      actor,
      patient,
      dto,
      planId,
      loggedAt,
      note,
      items,
      idempotencyKey,
    );
    // Q18 (Phase-2 decision register): Mood and Symptoms are independently
    // permissioned. A mood-only entry (no symptom items) requires LOG_MOOD
    // alone — it must not silently demand LOG_SYMPTOMS, and LOG_MOOD must
    // never unlock symptom items. An entry carrying both still requires
    // both. An entry with neither keeps the historical LOG_SYMPTOMS gate.
    const hasMood = dto.mood_score !== undefined && dto.mood_score !== null;
    const hasSymptoms = items.length > 0;
    const lockAccess = async (manager: EntityManager) => {
      if (hasSymptoms || !hasMood) {
        await this.patientAccess.lockCurrentCaregiverAccess(
          manager,
          patient.patient_id,
          actor.user_id,
          CaregiverPermission.LOG_SYMPTOMS,
        );
      }
      if (hasMood) {
        await this.patientAccess.lockCurrentCaregiverAccess(
          manager,
          patient.patient_id,
          actor.user_id,
          CaregiverPermission.LOG_MOOD,
        );
      }
    };
    const replayAuthorized = () =>
      this.dataSource.transaction(async (manager) => {
        await lockAccess(manager);
        if (!idempotency) return null;
        const existing = await this.findIdempotencyRecord(idempotency.keyHash);
        return existing
          ? this.resolveIdempotencyReplay(
              existing,
              idempotency.endpoint,
              patient.patient_id,
            )
          : null;
      });
    if (idempotency) {
      const existing = await replayAuthorized();
      if (existing) return existing;
    }

    if (planId) {
      const plan = await this.planRepo.findOne({
        where: { plan_id: planId, active: true },
      });
      if (!plan) {
        throw new NotFoundException('Active symptom plan not found');
      }
      if (plan.patient_id !== patient.patient_id) {
        throw new BadRequestException(
          'Plan does not belong to the requested patient',
        );
      }
    }

    await this.assertSymptomsExist(items);

    const timezone = patient.timezone ?? 'UTC';
    const logDay = this.computeLocalDay(loggedAt, timezone);

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    let savedLogId: string | null = null;
    try {
      await lockAccess(queryRunner.manager);
      const savedLog = await queryRunner.manager.save(
        queryRunner.manager.create(SymptomLog, {
          plan_id: planId,
          patient_id: patient.patient_id,
          recorded_by_user_id: actor.user_id,
          user_id: actor.user_id,
          profile_id: dto.profile_id ?? patient.patient_id,
          logged_at: loggedAt,
          log_day: logDay,
          timezone,
          mood_score: dto.mood_score ?? null,
          note,
        }),
      );
      savedLogId = savedLog.log_id;

      if (items.length > 0) {
        const itemsToCreate = items.map((item) =>
          queryRunner.manager.create(SymptomLogItem, {
            log_id: savedLog.log_id,
            symptom_id: item.symptom_id,
            severity: item.severity,
          }),
        );
        await queryRunner.manager.save(SymptomLogItem, itemsToCreate);
      }

      if (idempotency) {
        // The key commits in the same transaction as the entry and stores
        // only the new log ID — no health payload is duplicated into the
        // API idempotency table.
        await queryRunner.manager.insert(ApiIdempotencyKey, {
          key: idempotency.keyHash,
          user_id: actor.user_id,
          endpoint: idempotency.endpoint,
          // TypeORM maps the jsonb `response?: any` column to a
          // primitive-only deep-partial union; this object is the actual
          // documented jsonb payload (same pattern as support OPS-047).
          response: { log_id: savedLog.log_id } as never,
        });
      }

      await this.audit.log({
        entityType: 'symptom_log',
        entityId: savedLog.log_id,
        action: 'symptom.logged',
        userId: actor.user_id,
        entityManager: queryRunner.manager,
        payload: {
          patient_id: patient.patient_id,
          has_mood: dto.mood_score != null,
          item_count: items.length,
        },
      });
      await queryRunner.commitTransaction();
    } catch (err) {
      await queryRunner.rollbackTransaction();

      if (idempotency && this.isIdempotencyKeyRace(err)) {
        const winner = await replayAuthorized();
        if (winner) return winner;
      }
      throw err;
    } finally {
      await queryRunner.release();
    }

    if (!savedLogId) {
      throw new InternalServerErrorException('Failed to save symptom log');
    }
    const fullLog = await this.findById(savedLogId);
    if (!fullLog) {
      throw new InternalServerErrorException('Failed to load saved log');
    }
    return fullLog;
  }

  async getRecentLogs(patientId: string, limit = 10): Promise<SymptomLog[]> {
    const safeLimit = Number.isFinite(limit)
      ? Math.min(100, Math.max(1, Math.trunc(limit)))
      : 10;
    return this.logRepo.find({
      where: { patient_id: patientId },
      relations: ['items', 'items.symptom'],
      order: { logged_at: 'DESC', created_at: 'DESC' },
      take: safeLimit,
    });
  }

  async findById(id: string): Promise<SymptomLog | null> {
    return this.logRepo.findOne({
      where: { log_id: id },
      relations: ['items', 'items.symptom'],
    });
  }

  private normalizeItems(
    rawItems: CreateSymptomLogDto['items'],
  ): NormalizedSymptomLogItem[] {
    if (rawItems === undefined || rawItems === null) return [];
    if (!Array.isArray(rawItems)) {
      throw new BadRequestException('items must be an array');
    }

    const bySymptomId = new Map<string, NormalizedSymptomLogItem>();
    for (const item of rawItems) {
      if (!item || typeof item.symptom_id !== 'string' || !item.symptom_id) {
        throw new BadRequestException('Each symptom item requires symptom_id');
      }

      const severity = item.severity ?? null;
      if (
        severity !== null &&
        (severity < SEVERITY_MIN ||
          severity > SEVERITY_MAX ||
          !Number.isInteger(severity))
      ) {
        throw new BadRequestException(
          `Severity must be an integer in [${SEVERITY_MIN}, ${SEVERITY_MAX}]`,
        );
      }

      const existing = bySymptomId.get(item.symptom_id);
      if (existing) {
        if (existing.severity !== severity) {
          throw new BadRequestException(
            'The same symptom cannot be submitted twice with different severities',
          );
        }
        continue;
      }
      bySymptomId.set(item.symptom_id, {
        symptom_id: item.symptom_id,
        severity,
      });
    }

    return [...bySymptomId.values()];
  }

  private async assertSymptomsExist(
    items: NormalizedSymptomLogItem[],
  ): Promise<void> {
    if (items.length === 0) return;

    const symptomIds = items.map((item) => item.symptom_id);
    const found = await this.symptomRepo.find({
      where: { id: In(symptomIds) },
      select: { id: true },
    });
    if (found.length !== symptomIds.length) {
      throw new BadRequestException('One or more symptoms do not exist');
    }
  }

  private validateMoodScore(moodScore: number | null | undefined): void {
    if (
      moodScore !== undefined &&
      moodScore !== null &&
      (moodScore < MOOD_MIN ||
        moodScore > MOOD_MAX ||
        !Number.isInteger(moodScore))
    ) {
      throw new BadRequestException(
        `Mood score must be an integer in [${MOOD_MIN}, ${MOOD_MAX}]`,
      );
    }
  }

  private parseLoggedAt(rawLoggedAt: string | undefined): Date {
    if (rawLoggedAt === undefined || rawLoggedAt === null) {
      return new Date();
    }
    if (typeof rawLoggedAt !== 'string') {
      throw new BadRequestException('logged_at must be an ISO 8601 timestamp');
    }

    const value = rawLoggedAt.trim();
    // A timestamp without an offset is ambiguous across client/server
    // timezones, so the wire contract requires an explicit Z/offset.
    if (!/[Tt].*(?:[Zz]|[+-]\d{2}:?\d{2})$/.test(value)) {
      throw new BadRequestException(
        'logged_at must be an ISO 8601 timestamp with a timezone offset',
      );
    }

    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException('logged_at must be a valid timestamp');
    }
    return parsed;
  }

  private normalizeNote(rawNote: string | null | undefined): string | null {
    if (rawNote === undefined || rawNote === null) return null;
    if (typeof rawNote !== 'string') {
      throw new BadRequestException('note must be a string');
    }
    if (Array.from(rawNote).length > SYMPTOM_LOG_NOTE_MAX_LENGTH) {
      throw new BadRequestException(
        `Note must contain at most ${SYMPTOM_LOG_NOTE_MAX_LENGTH} Unicode characters`,
      );
    }

    const trimmed = rawNote.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  private prepareIdempotency(
    actor: AuthenticatedUser,
    patient: Patient,
    dto: CreateSymptomLogDto,
    planId: string | null,
    loggedAt: Date,
    note: string | null,
    items: NormalizedSymptomLogItem[],
    rawKey: string | undefined,
  ): { keyHash: string; endpoint: string } | null {
    const key = rawKey?.trim();
    if (!key) return null;
    if (Array.from(key).length > 255) {
      throw new BadRequestException('Idempotency-Key is too long');
    }

    const canonicalPayload = {
      patient_id: patient.patient_id,
      plan_id: planId,
      profile_id: dto.profile_id ?? null,
      logged_at: dto.logged_at == null ? null : loggedAt.toISOString(),
      mood_score: dto.mood_score ?? null,
      note,
      items: [...items].sort((a, b) =>
        a.symptom_id.localeCompare(b.symptom_id),
      ),
    };
    const payloadHash = createHash('sha256')
      .update(JSON.stringify(canonicalPayload))
      .digest('hex');
    const keyHash = createHash('sha256')
      .update(
        `${actor.user_id}:${patient.patient_id}:${IDEMPOTENCY_ENDPOINT}:${key}`,
      )
      .digest('hex');

    return {
      keyHash,
      endpoint: `${IDEMPOTENCY_ENDPOINT}#${payloadHash}`,
    };
  }

  private async findIdempotencyRecord(
    keyHash: string,
  ): Promise<ApiIdempotencyKey | null> {
    return this.dataSource.getRepository(ApiIdempotencyKey).findOne({
      where: { key: keyHash },
    });
  }

  private async resolveIdempotencyReplay(
    existing: ApiIdempotencyKey,
    endpoint: string,
    patientId: string,
  ): Promise<SymptomLog> {
    if (existing.endpoint !== endpoint) {
      throw new ConflictException({
        error_code: 'SYMPTOM_LOG_IDEMPOTENCY_CONFLICT',
        message:
          'This Idempotency-Key was already used with a different request',
      });
    }

    const logId = (existing.response as { log_id?: unknown } | undefined)
      ?.log_id;
    if (typeof logId !== 'string' || !logId) {
      throw new ConflictException({
        error_code: 'SYMPTOM_LOG_IDEMPOTENCY_CONFLICT',
        message:
          'The original symptom log for this Idempotency-Key is unavailable',
      });
    }

    const log = await this.findById(logId);
    if (!log || log.patient_id !== patientId) {
      throw new ConflictException({
        error_code: 'SYMPTOM_LOG_IDEMPOTENCY_CONFLICT',
        message:
          'This Idempotency-Key was already used with a different request',
      });
    }
    return log;
  }

  private isIdempotencyKeyRace(error: unknown): boolean {
    if (!(error instanceof QueryFailedError)) return false;
    const driver = error.driverError as
      { code?: string; table?: string } | undefined;
    return driver?.code === '23505' && driver.table === 'api_idempotency_keys';
  }

  /**
   * Compute YYYY-MM-DD for the given instant in the IANA timezone.
   * Falls back to UTC when timezone is unknown.
   */
  private computeLocalDay(instant: Date, timezone: string): string {
    try {
      const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
      return formatter.format(instant); // en-CA → YYYY-MM-DD
    } catch {
      const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'UTC',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
      return formatter.format(instant);
    }
  }
}
