import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { MedicalAuditLog } from '../../../entities/audit/medical-audit-log.entity';
import type { AuditQueryDto } from '../dtos/audit-query.dto';

/**
 * Payload masking (OPS-033): the audit center must answer WHO/WHAT/WHEN/
 * TARGET/RESULT without dumping raw JSONB. Every string value inside the
 * payload is PII-masked (email/phone shapes), keys that look like secrets or
 * clinical content are dropped entirely, and the whole payload is truncated
 * after 600 characters of JSON. The masked form is still useful triage
 * context — it just cannot leak.
 */
const FORBIDDEN_PAYLOAD_KEYS =
  /(password|token|secret|hash|salt|note|body|content|data)/i;
const EMAIL_SHAPE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE_SHAPE = /\+?\d[\d\s-]{7,}\d/g;
const PAYLOAD_JSON_LIMIT = 600;

export function sanitizePayload(
  payload: unknown,
): Record<string, unknown> | null {
  if (payload === null || payload === undefined) return null;

  const maskStrings = (value: unknown, depth = 0): unknown => {
    if (depth > 4) return '…';
    if (typeof value === 'string') {
      return value
        .replace(
          EMAIL_SHAPE,
          (m) => `${m.slice(0, 1)}***@${m.split('@')[1]?.slice(0, 1)}***`,
        )
        .replace(PHONE_SHAPE, (m) => `${m.slice(0, 4)}***${m.slice(-2)}`);
    }
    if (Array.isArray(value))
      return value.slice(0, 10).map((v) => maskStrings(v, depth + 1));
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (FORBIDDEN_PAYLOAD_KEYS.test(k)) {
          out[k] = '***';
        } else {
          out[k] = maskStrings(v, depth + 1);
        }
      }
      return out;
    }
    return value;
  };

  let json = JSON.stringify(maskStrings(payload));
  if (json.length > PAYLOAD_JSON_LIMIT) {
    json = `${json.slice(0, PAYLOAD_JSON_LIMIT)}…`;
  }
  try {
    return JSON.parse(json);
  } catch {
    return { truncated: json };
  }
}

/**
 * Export throttle (OPS-033): the EXPORT_DEFAULTS pattern requested by the
 * roadmap — per-IP sliding window AND a per-actor cooldown. In-memory by
 * design: this protects ONE node; a multi-node deployment should move the
 * store to Redis (documented in the phase report, not silently assumed).
 */
export const EXPORT_DEFAULTS = {
  ipWindowSec: 3600,
  ipLimitPerWindow: 6,
  cooldownSec: 60,
};

export class ExportThrottle {
  private ipHits = new Map<string, number[]>();
  private lastExportAt = new Map<string, number>();

  check(
    ip: string,
    actorId: string,
    now = Date.now(),
  ): { allowed: boolean; retryAfterSec?: number } {
    const windowMs = EXPORT_DEFAULTS.ipWindowSec * 1000;
    const hits = (this.ipHits.get(ip) ?? []).filter((t) => now - t < windowMs);

    if (hits.length >= EXPORT_DEFAULTS.ipLimitPerWindow) {
      const retryAfterSec = Math.ceil((hits[0] + windowMs - now) / 1000);
      return { allowed: false, retryAfterSec };
    }

    const last = this.lastExportAt.get(actorId);
    if (last !== undefined && now - last < EXPORT_DEFAULTS.cooldownSec * 1000) {
      return {
        allowed: false,
        retryAfterSec: Math.ceil(
          (last + EXPORT_DEFAULTS.cooldownSec * 1000 - now) / 1000,
        ),
      };
    }

    hits.push(now);
    this.ipHits.set(ip, hits);
    this.lastExportAt.set(actorId, now);
    return { allowed: true };
  }
}

/** Hard cap so the export can never become an unbounded extraction endpoint. */
export const EXPORT_MAX_ROWS = 10_000;

@Injectable()
export class AdminAuditService {
  private readonly throttle = new ExportThrottle();

  constructor(
    @InjectRepository(MedicalAuditLog)
    private readonly auditRepo: Repository<MedicalAuditLog>,
  ) {}

  private baseQuery(dto: AuditQueryDto) {
    const qb = this.auditRepo.createQueryBuilder('a');

    if (dto.entity_type)
      qb.andWhere('a.entity_type = :entityType', {
        entityType: dto.entity_type,
      });
    if (dto.entity_id)
      qb.andWhere('a.entity_id = :entityId', { entityId: dto.entity_id });
    if (dto.actor) qb.andWhere('a.performed_by = :actor', { actor: dto.actor });
    if (dto.action) qb.andWhere('a.action = :action', { action: dto.action });
    if (dto.from)
      qb.andWhere('a.created_at >= :from', { from: new Date(dto.from) });
    if (dto.to) qb.andWhere('a.created_at <= :to', { to: new Date(dto.to) });

    return qb;
  }

  /**
   * The center reads REAL audit rows only. Each read is itself audited
   * (`audit.read`) — safe by construction: the write is a plain insert and
   * never re-enters this path, so two reads yield exactly two self-log rows
   * (asserted by the e2e).
   */
  async list(dto: AuditQueryDto, actorId: string) {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;

    const qb = this.baseQuery(dto)
      .orderBy('a.created_at', 'DESC')
      .addOrderBy('a.id', 'ASC')
      .take(limit)
      .skip((page - 1) * limit);

    const [rows, total] = await qb.getManyAndCount();

    await this.auditRepo.insert({
      entity_type: 'audit',
      entity_id: actorId,
      action: 'audit.read',
      performed_by: actorId,
      // (insert typing on a jsonb column is looser than the runtime contract)
      payload: {
        scope: 'list',
        result_count: rows.length,
        filters: sanitizePayload({ ...dto }),
      } as any,
    });

    return {
      total,
      page,
      limit,
      items: rows.map((row) => this.toProjection(row)),
    };
  }

  /**
   * Export: separate permission (guard), throttled (per-IP window + per-actor
   * cooldown), hard-capped, masked with the SAME sanitizer, and itself
   * audited (audit.export) with the filter shape — never the row contents.
   */
  async export(
    dto: AuditQueryDto,
    actorId: string,
    ip: string,
  ): Promise<
    | { allowed: true; csv: string; rowCount: number; auditId: string }
    | {
        allowed: false;
        retryAfterSec: number;
      }
  > {
    const verdict = this.throttle.check(ip, actorId);
    if (!verdict.allowed) {
      return {
        allowed: false,
        retryAfterSec: verdict.retryAfterSec ?? EXPORT_DEFAULTS.cooldownSec,
      };
    }

    const rows = await this.baseQuery(dto)
      .orderBy('a.created_at', 'DESC')
      .addOrderBy('a.id', 'ASC')
      .take(EXPORT_MAX_ROWS)
      .getMany();

    const header = [
      'id',
      'created_at',
      'action',
      'entity_type',
      'entity_id',
      'performed_by',
      'result',
      'correlation_id',
      'organization_id',
      'ip',
      'payload',
    ];
    const escape = (value: unknown) => {
      const s = value === null || value === undefined ? '' : String(value);
      return `"${s.replace(/"/g, '""')}"`;
    };
    const lines = [header.join(',')];
    for (const row of rows) {
      lines.push(
        [
          row.id,
          row.created_at?.toISOString?.() ?? row.created_at,
          row.action,
          row.entity_type,
          row.entity_id,
          row.performed_by,
          row.result,
          row.correlation_id,
          row.organization_id,
          row.ip,
          JSON.stringify(sanitizePayload(row.payload) ?? {}),
        ]
          .map(escape)
          .join(','),
      );
    }

    const inserted = await this.auditRepo.insert({
      entity_type: 'audit',
      entity_id: actorId,
      action: 'audit.export',
      performed_by: actorId,
      payload: {
        scope: 'export',
        row_count: rows.length,
        filters: sanitizePayload({ ...dto }),
      } as any,
    });

    return {
      allowed: true,
      csv: lines.join('\n'),
      rowCount: rows.length,
      auditId: inserted.identifiers?.[0]?.id ?? '',
    };
  }

  private toProjection(row: MedicalAuditLog) {
    return {
      id: row.id,
      created_at: row.created_at,
      action: row.action,
      entity_type: row.entity_type,
      entity_id: row.entity_id,
      performed_by: row.performed_by,
      result: row.result,
      correlation_id: row.correlation_id,
      organization_id: row.organization_id,
      ip: row.ip,
      payload: sanitizePayload(row.payload),
    };
  }
}
