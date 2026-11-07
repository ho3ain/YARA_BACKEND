import { createHash } from 'crypto';

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`);
  return `{${entries.join(',')}}`;
}

export function hashConfig(config: Record<string, unknown>): string {
  return createHash('sha256').update(stableStringify(config)).digest('hex');
}

export function deepMerge<T extends Record<string, unknown>>(
  base: T,
  patch: Record<string, unknown>,
): T {
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      typeof result[key] === 'object' &&
      result[key] !== null &&
      !Array.isArray(result[key])
    ) {
      result[key] = deepMerge(
        result[key] as Record<string, unknown>,
        value as Record<string, unknown>,
      );
    } else {
      result[key] = value;
    }
  }
  return result as T;
}

export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '23505'
  );
}

const FORBIDDEN_KEYS = [
  'password',
  'token',
  'secret',
  'credential',
  'authorization',
  'body',
  'raw',
  'phi',
  'medical',
  'health',
  'record',
  'content',
  'message',
  'phone',
  'email',
  'nationalid',
  'jwt',
  'cookie',
  'privatekey',
  'apikey',
];

/** Bounded, PHI-free metadata for audit/metrics/logs (§11 / §14). */
export function safeCommerceMetadata(
  record: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    const lowered = key.toLowerCase();
    if (FORBIDDEN_KEYS.some((bad) => lowered.includes(bad))) continue;
    if (typeof value === 'string' && value.length > 120) {
      out[key] = '[redacted-long-value]';
      continue;
    }
    if (typeof value === 'object' && value !== null) {
      out[key] = '[redacted-object]';
      continue;
    }
    out[key] = value;
  }
  return out;
}

export function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

export function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}
