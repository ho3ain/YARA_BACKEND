import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';

import { OperationalMetricsService } from './operational-metrics.service';

export interface TemplateResolution {
  configured: boolean;
  templateKey: string | null;
  version: string | null;
  locale: string | null;
  reason: string;
  retryable: boolean;
}

/**
 * Truthful template resolution. No approved template, wording, locale or
 * delivery promise exists until the Product Owner/legal decision (D-11).
 * Missing templates are recorded as failed/retryable, never silently skipped
 * and never reported as delivered. No PHI is placed in the outbox by this path.
 */
@Injectable()
export class NotificationTemplateResolverService {
  constructor(private readonly metrics: OperationalMetricsService) {}

  resolve(
    eventType: string,
    locale: string | null = null,
    config?: Record<string, unknown>,
  ): TemplateResolution {
    void locale;
    if (!/^[a-z][a-z0-9_.-]{2,100}$/.test(eventType)) {
      return {
        configured: false,
        templateKey: null,
        version: null,
        locale: null,
        reason: 'INVALID_EVENT_TYPE',
        retryable: false,
      };
    }
    const templates = config?.templates;
    const version = config?.template_version;
    const approval = config?.approval_status;
    if (
      config &&
      typeof templates === 'object' &&
      templates !== null &&
      !Array.isArray(templates) &&
      typeof version === 'string' &&
      version.length > 0 &&
      process.env.NODE_ENV !== 'production'
    ) {
      const entry = (templates as Record<string, unknown>)[eventType];
      if (
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as { subject?: unknown }).subject === 'string' &&
        typeof (entry as { body?: unknown }).body === 'string'
      ) {
        return {
          configured: true,
          templateKey: eventType,
          version,
          locale: null,
          reason: 'CONFIGURED_FOR_NON_PRODUCTION_TEST',
          retryable: false,
        };
      }
    }
    if (
      process.env.NODE_ENV === 'production' &&
      approval !== 'product_approved'
    ) {
      return {
        configured: false,
        templateKey: null,
        version: null,
        locale: null,
        reason: 'NOTIFICATION_TEMPLATE_NOT_PRODUCT_APPROVED',
        retryable: true,
      };
    }
    return {
      configured: false,
      templateKey: null,
      version: null,
      locale: null,
      reason: 'NOTIFICATION_TEMPLATE_NOT_APPROVED',
      retryable: true,
    };
  }

  async recordMissing(
    manager: EntityManager | undefined,
    eventType: string,
    config?: Record<string, unknown>,
  ): Promise<TemplateResolution> {
    const result = this.resolve(eventType, null, config);
    if (!result.configured) {
      await this.metrics.increment(manager, 'notification.template_missing');
    }
    return result;
  }
}
