import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { UpdateProgressViewConfigDto } from '../dto/progress-view-config.dto';
import { ProgressTab, PROGRESS_TABS } from '../enums/progress-tab.enum';
import { ProgressViewMode } from '../enums/progress-view-mode.enum';
import { resolveRange, monthEndDayKey } from '../utils/range-resolver.util';
import {
  ProgressChart,
  ProgressDayGroup,
  ProgressDomainResult,
  ProgressMonthInfo,
  ResolvedRange,
} from '../utils/progress.types';
import { currentMonthKey, resolveTimezone } from '../utils/timezone.util';
import { toMonthInfos } from '../utils/day-bucket.util';
import {
  ProgressAccessService,
  ProgressShareGrant,
  ProgressSubjectContext,
} from './progress-access.service';
import { ProgressShareCodeService } from './progress-share-code.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import {
  MEDICATION_SECTION_IDS,
  ProgressMedicationAggregationService,
} from './progress-medication-aggregation.service';
import { ProgressMeasurementAggregationService } from './progress-measurement-aggregation.service';
import {
  ACTIVITY_SECTION_IDS,
  ProgressActivityAggregationService,
} from './progress-activity-aggregation.service';
import {
  SYMPTOM_SECTION_IDS,
  ProgressSymptomAggregationService,
} from './progress-symptom-aggregation.service';
import {
  ProgressViewConfigService,
  ResolvedProgressView,
} from './progress-view-config.service';

const DEFAULT_LIMIT_PER_DAY = 50;
const TABS_WITH_STATIC_SECTIONS: Partial<Record<ProgressTab, string[]>> = {
  [ProgressTab.MEDICATIONS]: MEDICATION_SECTION_IDS,
  [ProgressTab.ACTIVITIES]: ACTIVITY_SECTION_IDS,
  [ProgressTab.SYMPTOMS]: SYMPTOM_SECTION_IDS,
};

export interface ProgressSectionDescriptor {
  id: string;
  tab: ProgressTab;
  title: string;
  /** Present when the section is driven by saved layout (hide/reorder). */
  chart_id?: string;
}

export interface ProgressAggregateResponse {
  subject: ProgressSubjectContext;
  range: {
    range: string;
    month_key?: string;
    /** Subject-local `YYYY-MM-DD` (identical to `from_day_key`). */
    from: string;
    /** Subject-local `YYYY-MM-DD` (identical to `to_day_key`). */
    to: string;
    from_day_key: string;
    to_day_key: string;
    days: number;
    timezone: string;
  };
  view: {
    view_mode: ProgressViewMode;
    sections: ProgressSectionDescriptor[];
    hidden_sections: string[];
    section_settings: ResolvedProgressView['section_settings'];
  };
  tabs: Record<
    string,
    {
      event_count: number;
      days: ProgressDayGroup[];
      charts: ProgressChart[];
    }
  >;
  months: ProgressMonthInfo[];
  /** Diagnostics — never trusted by clients for behaviour, only for hints. */
  notices: string[];
}

/**
 * ProgressAggregationService — the single read model behind the dashboard.
 *
 * Contract:
 *  - one request per screen load (tab-scoped so switching tabs never refetches
 *    the others, and so we never over-fetch three unused domains);
 *  - authorization is applied *before* any query, via `ProgressAccessService`;
 *  - per-card time ranges are honoured without duplicate fetches by caching
 *    domain fetches per window inside a single request;
 *  - the saved layout (hidden sections + order) is applied here so the app and
 *    the PDF export render the same thing.
 */
@Injectable()
export class ProgressAggregationService {
  private readonly logger = new Logger(ProgressAggregationService.name);

  constructor(
    private readonly access: ProgressAccessService,
    private readonly viewConfig: ProgressViewConfigService,
    private readonly medications: ProgressMedicationAggregationService,
    private readonly measurements: ProgressMeasurementAggregationService,
    private readonly activities: ProgressActivityAggregationService,
    private readonly symptoms: ProgressSymptomAggregationService,
    private readonly dataSource: DataSource,
    private readonly share: ProgressShareCodeService,
    /**
     * The month UNION joins `medication.patient_medications`, which is
     * RLS-protected; the actor is required or the medication months silently
     * disappear from the export picker.
     */
    @Optional()
    private readonly rls?: RlsContextService,
  ) {}

  async aggregate(
    actor: AuthenticatedUser,
    input: {
      patient_id?: string;
      tab?: ProgressTab;
      range?: string;
      month?: string;
      from?: string;
      to?: string;
      limit?: number;
      /** 6-digit "view online" code, when the read is granted by share code. */
      share_code?: string;
    },
    options: {
      scopeTabs?: ProgressTab[];
      /**
       * A validated share grant. When present, authorization comes from the
       * grant (already checked by `ProgressShareCodeService`, including expiry,
       * uses and scope) instead of the caller's own caregiver links — which is
       * exactly what "another user opens my dashboard with a code" needs.
       */
      grant?: ProgressShareGrant;
      /** Request IP, forwarded to the share code's per-code lockout budget. */
      ip?: string;
    } = {},
  ): Promise<ProgressAggregateResponse> {
    // The grant (and therefore the whole authorization decision) is resolved by
    // `ProgressShareCodeService` — expiry, lockout, uses and scope — so no read
    // path can skip it. `options.grant` exists for the export job, which
    // resolves once and reuses the decision for all four tabs.
    const grant =
      options.grant ??
      (input.share_code
        ? await this.share.resolveForRead(actor, input.share_code, {
            ip: options.ip ?? null,
          })
        : null);
    if (grant && !options.grant) {
      this.assertTabInGrant(input.tab, grant);
    }

    const { patient, context } = grant
      ? await this.access.contextForGrant(grant)
      : await this.access.requireTab(
          actor,
          input.patient_id,
          input.tab ?? ProgressTab.MEDICATIONS,
        );

    // A share grant narrows, never widens: its scope is the whole answer for a
    // reader who has no caregiver link of their own.
    const allowedTabs = grant ? grant.permittedTabs : context.permitted_tabs;
    const scope = options.scopeTabs
      ? options.scopeTabs.filter((tab) => allowedTabs.includes(tab))
      : allowedTabs;
    const permittedTabs = input.tab
      ? scope.filter((tab) => tab === input.tab)
      : scope;

    if (!permittedTabs.length) {
      throw new BadRequestException(
        options.scopeTabs ? 'share_scope_denied' : 'No readable tab selected',
      );
    }

    const timezone = resolveTimezone(context.timezone);
    const view = await this.viewConfig.get(
      actor.user_id,
      patient.patient_id,
      await this.knownSections(patient, permittedTabs, timezone, input),
    );
    const range = this.resolveRangeFor(input, view, timezone);

    const limit = input.limit ?? DEFAULT_LIMIT_PER_DAY;
    const notices: string[] = [];
    if (view.ignored_saved_ids.length) {
      notices.push(
        `ignored_saved_section_ids:${view.ignored_saved_ids.join(',')}`,
      );
    }

    const tabs: Record<string, ProgressAggregateResponse['tabs'][string]> = {};
    const sections: ProgressSectionDescriptor[] = [];

    for (const tab of PROGRESS_TABS) {
      if (!permittedTabs.includes(tab)) continue;

      const domain = await this.fetchTab(patient, tab, range, limit);
      const tabCharts = domain.charts;
      const visibleIds = view.visible_sections;

      const charts = tabCharts.filter(
        (chart) => !view.hidden_sections.includes(chart.section_id),
      );
      for (const chart of tabCharts) {
        sections.push({
          id: chart.section_id,
          tab,
          title: chart.title,
          chart_id: chart.id,
        });
      }

      // Reorder according to the saved layout (sections unknown to the saved
      // order were appended by the config service already).
      const ordered = visibleIds.length
        ? [
            ...visibleIds
              .map((id) => charts.find((chart) => chart.section_id === id))
              .filter((chart): chart is ProgressChart => Boolean(chart)),
            ...charts.filter((chart) => !visibleIds.includes(chart.section_id)),
          ]
        : charts;

      tabs[tab] = {
        event_count: domain.event_count,
        days: domain.days,
        charts: ordered,
      };
    }

    const months = await this.availableMonths(patient, { tabs: permittedTabs });

    return {
      subject: context,
      range: {
        range: range.range,
        ...(range.month_key ? { month_key: range.month_key } : {}),
        // The *day keys* are the contract: `range.from` is a Date (Tehran
        // midnight), and serializing it produced "2026-04-30T20:30:00.000Z" for a
        // window the user sees as 1405-02-10 → 2026-05-01. Any consumer printing
        // that ISO string shows the wrong day, so the response carries the
        // local calendar day instead — same value as `from_day_key`.
        from: range.from_day_key,
        to: range.to_day_key,
        from_day_key: range.from_day_key,
        to_day_key: range.to_day_key,
        days: range.days,
        timezone,
      },
      view: {
        view_mode: view.view_mode,
        sections: sections.filter((section) =>
          permittedTabs.includes(section.tab),
        ),
        hidden_sections: view.hidden_sections,
        section_settings: view.section_settings,
      },
      tabs,
      months: months.filter((month) => month.has_data),
      notices,
    };
  }

  /**
   * Months that actually contain data for this subject — the ONLY months the
   * PDF export flow should offer. Computed with one UNION query per tab in the
   * subject's timezone (not the server's), so a month with data can never be
   * offered empty nor hidden because of a UTC offset.
   */
  async availableMonths(
    patient: Patient,
    options: { tabs: ProgressTab[] },
  ): Promise<ProgressMonthInfo[]> {
    const timezone = resolveTimezone(patient.timezone);
    const sql = this.monthsSubquery(options.tabs, patient.patient_id);
    if (!sql) return [];

    const runQuery = (source: Pick<DataSource, 'query'>) =>
      source.query<
        Array<{
          month_key: string;
          event_count: string | number;
          by_tab: Record<string, string | number> | null;
        }>
      >(
        `WITH months AS (
           ${sql}
         )
         SELECT month_key,
                SUM(count) AS event_count,
                JSONB_OBJECT_AGG(tab, count) AS by_tab
           FROM (
             SELECT month_key, tab, COUNT(*) AS count
               FROM months
              GROUP BY month_key, tab
           ) grouped
          GROUP BY month_key
          ORDER BY month_key DESC`,
        [timezone, patient.patient_id],
      );

    try {
      const rows = this.rls
        ? await this.rls.withActor((manager) => runQuery(manager))
        : await runQuery(this.dataSource);

      const current = currentMonthKey(timezone);
      return (
        rows
          .map((row) => ({
            month_key: String(row.month_key),
            event_count: Number(row.event_count),
            by_tab: Object.fromEntries(
              Object.entries(row.by_tab ?? {}).map(([key, value]) => [
                key,
                Number(value),
              ]),
            ),
            has_data: Number(row.event_count) > 0,
          }))
          // Months in the future can legitimately hold scheduled doses; offering
          // them for export would produce an empty report, so they are removed.
          .filter((month) => month.month_key <= current)
      );
    } catch (error) {
      this.logger.warn(
        `available months SQL unavailable, using in-memory grouping: ${(error as Error).message}`,
      );
      return this.availableMonthsInMemory(patient, options.tabs);
    }
  }

  /**
   * Test/offline path (and the safety net when raw SQL is unavailable): group
   * the fetched rows in JS. Same rules, same output shape.
   */
  async availableMonthsInMemory(
    patient: Patient,
    tabs: ProgressTab[],
  ): Promise<ProgressMonthInfo[]> {
    const timezone = resolveTimezone(patient.timezone);
    const range = {
      from: new Date(0),
      to: new Date(
        `${monthEndDayKey(currentMonthKey(timezone))}T23:59:59.999Z`,
      ),
    };
    const perTab: Array<{ tab: string; timestamps: Array<Date | string> }> = [];

    if (tabs.includes(ProgressTab.MEDICATIONS)) {
      const doses = await this.medications.fetchDoses(patient, range);
      perTab.push({
        tab: ProgressTab.MEDICATIONS,
        timestamps: doses.map((dose) => dose.expected_at),
      });
    }
    if (tabs.includes(ProgressTab.MEASUREMENTS)) {
      const rows = await this.measurements.fetchRows(patient, range);
      const seen = new Set<string>();
      perTab.push({
        tab: ProgressTab.MEASUREMENTS,
        timestamps: rows
          .filter((row) =>
            seen.has(row.record_id) ? false : seen.add(row.record_id),
          )
          .map((row) => row.recorded_at),
      });
    }
    if (tabs.includes(ProgressTab.ACTIVITIES)) {
      const rows = await this.activities.fetchRows(patient, range);
      perTab.push({
        tab: ProgressTab.ACTIVITIES,
        timestamps: rows.map((row) => row.logged_at),
      });
    }
    if (tabs.includes(ProgressTab.SYMPTOMS)) {
      const rows = await this.symptoms.fetchRows(patient, range);
      const seen = new Set<string>();
      perTab.push({
        tab: ProgressTab.SYMPTOMS,
        timestamps: rows
          .filter((row) =>
            seen.has(row.log_id) ? false : seen.add(row.log_id),
          )
          .map((row) => row.logged_at),
      });
    }

    const current = currentMonthKey(timezone);
    return toMonthInfos(perTab, timezone).filter(
      (month) => month.month_key <= current,
    );
  }

  /** Layout snapshot for the app (used on cold start, before the first aggregate). */
  async viewConfigSnapshot(
    actor: AuthenticatedUser,
    patientId?: string,
  ): Promise<ResolvedProgressView> {
    const { patient } = await this.access.resolveSubject(actor, patientId);
    return this.viewConfig.get(
      actor.user_id,
      patient.patient_id,
      await this.knownSections(
        patient,
        PROGRESS_TABS,
        resolveTimezone(patient.timezone),
        {},
      ),
    );
  }

  async updateViewConfig(
    actor: AuthenticatedUser,
    dto: UpdateProgressViewConfigDto,
  ): Promise<ResolvedProgressView> {
    const { patient } = await this.access.resolveSubject(actor, dto.patient_id);
    const known = await this.knownSections(
      patient,
      PROGRESS_TABS,
      resolveTimezone(patient.timezone),
      {},
    );
    return this.viewConfig.update(
      actor.user_id,
      patient.patient_id,
      dto,
      known,
    );
  }

  async patchSection(
    actor: AuthenticatedUser,
    input: {
      patient_id?: string;
      section_id: string;
      hidden?: boolean;
      range?: string;
      from?: string;
      to?: string;
    },
  ): Promise<ResolvedProgressView> {
    const { patient } = await this.access.resolveSubject(
      actor,
      input.patient_id,
    );
    const known = await this.knownSections(
      patient,
      PROGRESS_TABS,
      resolveTimezone(patient.timezone),
      {},
    );
    return this.viewConfig.patchSection(
      actor.user_id,
      patient.patient_id,
      input.section_id,
      {
        hidden: input.hidden,
        range: input.range,
        from: input.from,
        to: input.to,
      },
      known,
    );
  }

  /** Scope check for a single-tab read, done against the grant's tab list. */
  private assertTabInGrant(
    tab: ProgressTab | undefined,
    grant: ProgressShareGrant,
  ): void {
    if (!tab) return;
    this.access.assertScope(grant.permittedTabs, tab);
  }

  /** Effective window: per-card ranges never widen beyond the screen range. */
  private resolveRangeFor(
    input: { range?: string; month?: string; from?: string; to?: string },
    view: ResolvedProgressView,
    timezone: string,
  ): ResolvedRange {
    return resolveRange({
      range: input.range ?? view.time_range,
      month: input.month,
      from: input.from ?? view.custom_from ?? undefined,
      to: input.to ?? view.custom_to ?? undefined,
      timezone,
    });
  }

  private async fetchTab(
    patient: Patient,
    tab: ProgressTab,
    range: ResolvedRange,
    limit: number,
  ): Promise<ProgressDomainResult> {
    switch (tab) {
      case ProgressTab.MEDICATIONS:
        return this.medications.aggregate(patient, range, limit);
      case ProgressTab.MEASUREMENTS:
        return this.measurements.aggregate(patient, range, limit);
      case ProgressTab.ACTIVITIES:
        return this.activities.aggregate(patient, range, limit);
      case ProgressTab.SYMPTOMS:
        return this.symptoms.aggregate(patient, range, limit);
      default:
        return { days: [], charts: [], months: [], event_count: 0 };
    }
  }

  /**
   * Section ids offered for customization = static sections of the readable
   * tabs + measurement sections that actually have data for this subject
   * (a metric never recorded should not appear as a toggle).
   */
  private async knownSections(
    patient: Patient,
    tabs: ProgressTab[],
    timezone: string,
    input: { range?: string; month?: string; from?: string; to?: string },
  ): Promise<string[]> {
    const known: string[] = [];
    for (const tab of tabs) {
      const statics = TABS_WITH_STATIC_SECTIONS[tab];
      if (statics) known.push(...statics);
    }

    if (tabs.includes(ProgressTab.MEASUREMENTS)) {
      try {
        const range = resolveRange({
          range: input.range ?? 'last_12_months',
          month: input.month,
          from: input.from,
          to: input.to,
          timezone,
        });
        const rows = await this.measurements.fetchRows(patient, {
          from: range.from,
          to: range.to,
        });
        known.push(...this.measurements.sectionsFor(rows));
      } catch (error) {
        this.logger.debug(
          `measurement sections skipped: ${(error as Error).message}`,
        );
      }
    }
    return [...new Set(known)];
  }

  private monthsSubquery(tabs: ProgressTab[], patientId: string): string {
    void patientId;
    const selects: string[] = [];
    if (tabs.includes(ProgressTab.MEDICATIONS)) {
      selects.push(`
        SELECT to_char(adherence.expected_at AT TIME ZONE $1, 'YYYY-MM') AS month_key,
               '${ProgressTab.MEDICATIONS}' AS tab
          FROM medication.medication_adherence adherence
          INNER JOIN medication.patient_medications pm
            ON pm.patient_medication_id = adherence.patient_medication_id
         WHERE pm.patient_id = $2
      `);
    }
    if (tabs.includes(ProgressTab.MEASUREMENTS)) {
      selects.push(`
        SELECT to_char(record.recorded_at AT TIME ZONE $1, 'YYYY-MM') AS month_key,
               '${ProgressTab.MEASUREMENTS}' AS tab
          FROM measurement.records record
         WHERE record.patient_id = $2
      `);
    }
    if (tabs.includes(ProgressTab.ACTIVITIES)) {
      selects.push(`
        SELECT to_char(log.logged_at AT TIME ZONE $1, 'YYYY-MM') AS month_key,
               '${ProgressTab.ACTIVITIES}' AS tab
          FROM activity.activity_logs log
         WHERE log.patient_id = $2
      `);
    }
    if (tabs.includes(ProgressTab.SYMPTOMS)) {
      selects.push(`
        SELECT to_char(log.logged_at AT TIME ZONE $1, 'YYYY-MM') AS month_key,
               '${ProgressTab.SYMPTOMS}' AS tab
          FROM symptom.symptom_logs log
         WHERE log.patient_id = $2
      `);
    }
    // $1 = subject timezone (so a month boundary is the subject's month, not
    // UTC's), $2 = patient id — one binding for all four tabs.
    return selects.join('\nUNION ALL\n');
  }
}
