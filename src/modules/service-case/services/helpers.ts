import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';

import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { CaseActorKind, CaseStatus } from '../constants';

export const PHARMACIST_DOMAIN = 'pharmacist_services' as const;
export const TEXT_CONSULTATION_KEY = 'text_consultation' as const;

export function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  return (error as { code?: unknown }).code === '23505';
}

/** All idempotency keys are actor/operation scoped; a replay re-checks authz. */
export function scopedKey(
  parts: readonly (string | number | null | undefined)[],
): string {
  return createHash('sha256')
    .update(parts.map((part) => String(part ?? '-')).join('|'))
    .digest('hex')
    .slice(0, 64);
}

export function newCaseNumber(now = new Date()): string {
  const stamp = now.toISOString().slice(0, 10).replace(/-/g, '');
  return `PSC-${stamp}-${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`;
}

/** Config values are required product decisions — no silent numeric defaults. */
export function requiredPositiveInt(
  config: Record<string, unknown>,
  key: string,
): number {
  const value = config[key];
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new ServiceUnavailableException(
      `POLICY_NOT_CONFIGURED: ${key} must be a positive integer`,
    );
  }
  return value;
}

export function requiredString(
  config: Record<string, unknown>,
  key: string,
): string {
  const value = config[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ServiceUnavailableException(
      `POLICY_NOT_CONFIGURED: ${key} must be a non-empty string`,
    );
  }
  return value;
}

export function requiredObject(
  config: Record<string, unknown>,
  key: string,
): Record<string, unknown> {
  const value = config[key];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ServiceUnavailableException(
      `POLICY_NOT_CONFIGURED: ${key} must be an object`,
    );
  }
  return value as Record<string, unknown>;
}

export function actorKindFor(actor: AuthenticatedUser): CaseActorKind {
  switch (actor.role) {
    case UserRole.PATIENT:
    case UserRole.CAREGIVER:
      return 'patient';
    case UserRole.PHARMACIST:
    case UserRole.DOCTOR:
      return 'provider';
    case UserRole.ADMIN:
    case UserRole.SUPER_ADMIN:
      return 'admin';
    default:
      return 'patient';
  }
}

export function parseIdempotencyKey(value: string | undefined): string {
  if (!value || !value.trim() || value.length > 255) {
    throw new BadRequestException('Invalid Idempotency-Key');
  }
  return value.trim();
}

/** Audit/outbox payloads carry state codes and identifiers ONLY. */
export function safeMetadata(
  input: Record<string, unknown>,
): Record<string, unknown> {
  const forbidden = [
    'content',
    'question',
    'answer',
    'description',
    'file',
    'health',
    'medical',
    'phi',
    'record',
    'clinical',
    'diagnosis',
    'prescription',
    'purpose',
    'scope',
    'note',
    'message',
    'subject',
    'body',
    'raw',
    'payload',
    'token',
    'secret',
    'password',
    'credential',
    'authorization',
    'cookie',
    'session',
    'jwt',
    'signature',
    'authority',
    'api_key',
    'access_key',
    'private_key',
    'encrypted',
    'ciphertext',
    'bytes',
    'base64',
    'name',
    'phone',
    'email',
    'address',
    'dob',
    'ssn',
    'national',
  ];
  const safeValue = (value: unknown): unknown => {
    if (typeof value === 'string') {
      if (
        value.length > 120 ||
        /Bearer\s|eyJ[A-Za-z0-9_-]|BEGIN [A-Z ]*PRIVATE KEY/i.test(value)
      ) {
        return '[redacted]';
      }
      return value;
    }
    return value;
  };
  return Object.fromEntries(
    Object.entries(input)
      .filter(
        ([key, value]) =>
          !forbidden.some((word) => key.toLowerCase().includes(word)) &&
          (typeof value === 'string' ||
            typeof value === 'number' ||
            typeof value === 'boolean' ||
            value === null),
      )
      .map(([key, value]) => [key, safeValue(value)]),
  );
}

export function isCaseStatus(value: unknown): value is CaseStatus {
  return typeof value === 'string';
}
