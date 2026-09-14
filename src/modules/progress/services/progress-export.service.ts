import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { In, LessThan, Repository } from 'typeorm';

import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { AuditService } from '../../audit/services/audit.service';
import { ProgressPdfExportJob } from '../entities/progress-pdf-export-job.entity';
import { ProgressExportStatus } from '../enums/progress-export-status.enum';
import { PROGRESS_TABS, ProgressTab } from '../enums/progress-tab.enum';
import { MAIL_TRANSPORT, maskEmail } from '../mail/mail-transport.interface';
import type { MailTransport } from '../mail/mail-transport.interface';
import { buildProgressPdfLayout } from '../pdf/progress-pdf-layout-builder';
import { ProgressPdfRendererService } from '../pdf/progress-pdf-renderer.service';
import { ProgressAccessService } from './progress-access.service';
import { ProgressAggregationService } from './progress-aggregation.service';
import { ProgressMonthInfo } from '../utils/progress.types';
import { ProgressAggregateResponse } from './progress-aggregation.service';
import { currentMonthKey } from '../utils/timezone.util';
import { formatMonthLabel } from '../utils/jalali.util';

export interface ExportPdfInput {
  patient_id?: string;
  month: string;
  email: string;
  tabs?: ProgressTab[];
  /** Development/CI convenience: return the PDF so the app can preview it. */
  include_pdf?: boolean;
}

export interface ExportPdfResponse {
  export_id: string;
  status: ProgressExportStatus;
  emailed: boolean;
  month_key: string;
  month_label: string;
  period_label: string;
  timezone: string;
  recipient_masked: string;
  subject_name: string;
  tabs: ProgressTab[];
  pdf_bytes: number;
  event_count: number;
  pages: number;
  font_embedded: boolean;
  font_family: string;
  /** Populated only with `include_pdf`; kept out of every other response so the
   *  idempotency cache can never store a megabyte of base64 per request. */
  pdf_base64?: string;
  delivery_note: string | null;
}

/**
 * ProgressExportService — "Export as PDF" end to end.
 *
 * What it guarantees:
 *  1. **Authorization first.** The subject comes from `ProgressAccessService`
 *     (never trusted from the client) and every requested tab is permission
 *     checked before a single row is read.
 *  2. **Only months with data.** `month` is validated against the same
 *     available-months query the app's picker is built from, so the user
 *     cannot export an empty report and the FE never guesses which months exist.
 *  3. **The report mirrors the screen.** The aggregation read model (which
 *     already applies the user's saved layout, hidden cards and per-card time
 *     ranges) is the only input to the PDF.
 *  4. **Honest delivery status.** A job is SENT only when a real transport
 *     accepted the message. With `MAIL_TRANSPORT=logging` the row records
 *     `pdf_bytes` but stays FAILED with a visible reason, because claiming a
 *     delivery that never happened would be a lie in the audit trail.
 *  5. **Double-submit protection.** One open (pending/running) job per
 *     (user, subject, month); the DB partial unique index is the authority and
 *     the pre-check exists only to return a friendly Persian message.
 *
 * Privacy: only a masked recipient address is persisted, and the response is
 * metadata-only by default.
 */
@Injectable()
export class ProgressExportService {
  private readonly logger = new Logger(ProgressExportService.name);

  constructor(
    @InjectRepository(ProgressPdfExportJob)
    private readonly jobs: Repository<ProgressPdfExportJob>,
    private readonly access: ProgressAccessService,
    private readonly aggregation: ProgressAggregationService,
    private readonly renderer: ProgressPdfRendererService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    @Inject(MAIL_TRANSPORT) private readonly mail: MailTransport,
  ) {}

  /** Months the picker may offer — the backend is the only source of truth. */
  async months(
    actor: AuthenticatedUser,
    patientId?: string,
  ): Promise<{
    subject: { patient_id: string; display_name: string; timezone: string };
    months: ProgressMonthInfo[];
  }> {
    const { patient, context } = await this.access.requireTab(
      actor,
      patientId,
      PROGRESS_TABS[0],
    );
    const months = await this.aggregation.availableMonths(patient, {
      tabs: context.permitted_tabs,
    });
    return {
      subject: {
        patient_id: patient.patient_id,
        display_name: context.display_name,
        timezone: context.timezone,
      },
      months,
    };
  }

  async exportPdf(
    actor: AuthenticatedUser,
    input: ExportPdfInput,
  ): Promise<ExportPdfResponse> {
    const monthKey = this.assertMonthKey(input.month);
    const email = this.access.assertValidEmail(input.email);
    const tabs = this.resolveTabs(input.tabs);

    const { patient, context } = await this.access.requireTab(
      actor,
      input.patient_id,
      tabs[0],
    );
    for (const tab of tabs) {
      if (!context.permitted_tabs.includes(tab)) {
        throw new NotFoundException(
          `This health subject has no "${tab}" data available to you`,
        );
      }
    }

    const available = await this.aggregation.availableMonths(patient, { tabs });
    const match = available.find(
      (month) => month.month_key === monthKey && month.has_data,
    );
    if (!match) {
      throw new BadRequestException({
        code: 'PROGRESS_MONTH_EMPTY',
        message: `در ${formatMonthLabel(monthKey)} داده‌ای برای این فرد ثبت نشده است`,
        available_months: available.map((month) => month.month_key),
      });
    }

    const open = await this.jobs.findOne({
      where: {
        requested_by: actor.user_id,
        patient_id: patient.patient_id,
        month_key: monthKey,
        status: In([
          ProgressExportStatus.PENDING,
          ProgressExportStatus.RUNNING,
        ]),
      },
    });
    if (open) {
      throw new ConflictException({
        code: 'PROGRESS_EXPORT_IN_FLIGHT',
        message: 'EXPORT.MONTH_ALREADY_IN_PROGRESS',
        export_id: open.id,
      });
    }

    const job = await this.createJob({
      actor,
      patient,
      monthKey,
      email,
      timezone: context.timezone,
    });

    try {
      const response = await this.aggregation.aggregate(actor, {
        patient_id: patient.patient_id,
        range: 'month',
        month: monthKey,
        limit: 200,
        tab: tabs.length === 1 ? tabs[0] : undefined,
      });
      const scoped =
        tabs.length === 1
          ? response
          : await this.mergeTabs(actor, patient, tabs, monthKey, response);

      const periodLabel = `${scoped.range.from_day_key} – ${scoped.range.to_day_key}`;
      const layout = buildProgressPdfLayout({
        response: scoped,
        monthKey,
        periodLabel,
        recipientEmail: email,
        generatedAt: new Date(),
      });
      const rendered = this.renderer.render(layout);

      job.status = ProgressExportStatus.RUNNING;
      job.pdf_bytes = rendered.buffer.length;
      job.event_count = scoped.range.days
        ? match.event_count
        : match.event_count;
      job.period_label = periodLabel;
      await this.jobs.save(job);

      const send = await this.mail.send({
        to: email,
        subject: `گزارش پیشرفت سلامت — ${context.display_name} — ${formatMonthLabel(monthKey)}`,
        text: this.plainTextBody({
          subjectName: context.display_name,
          monthKey,
          periodLabel,
          eventCount: tabs.reduce(
            (sum, tab) => sum + (scoped.tabs[tab]?.event_count ?? 0),
            0,
          ),
          timezone: context.timezone,
          pages: rendered.pages,
          fontEmbedded: rendered.embedded_font,
        }),
        attachments: [
          {
            filename: `progress-${monthKey}.pdf`,
            content: rendered.buffer,
            contentType: 'application/pdf',
          },
        ],
        requestId: job.id,
      });

      if (send.accepted) {
        job.status = ProgressExportStatus.SENT;
        job.provider_message_id = send.provider_message_id;
        job.sent_at = new Date();
        job.error_message = null;
      } else {
        job.status = ProgressExportStatus.FAILED;
        job.error_message = (send.error ?? 'delivery refused').slice(0, 250);
      }
      await this.jobs.save(job);

      await this.audit
        .log({
          entityType: 'progress_export_job',
          entityId: job.id,
          action: send.accepted
            ? 'export_pdf_sent'
            : 'export_pdf_delivery_failed',
          userId: actor.user_id,
          payload: {
            patient_id: patient.patient_id,
            month_key: monthKey,
            tabs,
            recipient_mask: maskEmail(email),
            pdf_bytes: rendered.buffer.length,
            pages: rendered.pages,
            font_embedded: rendered.embedded_font,
            transport: send.transport,
          },
        })
        .catch((error: Error) =>
          this.logger.warn(`audit log skipped: ${error.message}`),
        );

      return {
        export_id: job.id,
        status: job.status,
        emailed: send.accepted,
        month_key: monthKey,
        month_label: formatMonthLabel(monthKey),
        period_label: periodLabel,
        timezone: context.timezone,
        recipient_masked: maskEmail(email),
        subject_name: context.display_name,
        tabs,
        pdf_bytes: rendered.buffer.length,
        event_count: match.event_count,
        pages: rendered.pages,
        font_embedded: rendered.embedded_font,
        font_family: rendered.font_family,
        ...(input.include_pdf && this.allowInlinePdf()
          ? { pdf_base64: rendered.buffer.toString('base64') }
          : {}),
        delivery_note: send.accepted ? null : (send.error ?? 'delivery failed'),
      };
    } catch (error) {
      await this.failJob(job, error);
      throw error;
    }
  }

  /**
   * Housekeeping: failed jobs older than `days` carry only an error string, so
   * they can be pruned without touching the audit trail (the `audit` table
   * keeps the record that an export was attempted).
   */
  async purgeOldFailedJobs(days: number): Promise<number> {
    const cutoff = new Date(Date.now() - Math.max(1, days) * 86_400_000);
    const result = await this.jobs.delete({
      status: ProgressExportStatus.FAILED,
      created_at: LessThan(cutoff),
    });
    return result.affected ?? 0;
  }

  // ------------------------------------------------------------- internals

  /**
   * A month report covers four tabs, while `aggregate()` is tab-scoped to keep
   * the screen payload small. Fetch the remaining tabs and merge, so the PDF
   * uses exactly the same aggregation code as the UI (no second SQL path).
   */
  private async mergeTabs(
    actor: AuthenticatedUser,
    patient: Patient,
    tabs: ProgressTab[],
    monthKey: string,
    base: ProgressAggregateResponse,
  ): Promise<ProgressAggregateResponse> {
    const merged: ProgressAggregateResponse = {
      ...base,
      tabs: { ...base.tabs },
      view: { ...base.view, sections: [...base.view.sections] },
    };
    for (const tab of tabs) {
      if (merged.tabs[tab]) continue;
      const response = await this.aggregation.aggregate(actor, {
        patient_id: patient.patient_id,
        range: 'month',
        month: monthKey,
        limit: 200,
        tab,
      });
      const domain = response.tabs[tab];
      if (!domain) continue;
      merged.tabs[tab] = domain;
      // The section registry is per-tab; extend it so "customize" metadata and
      // the PDF agree on which cards exist for the whole month.
      for (const section of response.view.sections) {
        if (
          !merged.view.sections.some((existing) => existing.id === section.id)
        ) {
          merged.view.sections.push(section);
        }
      }
    }
    return merged;
  }

  private async createJob(input: {
    actor: AuthenticatedUser;
    patient: Patient;
    monthKey: string;
    email: string;
    timezone: string;
  }): Promise<ProgressPdfExportJob> {
    try {
      return await this.jobs.save(
        this.jobs.create({
          requested_by: input.actor.user_id,
          patient_id: input.patient.patient_id,
          month_key: input.monthKey,
          recipient_mask: maskEmail(input.email),
          timezone: input.timezone,
          status: ProgressExportStatus.PENDING,
          period_label: null,
          provider_message_id: null,
          pdf_bytes: null,
          event_count: null,
          error_message: null,
          sent_at: null,
        }),
      );
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException({
          code: 'PROGRESS_EXPORT_IN_FLIGHT',
          message: 'EXPORT.MONTH_ALREADY_IN_PROGRESS',
        });
      }
      throw error;
    }
  }

  private async failJob(
    job: ProgressPdfExportJob,
    error: unknown,
  ): Promise<void> {
    const message = (error as Error)?.message ?? 'export failed';
    try {
      await this.jobs.update(
        {
          id: job.id,
          status: In([
            ProgressExportStatus.PENDING,
            ProgressExportStatus.RUNNING,
          ]),
        },
        {
          status: ProgressExportStatus.FAILED,
          error_message: message.slice(0, 250),
        },
      );
    } catch (inner) {
      this.logger.error(
        `could not mark export ${job.id} failed: ${(inner as Error).message}`,
      );
    }
  }

  private assertMonthKey(month: string): string {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month ?? '')) {
      throw new BadRequestException('month must be a YYYY-MM key');
    }
    const current = currentMonthKey('Asia/Tehran');
    if (month > current) {
      throw new BadRequestException({
        code: 'PROGRESS_MONTH_IN_FUTURE',
        message: 'EXPORT.FUTURE_MONTH_FORBIDDEN',
      });
    }
    return month;
  }

  private resolveTabs(tabs?: ProgressTab[]): ProgressTab[] {
    const list = (tabs ?? PROGRESS_TABS).filter((tab) =>
      PROGRESS_TABS.includes(tab),
    );
    if (!list.length) {
      throw new BadRequestException(
        'At least one tab must be included in the export',
      );
    }
    return [...new Set(list)];
  }

  private allowInlinePdf(): boolean {
    return (
      String(this.config.get('PROGRESS_EXPORT_ALLOW_INLINE_PDF') ?? 'false') ===
      'true'
    );
  }

  private isUniqueViolation(error: any): boolean {
    return (
      error?.code === '23505' ||
      /duplicate key value/i.test(String(error?.message))
    );
  }

  private plainTextBody(input: {
    subjectName: string;
    monthKey: string;
    periodLabel: string;
    eventCount: number;
    timezone: string;
    pages: number;
    fontEmbedded: boolean;
  }): string {
    const lines = [
      `گزارش پیشرفت سلامت برای ${input.subjectName}`,
      `ماه: ${formatMonthLabel(input.monthKey)} (${input.monthKey})`,
      `بازه: ${input.periodLabel}`,
      `منطقهٔ زمانی فرد: ${input.timezone}`,
      `تعداد رویدادها: ${input.eventCount}`,
      `تعداد صفحات: ${input.pages}`,
      '',
      'این گزارش به‌صورت خودکار ساخته شده و جایگزین نظر پزشک نیست.',
      'در صورت باز نشدن فارسی، فایل PDF را با یک نمایش‌دهندهٔ فارسی‌بازخوان باز کنید.',
    ];
    if (!input.fontEmbedded) {
      lines.push(
        'توجه: فونت فارسی روی سرور در دسترس نبود؛ متن فارسی در این نسخه ساده‌سازی شده است.',
      );
    }
    return lines.join('\n');
  }
}
