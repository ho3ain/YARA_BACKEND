import { Injectable, Logger } from '@nestjs/common';

import { safeMetadata } from './helpers';

export interface LogContext {
  event: string;
  correlationId?: string | null;
  traceId?: string | null;
  caseId?: string | null;
  worker?: string | null;
  retry?: number | null;
  [key: string]: unknown;
}

export type ErrorCategory =
  | 'validation'
  | 'authorization'
  | 'dependency_unavailable'
  | 'conflict'
  | 'timeout'
  | 'internal';

/** Structured, PHI-free operational logging. No raw bodies or secrets. */
@Injectable()
export class StructuredLogService {
  private readonly logger = new Logger('PharmacistServices');

  classify(error: unknown): ErrorCategory {
    const code =
      typeof error === 'object' && error !== null
        ? (error as { code?: unknown }).code
        : undefined;
    if (code === '23505' || code === 'CASE_CONCURRENT_MODIFICATION')
      return 'conflict';
    if (typeof code === 'string' && /TIMEOUT|ETIMEDOUT/i.test(code))
      return 'timeout';
    if (error instanceof Error) {
      if (
        /Unauthorized|Forbidden|RLS|CONSENT/i.test(error.name + error.message)
      )
        return 'authorization';
      if (/Validation|BadRequest/i.test(error.name + error.message))
        return 'validation';
      if (
        /Unavailable|ECONNREFUSED|NOT_CONFIGURED/i.test(
          error.name + error.message,
        )
      )
        return 'dependency_unavailable';
    }
    return 'internal';
  }

  private payload(
    level: string,
    context: LogContext,
    extra: Record<string, unknown> = {},
  ) {
    return JSON.stringify({
      level,
      event: context.event,
      correlation_id: context.correlationId ?? null,
      trace_id: context.traceId ?? null,
      case_id: context.caseId ?? null,
      worker: context.worker ?? null,
      retry: context.retry ?? null,
      timestamp: new Date().toISOString(),
      ...safeMetadata(context),
      ...safeMetadata(extra),
    });
  }

  log(context: LogContext): void {
    this.logger.log(this.payload('info', context));
  }

  warn(context: LogContext, extra: Record<string, unknown> = {}): void {
    this.logger.warn(this.payload('warn', context, extra));
  }

  /** Test-only accessor: exposes the exact redacted JSON that would be logged. */
  payloadForTest(
    context: LogContext,
    extra: Record<string, unknown> = {},
  ): string {
    return this.payload('info', context, extra);
  }

  error(
    context: LogContext,
    error: unknown,
    extra: Record<string, unknown> = {},
  ): void {
    this.logger.warn(
      this.payload('error', context, {
        ...extra,
        error_category: this.classify(error),
        error_name: error instanceof Error ? error.name : 'unknown',
      }),
    );
  }
}
