import { PROGRESS_TABS, ProgressTab } from '../enums/progress-tab.enum';
import { ProgressAggregateResponse } from '../services/progress-aggregation.service';
import { ProgressChart, ProgressEvent } from '../utils/progress.types';
import { formatJalaliDayKey } from '../utils/progress-labels.util';
import { dayKeyToJalali, JALALI_MONTH_NAMES } from '../utils/jalali.util';
import { PdfElement, PdfLayout, Tone } from './progress-pdf-layout';

const TAB_TITLES: Record<string, string> = {
  medications: 'داروها',
  measurements: 'اندازه‌ها',
  activities: 'فعالیت‌ها',
  symptoms: 'علائم و حال روحی',
};

/** Print order: medication adherence first, then vitals, then lifestyle. */
const TAB_ORDER: ProgressTab[] = PROGRESS_TABS;

const tone = (value: string | undefined): Tone | undefined => {
  switch (value) {
    case 'positive':
      return 'positive';
    case 'warning':
      return 'warning';
    case 'danger':
      return 'danger';
    case 'info':
      return 'info';
    default:
      return undefined;
  }
};

/**
 * Progress PDF layout builder — aggregate response → printable document.
 *
 * This module is where the report's content decisions live (a pure function of
 * the read model, so it is assertable without producing bytes), and it is the
 * reason a PDF and the screen can agree by construction:
 *
 *  - the same saved layout drives both: charts the user hid on screen are absent
 *    from the report (`view.hidden_sections` is already applied by the
 *    aggregation service, so there is nothing to re-implement here);
 *  - day labels are the Jalali labels of the *subject-local* day keys the
 *    backend computed. `new Date(day_key)` is never used, so a Tehran patient's
 *    00:15 dose cannot appear on the previous day in the PDF;
 *  - an empty month produces an explicit "nothing recorded" paragraph rather
 *    than a blank page, because a blank medical report invites misreading.
 */
export function buildProgressPdfLayout(input: {
  response: ProgressAggregateResponse;
  monthKey: string;
  periodLabel: string;
  recipientEmail: string;
  generatedAt: Date;
}): PdfLayout {
  const { response, monthKey } = input;
  const timezone = response.range.timezone;
  const jalali = dayKeyToJalali(`${monthKey}-01`);

  const elements: PdfElement[] = [];
  const tabs = TAB_ORDER.filter((tab) => response.tabs[tab]);

  const totalEvents = tabs.reduce(
    (sum, tab) => sum + response.tabs[tab].event_count,
    0,
  );

  elements.push({
    kind: 'stats',
    columns: [
      { label: 'مجموع رویدادها', value: String(totalEvents), tone: 'neutral' },
      ...tabs.map((tab) => ({
        label: TAB_TITLES[tab] ?? tab,
        value: String(response.tabs[tab].event_count),
        tone: tone('neutral') as Tone,
      })),
    ],
  });

  if (!totalEvents) {
    elements.push({
      kind: 'paragraph',
      text: `در ${monthLabel(jalali.jm, jalali.jy)} رویدادی برای این فرد ثبت نشده است.`,
    });
  }

  for (const tab of tabs) {
    const domain = response.tabs[tab];
    if (!domain) continue;

    elements.push({
      kind: 'section',
      title: TAB_TITLES[tab] ?? String(tab),
      note: `${domain.event_count} رویداد · ${response.range.from_day_key.slice(0, 7)}`,
    });

    // Charts first: they are what a clinician scans, and they honour the
    // per-card ranges the user chose.
    for (const chart of domain.charts) {
      elements.push(...chartElements(chart));
    }

    const rows = domain.days.slice(0, MAX_ROWS_PER_TAB).flatMap((day) =>
      day.events.map((event) => ({
        day: formatJalaliDayKey(day.day_key),
        item: event.title,
        detail: event.fields
          .map((field) => `${field.label}: ${field.value}`)
          .join(' · '),
        status: event.status?.label ?? '—',
        time: event.time,
      })),
    );

    if (rows.length) {
      elements.push({
        kind: 'table',
        dir: 'rtl',
        columns: [
          { key: 'day', label: 'روز', width: 84 },
          { key: 'item', label: 'مورد', width: 150 },
          { key: 'detail', label: 'جزئیات', width: 140 },
          { key: 'status', label: 'وضعیت', width: 78 },
          { key: 'time', label: 'ساعت', width: 48 },
        ],
        rows,
        empty_message: 'رکوردی در این بازه وجود ندارد',
      });
    }

    const hiddenCount = response.view.hidden_sections.length;
    if (hiddenCount) {
      elements.push({
        kind: 'paragraph',
        text: `${hiddenCount} بخش در صفحهٔ پیشرفت پنهان شده بود و در این گزارش هم نمایش داده نشد.`,
      });
    }
  }

  return {
    meta: {
      title: 'گزارش پیشرفت سلامت',
      subtitle: monthLabel(jalali.jm, jalali.jy),
      person_name: response.subject.display_name,
      period_label: input.periodLabel,
      timezone,
      generated_at: input.generatedAt.toISOString(),
      footer:
        'این گزارش خودکار است و جایگزین نظر پزشک نیست · Salamat Health · ' +
        `گیرنده: ${input.recipientEmail}`,
    },
    elements,
  };
}

/** One chart → the elements that express it (never "a line chart for everything"). */
function chartElements(chart: ProgressChart): PdfElement[] {
  const summaryValue =
    chart.summary.value === null || chart.summary.value === undefined
      ? '—'
      : `${chart.summary.value}${chart.summary.unit ? ` ${chart.summary.unit}` : ''}`;

  if (chart.empty) {
    return [
      {
        kind: 'paragraph',
        text: `${chart.title}: داده‌ای در این بازه ثبت نشده است.`,
      },
    ];
  }

  switch (chart.type) {
    case 'line':
    case 'progress':
      return [
        {
          kind: 'section',
          title: chart.title,
          note: `${chart.summary.label}: ${summaryValue}`,
        },
        {
          kind: 'trend',
          title: chart.subtitle ?? chart.title,
          unit: chart.axis?.unit ?? chart.summary.unit ?? undefined,
          reference: chart.axis?.reference ?? null,
          empty_message: 'داده‌ای برای رسم نمودار وجود ندارد',
          series: (chart.series ?? []).map((series) => ({
            label: series.label,
            points: series.points.map((point) => ({
              day_key: point.day_key,
              value: point.value,
            })),
          })),
        },
      ];
    case 'stacked_bar':
    case 'bar':
    case 'distribution':
      return [
        {
          kind: 'section',
          title: chart.title,
          note: `${chart.summary.label}: ${summaryValue}`,
        },
        {
          kind: 'bars',
          title: chart.subtitle ?? chart.title,
          unit: chart.summary.unit ?? chart.axis?.unit ?? undefined,
          items: (chart.values ?? []).map((value) => ({
            label: value.label,
            value: value.value,
          })),
        },
      ];
    default:
      return [];
  }
}

/** Day labels the app cannot get wrong: Jalali, from the backend day key. */
export function monthLabel(jm: number, jy: number): string {
  return `${JALALI_MONTH_NAMES[jm - 1]} ${jy}`;
}

/** Rows per table — the mail body must stay small enough to be deliverable. */
export const MAX_ROWS_PER_TAB = 200;

export function eventRowsFromDays(
  days: { day_key: string; events: ProgressEvent[] }[],
): Array<{ day: string; item: string }> {
  return days.flatMap((day) =>
    day.events.map((event) => ({
      day: formatJalaliDayKey(day.day_key),
      item: event.title,
    })),
  );
}
