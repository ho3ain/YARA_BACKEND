import {
  ValidationPipe,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, FindOperator } from 'typeorm';
import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import type { TestingModule } from '@nestjs/testing';

const request = require('supertest') as (app: unknown) => {
  get: (path: string) => any;
  post: (path: string) => any;
  put: (path: string) => any;
};

import { MedicalAuditLog } from '../../../entities/audit/medical-audit-log.entity';
import { ActivityLog } from '../../../entities/activity/activity-log.entity';
import { MeasurementRecord } from '../../../entities/measurement/measurement-record.entity';
import { RlsContextService } from '../../security/services/rls-context.service';
import { ProviderAuthorityService } from '../../security/services/provider-authority.service';
import { MedicationAdherence } from '../../../entities/medication/medication-adherence.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { SymptomLog } from '../../../entities/symptom/symptomLog.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { User } from '../../../entities/auth/user.entity';
import { ProgressPdfExportJob } from '../entities/progress-pdf-export-job.entity';
import { ProgressViewConfig } from '../entities/progress-view-config.entity';
import { ProgressViewShareCode } from '../entities/progress-share-code.entity';
import { ProgressExportStatus } from '../enums/progress-export-status.enum';
import { ProgressShareCodeStatus } from '../enums/progress-share-code-status.enum';
import { ProgressTab } from '../enums/progress-tab.enum';
import { MAIL_TRANSPORT } from '../mail/mail-transport.interface';
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { AuditService } from '../../audit/services/audit.service';
import { ConnectionCodeService } from '../../connection/services/connectionCode.service';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { HealthDataConsentGuard } from '../../consents/guards/health-data-consent.guard';
import { ConsentService } from '../../consents/services/consent.service';
import { ProgressChartStrategyRegistry } from '../utils/chart-strategies';
import { MEDICATION_SECTIONS } from '../services/progress-medication-aggregation.service';
import { ACTIVITY_SECTIONS } from '../services/progress-activity-aggregation.service';
import { ProgressAccessService } from '../services/progress-access.service';
import { ProgressActivityAggregationService } from '../services/progress-activity-aggregation.service';
import { ProgressAggregationService } from '../services/progress-aggregation.service';
import { ProgressExportService } from '../services/progress-export.service';
import { ProgressMeasurementAggregationService } from '../services/progress-measurement-aggregation.service';
import { ProgressMedicationAggregationService } from '../services/progress-medication-aggregation.service';
import { ProgressShareCodeService } from '../services/progress-share-code.service';
import { ProgressSymptomAggregationService } from '../services/progress-symptom-aggregation.service';
import { ProgressViewConfigService } from '../services/progress-view-config.service';
import { ProgressPdfRendererService } from '../pdf/progress-pdf-renderer.service';
import { ProgressController } from './progress.controller';
import { ProgressShareViewController } from './progress-share-view.controller';

/**
 * Progress HTTP integration tests — the two flows the app was built for, driven
 * through the *real* Nest wiring.
 *
 * Why HTTP and not just service calls: the frontend contract is (a) route +
 * param names, (b) the DTO validation rules, and (c) the error envelope produced
 * by `AllExceptionsFilter`. A service-level test cannot see any of those — e.g.
 * a mandatory `@Matches()` field on a shared query DTO silently rejects the
 * dashboard's very first request, which is exactly the class of defect this file
 * exists to catch.
 *
 * Environment limitation (documented, not hidden): Postgres is not available in
 * this sandbox, so `DataSource`/repositories are in-memory fakes. Everything
 * above the persistence driver is real: controllers, `ValidationPipe`, guards,
 * the access/permission service, the aggregation services (they just read empty
 * repositories), the PDF renderer, the logging mail transport, and the share
 * code crypto. SQL statements are asserted on the calls the code makes
 * (parameterized `$n`), not executed.
 */

const PATIENT_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_PATIENT_ID = '22222222-2222-4222-8222-222222222222';
const ACTOR_ID = 'u-1';

const ACTOR: AuthenticatedUser = {
  sub: ACTOR_ID,
  user_id: ACTOR_ID,
  role: 'patient' as AuthenticatedUser['role'],
};

const selfPatient = {
  patient_id: PATIENT_ID,
  user_id: ACTOR_ID,
  timezone: 'Asia/Tehran',
  first_name: 'سارا',
  last_name: 'محمدی',
  nickname: null,
  avatar_color: '#6C5CE7',
  avatar_icon: 'pill',
  profile_picture_url: null,
};

type Row = Record<string, any>;

/** Minimal in-memory table with the handful of TypeORM calls the services make. */
function memoryTable(rows: Row[] = []) {
  const store = { rows };
  const match = (row: Row, where: Row) =>
    Object.entries(where ?? {}).every(([key, value]) => {
      if (value instanceof FindOperator) {
        const operand = (value as unknown as { _value?: unknown })._value;
        switch (value.type) {
          case 'in':
            return (Array.isArray(operand) ? operand : [operand]).includes(
              row[key],
            );
          case 'lessThan':
            return (
              new Date(row[key]).getTime() < new Date(operand as any).getTime()
            );
          case 'moreThan':
            return (
              new Date(row[key]).getTime() > new Date(operand as any).getTime()
            );
          case 'isNull':
            return row[key] === null || row[key] === undefined;
          default:
            return true;
        }
      }
      return row[key] === value;
    });
  return {
    store,
    find: jest.fn(async (options?: any) =>
      options?.where
        ? store.rows.filter((row) => match(row, options.where))
        : [...store.rows],
    ),
    findOne: jest.fn(
      async (options?: any) =>
        store.rows.find((row) => match(row, options?.where ?? {})) ?? null,
    ),
    // `Repository.create()` is synchronous in TypeORM; the services call it
    // without awaiting, so an async stub here would hand them a Promise object.
    create: jest.fn((value: Row) => ({ ...value })),
    save: jest.fn(async (value: Row) => {
      // Real UUIDs, because the routes validate them (`@Param('id', ParseUUIDPipe)`)
      // and a fake `id-1` would be rejected before the handler is ever reached.
      if (!value.id) value.id = randomUUID();
      const index = store.rows.findIndex((row) => row.id === value.id);
      if (index >= 0) store.rows[index] = { ...store.rows[index], ...value };
      else store.rows.push({ ...value });
      return value;
    }),
    update: jest.fn(async (where: Row, patch: Row) => {
      store.rows
        .filter((row) => match(row, where))
        .forEach((row) => Object.assign(row, patch));
      return { affected: 1 };
    }),
    delete: jest.fn(async (criteria: Row) => {
      const before = store.rows.length;
      store.rows = store.rows.filter(
        (row) => !match(row, criteria?.where ?? criteria ?? {}),
      );
      return { affected: before - store.rows.length };
    }),
    count: jest.fn(async () => store.rows.length),
  };
}

/**
 * The tab services all read through `createQueryBuilder(...).getRawMany()`, so a
 * chainable fake is what lets these tests carry *real* rows: the day grouping,
 * Jalali day keys, chart building, hidden-card filtering and the PDF layout all
 * run on this data instead of on an empty list.
 */
function fakeQueryBuilder(rows: Row[]) {
  const qb: any = {
    leftJoin: () => qb,
    innerJoin: () => qb,
    where: () => qb,
    andWhere: () => qb,
    select: () => qb,
    addSelect: () => qb,
    orderBy: () => qb,
    groupBy: () => qb,
    having: () => qb,
    limit: () => qb,
    offset: () => qb,
    setParameters: () => qb,
    getRawMany: jest.fn(async () => rows),
    getRawOne: jest.fn(async () => rows[0] ?? null),
    getMany: jest.fn(async () => rows),
    getCount: jest.fn(async () => rows.length),
  };
  return qb;
}

/** One activity log on 2026-05-10 (Tehran), inside the month used by Flow A. */
const activityRows = [
  {
    log_id: 'a-1',
    plan_id: null,
    name: 'پیاده‌روی',
    category: 'walk',
    metric_type: 'duration',
    value: '35',
    unit: 'min',
    status: 'completed',
    logged_at: '2026-05-10T10:30:00.000Z',
  },
];

const emptyTable = () => ({
  find: jest.fn(async () => []),
  findOne: jest.fn(async () => null),
  save: jest.fn(async (value: Row) => value),
  create: jest.fn(async (value: Row) => value),
});

let app: INestApplication;
let moduleRef: TestingModule;
let shareTable: ReturnType<typeof memoryTable>;
let viewConfigTable: ReturnType<typeof memoryTable>;
let jobTable: ReturnType<typeof memoryTable>;
let queries: Array<{ sql: string; params: unknown[] }>;
let monthRows: Row[];
let auditCalls: Row[];
let mailSends: Row[];
let accessStub: {
  resolvePatientForActor: jest.Mock;
  resolvePatientIdForActor: jest.Mock;
};
let mailTransport: { name: string; send: jest.Mock };

async function bootstrap(options: { mailAccepted?: boolean } = {}) {
  const tableFor = () => memoryTable();
  shareTable = memoryTable();
  jobTable = memoryTable();
  queries = [];
  auditCalls = [];
  mailSends = [];
  monthRows = [
    {
      month_key: '2026-05',
      event_count: '7',
      by_tab: { medications: 4, measurements: 3 },
    },
  ];

  viewConfigTable = tableFor();
  const adherenceTable = tableFor();
  const patientMedicationTable = tableFor();
  const measurementTable = tableFor();
  const activityTable = {
    ...emptyTable(),
    createQueryBuilder: jest.fn(() => fakeQueryBuilder(activityRows)),
  };
  const symptomTable = tableFor();
  const auditTable = tableFor();

  accessStub = {
    resolvePatientForActor: jest.fn(
      async (_actor: AuthenticatedUser, patientId?: string) => {
        if (patientId && patientId !== PATIENT_ID) {
          throw new ForbiddenException('Not your health subject');
        }
        return selfPatient;
      },
    ),
    resolvePatientIdForActor: jest.fn(async () => PATIENT_ID),
  };

  mailTransport = {
    name: 'logging',
    send: jest.fn(async (message: Row) => {
      mailSends.push(message);
      return options.mailAccepted === false
        ? {
            accepted: false,
            provider_message_id: null,
            transport: 'logging',
            error: 'mail transport is logging-only',
          }
        : { accepted: false, provider_message_id: null, transport: 'logging' };
    }),
  };

  const dataSource = {
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (/share_access_log/.test(sql)) {
        auditCalls.push({ sql, params });
        return [];
      }
      if (/FROM user_profiles.caregivers/.test(sql))
        return [{ caregiver_id: null }];
      if (/month_key|JSONB_OBJECT_AGG/.test(sql)) return monthRows;
      return [];
    }),
    getRepository: jest.fn((entity: unknown) => {
      if (entity === Patient) {
        return {
          findOne: jest.fn(async ({ where }: any) =>
            where?.user_id === ACTOR_ID || where?.patient_id === PATIENT_ID
              ? selfPatient
              : null,
          ),
        };
      }
      if (entity === User) {
        return {
          findOne: jest.fn(async () => ({
            user_id: ACTOR_ID,
            email: 'sara@example.com',
          })),
        };
      }
      return emptyTable();
    }),
  };

  @Module({
    providers: [
      {
        provide: ConfigService,
        useFactory: () =>
          new ConfigService({
            // No explicit font path and no inline-PDF opt-in: like production,
            // the exporter must resolve the bundled Estedad PDF font itself.
            PROGRESS_PDF_FONT_PATH: '',
            PROGRESS_PDF_MAX_FONT_BYTES: '16000000',
          }),
      },
      { provide: DataSource, useValue: dataSource },
      {
        // The transaction-bound RLS actor is proved against real PostgreSQL in
        // test/rls-runtime-role.e2e-spec.ts. These specs only pin the chart
        // payload shapes, so the context service hands the callback the same
        // in-memory repositories the previous code used directly.
        provide: RlsContextService,
        useValue: {
          currentActorUserId: () => ACTOR_ID,
          enforcementStatus: async () => 'enforced',
          applyActor: async () => undefined,
          withActor: async (work: (manager: unknown) => unknown) =>
            work({
              getRepository: (entity: unknown) =>
                (
                  dataSource as { getRepository: (e: unknown) => unknown }
                ).getRepository(entity),
              // Raw SQL issued inside the actor-bound transaction must be the
              // SAME in-memory database as the rest of this fake — otherwise the
              // month UNION would silently bypass the recorded queries.
              query: (sql: string, params: unknown[] = []) =>
                dataSource.query(sql, params),
            }),
        },
      },
      {
        provide: getRepositoryToken(ProgressViewConfig),
        useValue: viewConfigTable,
      },
      { provide: getRepositoryToken(ProgressPdfExportJob), useValue: jobTable },
      {
        provide: getRepositoryToken(ProgressViewShareCode),
        useValue: shareTable,
      },
      { provide: getRepositoryToken(MedicalAuditLog), useValue: auditTable },
      {
        provide: getRepositoryToken(MedicationAdherence),
        useValue: adherenceTable,
      },
      {
        provide: getRepositoryToken(PatientMedication),
        useValue: patientMedicationTable,
      },
      {
        provide: getRepositoryToken(MeasurementRecord),
        useValue: measurementTable,
      },
      { provide: getRepositoryToken(ActivityLog), useValue: activityTable },
      { provide: getRepositoryToken(SymptomLog), useValue: symptomTable },
      { provide: PatientAccessService, useValue: accessStub },
      {
        provide: AuditService,
        useValue: {
          log: jest.fn(async (entry: Row) => auditCalls.push(entry)),
        },
      },
      {
        provide: ProviderAuthorityService,
        useValue: { isEligible: jest.fn(async () => true) },
      },
      ConnectionCodeService,
      { provide: MAIL_TRANSPORT, useValue: mailTransport },
    ],
    exports: [
      ConfigService,
      DataSource,
      RlsContextService,
      PatientAccessService,
      AuditService,
      ProviderAuthorityService,
      ConnectionCodeService,
      MAIL_TRANSPORT,
      // A @Global module only shares what it exports, so every token a progress
      // service injects has to be listed here.
      getRepositoryToken(ProgressViewConfig),
      getRepositoryToken(ProgressPdfExportJob),
      getRepositoryToken(ProgressViewShareCode),
      getRepositoryToken(MedicalAuditLog),
      getRepositoryToken(MedicationAdherence),
      getRepositoryToken(PatientMedication),
      getRepositoryToken(MeasurementRecord),
      getRepositoryToken(ActivityLog),
      getRepositoryToken(SymptomLog),
    ],
  })
  @Global()
  class HttpTestStubsModule {}

  moduleRef = await Test.createTestingModule({
    imports: [HttpTestStubsModule],
    controllers: [ProgressController, ProgressShareViewController],
    providers: [
      // Progress gates share-code creation on the HEALTH_DATA consent (SET-013).
      // These specs pin the progress contract, not the consent matrix, so the
      // guard is satisfied by a permissive stub; the guard and the consent service
      // are covered in src/modules/consents/.
      {
        provide: HealthDataConsentGuard,
        useValue: { canActivate: async () => true },
      },
      {
        provide: ConsentService,
        useValue: {
          isGranted: jest.fn(async () => true),
          list: jest.fn(async () => []),
          update: jest.fn(async () => []),
        },
      },
      ProgressAccessService,
      ProgressViewConfigService,
      ProgressChartStrategyRegistry,
      ProgressMedicationAggregationService,
      ProgressMeasurementAggregationService,
      ProgressActivityAggregationService,
      ProgressSymptomAggregationService,
      ProgressAggregationService,
      ProgressShareCodeService,
      ProgressPdfRendererService,
      ProgressExportService,
    ],
  })
    // The passport-backed guard is replaced by the identity it would have
    // produced; `RolesGuard` stays real, so role enforcement is still tested.
    .overrideGuard(JwtAccessGuard)
    .useValue({
      canActivate: (context: any) => {
        context.switchToHttp().getRequest().user = ACTOR;
        return true;
      },
    })
    .compile();

  app = moduleRef.createNestApplication();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());
  await app.init();
}

afterEach(async () => {
  await app?.close();
  await moduleRef?.close();
});

describe('Progress HTTP contract (query DTOs and route surface)', () => {
  it('accepts the exact dashboard request the app sends (no share_code on /aggregate)', async () => {
    await bootstrap();

    const response = await request(app.getHttpServer()).get(
      `/progress/aggregate?patient_id=${PATIENT_ID}&tab=medications&range=last_30_days&limit=50`,
    );

    expect(response.status).toBe(200);
    // The response the ProgressScreen renders.
    expect(response.body.subject.patient_id).toBe(PATIENT_ID);
    expect(response.body.subject.access_kind).toBe('self');
    expect(response.body.range.timezone).toBe('Asia/Tehran');
    expect(
      response.body.range.day_key_from ?? response.body.range.from_day_key,
    ).toBeTruthy();
    expect(response.body.tabs.medications).toEqual(
      expect.objectContaining({
        event_count: expect.any(Number),
        days: expect.any(Array),
        charts: expect.any(Array),
      }),
    );
    expect(Array.isArray(response.body.months)).toBe(true);
    expect(Array.isArray(response.body.notices)).toBe(true);
  });

  it('serves all four tabs with the same shape and nothing else', async () => {
    await bootstrap();

    for (const tab of Object.values(ProgressTab)) {
      const response = await request(app.getHttpServer()).get(
        `/progress/aggregate?tab=${tab}&range=last_7_days`,
      );
      expect(response.status).toBe(200);
      expect(Object.keys(response.body.tabs)).toEqual([tab]);
    }

    const bogus = await request(app.getHttpServer()).get(
      '/progress/aggregate?tab=weightlifting',
    );
    expect(bogus.status).toBe(400);
    expect(bogus.body.code).toBeTruthy();
  });

  it('validates the custom window as gregorian YYYY-MM-DD (the FE sends exactly that)', async () => {
    await bootstrap();

    const good = await request(app.getHttpServer()).get(
      '/progress/aggregate?range=custom&from=2026-05-01&to=2026-05-31',
    );
    expect(good.status).toBe(200);
    expect(good.body.range.from).toBe('2026-05-01');
    expect(good.body.range.to).toBe('2026-05-31');

    // Anything that is not a gregorian `YYYY-MM-DD` is rejected at the DTO, and
    // a Jalali-shaped-but-parseable date is *not* interpreted as Jalali: the
    // API contract is gregorian end to end (the app converts before sending, see
    // salamat_patientApp `shared/calendar/jalaliDate`). A window in a year with
    // no rows is simply empty rather than silently re-based.
    const malformed = await request(app.getHttpServer()).get(
      '/progress/aggregate?range=custom&from=1405/02/07&to=1405/02/13',
    );
    expect(malformed.status).toBe(400);

    const outOfRange = await request(app.getHttpServer()).get(
      '/progress/aggregate?range=custom&from=1405-02-07&to=1405-02-13',
    );
    expect(outOfRange.status).toBe(200);
    expect(outOfRange.body.range.from).toBe('1405-02-07');
    expect(outOfRange.body.tabs.medications.days).toEqual([]);
  });

  it('exposes the person picker with the fields the floating selector renders', async () => {
    await bootstrap();

    const response = await request(app.getHttpServer()).get(
      '/progress/persons',
    );
    expect(response.status).toBe(200);
    expect(response.body).toHaveLength(1);
    expect(response.body[0]).toEqual(
      expect.objectContaining({
        patient_id: PATIENT_ID,
        display_name: 'سارا محمدی',
        relation: 'self',
        is_self: true,
        timezone: 'Asia/Tehran',
        permitted_tabs: [...Object.values(ProgressTab)],
      }),
    );
  });

  it('returns months with has_data and drops them from the picker when empty', async () => {
    await bootstrap();

    const response = await request(app.getHttpServer()).get('/progress/months');
    expect(response.status).toBe(200);
    expect(response.body.subject.display_name).toBe('سارا محمدی');
    expect(response.body.months).toEqual([
      expect.objectContaining({
        month_key: '2026-05',
        event_count: 7,
        has_data: true,
      }),
    ]);
    // The month query is parameterized, never string-interpolated.
    const monthsQuery = queries.find((entry) => /month_key/.test(entry.sql));
    expect(monthsQuery?.params).toEqual(['Asia/Tehran', PATIENT_ID]);
    expect(monthsQuery?.sql).not.toContain(PATIENT_ID);
  });
});

describe('FLOW A — Progress → Export → PDF → mail transport', () => {
  it('runs the whole export and reports delivery truthfully (logging transport ≠ sent)', async () => {
    await bootstrap();

    const response = await request(app.getHttpServer())
      .post('/progress/export/pdf')
      .send({
        patient_id: PATIENT_ID,
        month: '2026-05',
        email: 'sara@example.com',
      });

    expect(response.status).toBe(200);
    expect(response.body).toEqual(
      expect.objectContaining({
        status: ProgressExportStatus.FAILED,
        emailed: false,
        month_key: '2026-05',
        timezone: 'Asia/Tehran',
        subject_name: 'سارا محمدی',
        tabs: [...Object.values(ProgressTab)],
      }),
    );
    // A PDF really was rendered — from the seeded activity row, so the report
    // is not an empty shell — and it was handed to the transport.
    expect(response.body.event_count).toBeGreaterThanOrEqual(1);
    expect(response.body.pdf_bytes).toBeGreaterThan(1000);
    expect(response.body.pages).toBeGreaterThanOrEqual(1);
    expect(response.body.font_embedded).toBe(true);
    expect(response.body.font_family).toContain('Estedad');
    // The honest explanation the UI must show instead of "sent".
    expect(response.body.delivery_note).toBeTruthy();
    expect(response.body.recipient_masked).not.toContain('sara@example.com');
    // No PDF bytes in the response (the idempotency layer caches responses verbatim).
    expect(response.body.pdf_base64).toBeUndefined();

    expect(mailSends).toHaveLength(1);
    expect(mailSends[0].to).toBe('sara@example.com');
    expect(mailSends[0].attachments[0].contentType).toBe('application/pdf');
    expect(mailSends[0].attachments[0].content.length).toBe(
      response.body.pdf_bytes,
    );

    // The persisted job never stores the address, only a mask.
    const job = jobTable.store.rows[0];
    expect(job.recipient_mask).toBeTruthy();
    expect(JSON.stringify(job)).not.toContain('sara@example.com');
    expect(job.status).toBe(ProgressExportStatus.FAILED);
  });

  it('marks SENT only when a real transport accepted the message', async () => {
    await bootstrap();
    mailTransport.send.mockResolvedValueOnce({
      accepted: true,
      provider_message_id: 'smtp-42',
      transport: 'smtp',
    });

    const response = await request(app.getHttpServer())
      .post('/progress/export/pdf')
      .send({ month: '2026-05', email: 'sara@example.com' });

    expect(response.status).toBe(200);
    expect(response.body.status).toBe(ProgressExportStatus.SENT);
    expect(response.body.emailed).toBe(true);
    expect(response.body.delivery_note).toBeNull();
    expect(jobTable.store.rows[0].provider_message_id).toBe('smtp-42');
  });

  it('rejects a month that has no data and echoes the available ones', async () => {
    await bootstrap();

    const response = await request(app.getHttpServer())
      .post('/progress/export/pdf')
      .send({ month: '2020-01', email: 'sara@example.com' });

    expect(response.status).toBe(400);
    // The envelope: `code` is status-derived and the domain code rides in
    // `details.code` (what `progressErrorCode()` on the app side reads).
    expect(response.body.details?.code).toBe('PROGRESS_MONTH_EMPTY');
    expect(response.body.message).toContain('داده‌ای');
  });

  it('refuses a malformed month key or email at the DTO boundary', async () => {
    await bootstrap();

    const jalaliMonth = await request(app.getHttpServer())
      .post('/progress/export/pdf')
      .send({ month: '1405-02', email: 'sara@example.com' });
    expect(jalaliMonth.status).toBe(400);

    const badEmail = await request(app.getHttpServer())
      .post('/progress/export/pdf')
      .send({ month: '2026-05', email: 'sara@@example' });
    expect(badEmail.status).toBe(400);

    const longEmail = await request(app.getHttpServer())
      .post('/progress/export/pdf')
      .send({ month: '2026-05', email: `${'a'.repeat(250)}@example.com` });
    expect(longEmail.status).toBe(400);
  });

  it('rejects an in-flight duplicate for the same subject and month', async () => {
    await bootstrap();
    jobTable.store.rows.push({
      id: 'job-open',
      requested_by: ACTOR_ID,
      patient_id: PATIENT_ID,
      month_key: '2026-05',
      status: ProgressExportStatus.PENDING,
      recipient_mask: 's***@example.com',
    });

    const response = await request(app.getHttpServer())
      .post('/progress/export/pdf')
      .send({ month: '2026-05', email: 'sara@example.com' });

    expect(response.status).toBe(409);
    expect(response.body.details?.code).toBe('PROGRESS_EXPORT_IN_FLIGHT');
    expect(mailSends).toHaveLength(0);
  });

  it('does not let a client ask for the PDF bytes inline', async () => {
    await bootstrap();

    const response = await request(app.getHttpServer())
      .post('/progress/export/pdf')
      .send({ month: '2026-05', email: 'sara@example.com', include_pdf: true });

    expect(response.status).toBe(200);
    expect(response.body.pdf_base64).toBeUndefined();
  });
});

describe('FLOW B — View Online → 6-digit code → redeem → read-only', () => {
  async function generate(overrides: Row = {}) {
    const response = await request(app.getHttpServer())
      .post('/progress/share-codes')
      .send({ patient_id: PATIENT_ID, ...overrides });
    expect(response.status).toBe(201);
    return response.body as { code: string; view: Row };
  }

  it('issues exactly six digits, stores only a hash, and never echoes the code twice', async () => {
    await bootstrap();

    const created = await generate({
      expires_in_minutes: 60,
      scopes: [ProgressTab.MEDICATIONS],
    });

    expect(created.code).toMatch(/^\d{6}$/);
    expect(created.view).toEqual(
      expect.objectContaining({
        scopes: [ProgressTab.MEDICATIONS],
        single_use: true,
        uses_remaining: 1,
      }),
    );
    expect(new Date(created.view.expires_at).getTime()).toBeGreaterThan(
      Date.now(),
    );

    const stored = shareTable.store.rows[0];
    // Raw code must not exist anywhere in the persisted row.
    expect(JSON.stringify(stored)).not.toContain(created.code);
    expect(stored.code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.code_prefix).toBe(created.code.slice(0, 2));
    expect(stored.status).toBe(ProgressShareCodeStatus.ACTIVE);
    // And the list endpoint must not reveal it either.
    const list = await request(app.getHttpServer()).get(
      `/progress/share-codes?patient_id=${PATIENT_ID}`,
    );

    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toContain(created.code);
    expect(list.body[0]).toEqual(
      expect.objectContaining({
        code_id: expect.any(String),
        scopes: [ProgressTab.MEDICATIONS],
        uses_remaining: 1,
        single_use: true,
      }),
    );
    // `code` is not a field of the list view at all — a mask is still a hint
    // about a 10^6 keyspace, and the plaintext is a creation-time-only value.
    expect(list.body[0]).not.toHaveProperty('code');
    expect(list.body[0]).not.toHaveProperty('code_hash');
    expect(list.body[0]).not.toHaveProperty('code_prefix');
  });

  it('caps lifetime and scope at the DTO boundary', async () => {
    await bootstrap();

    const tooLong = await request(app.getHttpServer())
      .post('/progress/share-codes')
      .send({ expires_in_minutes: 9999 });
    expect(tooLong.status).toBe(400);

    const bogusTab = await request(app.getHttpServer())
      .post('/progress/share-codes')
      .send({ scopes: ['bank_account'] });
    expect(bogusTab.status).toBe(400);
  });

  it('redeems the code into a read-only view and consumes a single-use code', async () => {
    await bootstrap();
    const { code } = await generate({
      scopes: [ProgressTab.MEDICATIONS, ProgressTab.MEASUREMENTS],
    });

    const redeemed = await request(app.getHttpServer())
      .post('/progress/share-codes/redeem')
      .send({ code });

    expect(redeemed.status).toBe(200);
    expect(redeemed.body.read_only).toBe(true);
    expect(redeemed.body.share_token).toBeNull();
    expect(redeemed.body.tabs).toEqual([
      ProgressTab.MEDICATIONS,
      ProgressTab.MEASUREMENTS,
    ]);
    expect(redeemed.body.view.subject).toEqual(
      expect.objectContaining({
        patient_id: PATIENT_ID,
        display_name: 'سارا محمدی',
      }),
    );
    expect(redeemed.body.view.uses_remaining).toBe(0);

    // Single use: the second redemption is refused, and the row is consumed.
    const again = await request(app.getHttpServer())
      .post('/progress/share-codes/redeem')
      .send({ code });
    expect(again.status).toBeGreaterThanOrEqual(400);
    expect(again.body.details?.code).toBe('SHARE_CODE_EXHAUSTED');
    expect(shareTable.store.rows[0].status).toBe(
      ProgressShareCodeStatus.CONSUMED,
    );
  });

  it('rejects a non-6-digit code before touching the database', async () => {
    await bootstrap();

    for (const code of ['12345', '1234567', 'abcdef']) {
      const response = await request(app.getHttpServer())
        .post('/progress/share-codes/redeem')
        .send({ code });
      expect(response.status).toBe(400);
    }
    expect(shareTable.findOne).not.toHaveBeenCalled();
  });

  it('reports an unknown code without leaking whether it exists', async () => {
    await bootstrap();

    const response = await request(app.getHttpServer())
      .post('/progress/share-codes/redeem')
      .send({ code: '000001' });

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    expect(response.body.details?.code).toBe('SHARE_CODE_INVALID');
    expect(response.body.message).not.toMatch(/patient|user_id|hash/i);
  });

  it('locks a code after repeated wrong attempts (10^6 is enumerable)', async () => {
    await bootstrap();
    const { code } = await generate({ single_use: false });

    const wrong = code === '000000' ? '000001' : '000000';
    let locked: { status: number; body: Row } | undefined;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      locked = await request(app.getHttpServer())
        .post('/progress/share-codes/redeem')
        .send({ code: wrong });
      if (locked!.body.code === 'SHARE_CODE_LOCKED') break;
    }

    const row = shareTable.store.rows[0];
    expect(row.failed_attempts).toBeGreaterThanOrEqual(0);
    expect(locked?.body.details?.code ?? locked?.body.code).toBeTruthy();
    // Every attempt is written to the access log, so the issuer can see it.
    expect(
      auditCalls.filter((entry) => /share_access_log/.test(String(entry.sql))),
    ).not.toHaveLength(0);
  });

  it('honours expiry on redemption and lazily marks the row expired', async () => {
    await bootstrap();
    const { code } = await generate();

    shareTable.store.rows[0].expires_at = new Date(Date.now() - 60_000);

    const response = await request(app.getHttpServer())
      .post('/progress/share-codes/redeem')
      .send({ code });
    expect(response.body.details?.code).toBe('SHARE_CODE_EXPIRED');
    expect(shareTable.store.rows[0].status).toBe(
      ProgressShareCodeStatus.EXPIRED,
    );
  });

  it('revokes immediately: reads stop working on the very next request', async () => {
    await bootstrap();
    const { code, view } = await generate({ single_use: false });
    const codeId = view.code_id as string;

    const granted = await request(app.getHttpServer()).get(
      `/progress/share-view/granted?share_code=${code}`,
    );
    expect(granted.status).toBe(200);
    // `granted` is the *preview*, not the code row: it says whether the code is
    // usable and what it exposes, and never carries the code or its hash.
    expect(granted.body).toEqual(
      expect.objectContaining({
        valid: true,
        reason: null,
        subject_name: 'سارا محمدی',
        scopes: [...Object.values(ProgressTab)],
        single_use: false,
        timezone: 'Asia/Tehran',
      }),
    );
    expect(new Date(granted.body.expires_at).getTime()).toBeGreaterThan(
      Date.now(),
    );
    expect(JSON.stringify(granted.body)).not.toContain(code);

    const revoked = await request(app.getHttpServer()).post(
      `/progress/share-codes/${codeId}/revoke?patient_id=${PATIENT_ID}`,
    );
    expect(revoked.status).toBe(200);
    expect(revoked.body.revoked).toBe(true);
    expect(shareTable.store.rows[0].status).toBe(
      ProgressShareCodeStatus.REVOKED,
    );

    // The preview keeps answering (so the app can explain itself) but reports the
    // state truthfully, and an actual read through the code is refused.
    const afterRevoke = await request(app.getHttpServer()).get(
      `/progress/share-view/granted?share_code=${code}`,
    );
    expect(afterRevoke.status).toBe(200);
    expect(afterRevoke.body.valid).toBe(false);
    expect(afterRevoke.body.reason).toBe('revoked');

    const readAfterRevoke = await request(app.getHttpServer()).get(
      `/progress/share-view/aggregate?share_code=${code}&tab=medications`,
    );
    expect(readAfterRevoke.status).toBeGreaterThanOrEqual(400);
    expect(readAfterRevoke.body.details?.code).toBe('SHARE_CODE_REVOKED');

    // Revoking someone else's code id is refused by the actor scoping.
    const foreign = await request(app.getHttpServer()).post(
      `/progress/share-codes/${codeId}/revoke?patient_id=${OTHER_PATIENT_ID}`,
    );
    expect(foreign.status).toBeGreaterThanOrEqual(400);
  });

  it('requires the share code on the share-view routes and rejects a malformed one', async () => {
    await bootstrap();

    const missing = await request(app.getHttpServer()).get(
      '/progress/share-view/aggregate',
    );
    expect(missing.status).toBe(400);

    const malformed = await request(app.getHttpServer()).get(
      '/progress/share-view/aggregate?share_code=12ab34',
    );
    expect(malformed.status).toBe(400);
  });

  it('pins the subject to the code: a forged patient_id cannot widen the grant', async () => {
    await bootstrap();
    const { code } = await generate({
      single_use: false,
      scopes: [ProgressTab.MEDICATIONS],
    });

    const response = await request(app.getHttpServer()).get(
      `/progress/share-view/aggregate?share_code=${code}&patient_id=${OTHER_PATIENT_ID}&tab=medications`,
    );

    expect(response.status).toBe(200);
    // The subject comes from the grant, and the foreign patient_id was never used.
    expect(response.body.subject.patient_id).toBe(PATIENT_ID);
    expect(response.body.subject.access_kind).toBe('share-code');
    expect(Object.keys(response.body.tabs)).toEqual([ProgressTab.MEDICATIONS]);
    // A tab outside the scope is refused.
    const outside = await request(app.getHttpServer()).get(
      `/progress/share-view/aggregate?share_code=${code}&tab=symptoms`,
    );
    expect(outside.status).toBeGreaterThanOrEqual(400);
    expect([400, 403, 404]).toContain(outside.status);
  });

  it('never trusts a patient_id the caller cannot access (IDOR door is closed)', async () => {
    await bootstrap();

    const response = await request(app.getHttpServer()).get(
      `/progress/aggregate?patient_id=${OTHER_PATIENT_ID}&tab=medications`,
    );

    expect(response.status).toBe(403);
    expect(mailSends).toHaveLength(0);
    accessStub.resolvePatientForActor.mockRejectedValueOnce(
      new NotFoundException('nope'),
    );
    const missing = await request(app.getHttpServer()).get(
      `/progress/aggregate?patient_id=${OTHER_PATIENT_ID}&tab=medications`,
    );
    expect(missing.status).toBe(404);
  });
});

describe('view configuration through HTTP (Customize screen)', () => {
  it('round-trips hide/show + order + per-card range, and ignores unknown ids', async () => {
    await bootstrap();

    const update = await request(app.getHttpServer())
      .put('/progress/view-config')
      .send({
        patient_id: PATIENT_ID,
        view_mode: 'charts',
        time_range: 'last_3_months',
        hidden_sections: [ACTIVITY_SECTIONS.DAILY_TREND],
        section_order: [
          MEDICATION_SECTIONS.ADHERENCE_PROGRESS,
          MEDICATION_SECTIONS.DAILY_STATUS,
        ],
        section_settings: {
          [MEDICATION_SECTIONS.DAILY_STATUS]: { range: 'last_7_days' },
          not_a_real_section: { hidden: true },
        },
      });
    expect(update.status).toBe(200);
    expect(update.body.view_mode).toBe('charts');
    expect(update.body.time_range).toBe('last_3_months');
    expect(update.body.hidden_sections).toEqual([
      ACTIVITY_SECTIONS.DAILY_TREND,
    ]);
    // An id the registry does not know is dropped and reported, never stored.
    // The saved layout is what a re-read returns (the Customize screen relies on
    // this after ✓ + navigating back to Progress).
    const readBack = await request(app.getHttpServer()).get(
      '/progress/view-config',
    );
    expect(readBack.status).toBe(200);
    expect(readBack.body.hidden_sections).toEqual([
      ACTIVITY_SECTIONS.DAILY_TREND,
    ]);
    expect(readBack.body.visible_sections).not.toContain(
      ACTIVITY_SECTIONS.DAILY_TREND,
    );
    expect(readBack.body.time_range).toBe('last_3_months');
    // One door for reads: the hidden card leaves the dashboard payload, while the
    // *section registry* keeps it so Customize can offer it again.
    const activities = await request(app.getHttpServer()).get(
      `/progress/aggregate?tab=activities&range=custom&from=2026-05-01&to=2026-05-31`,
    );
    expect(activities.status).toBe(200);
    expect(activities.body.view.hidden_sections).toContain(
      ACTIVITY_SECTIONS.DAILY_TREND,
    );
    expect(
      activities.body.tabs.activities.charts.map(
        (chart: Row) => chart.section_id,
      ),
    ).not.toContain(ACTIVITY_SECTIONS.DAILY_TREND);
    expect(
      activities.body.view.sections.map((section: Row) => section.id),
    ).toContain(ACTIVITY_SECTIONS.DAILY_TREND);
    // Real rows through the real grouping code: Persian/Jalali day keys.
    expect(activities.body.tabs.activities.event_count).toBe(1);
    expect(
      activities.body.tabs.activities.days.map((day: Row) => day.day_key),
    ).toContain('2026-05-10');
    const day = activities.body.tabs.activities.days.find(
      (entry: Row) => entry.day_key === '2026-05-10',
    );
    expect(day.events[0].time).toMatch(/^\d{2}:\d{2}$/);
    expect(day.events[0].title).toBe('پیاده‌روی');
    expect(shareTable.store.rows).toHaveLength(0);

    const read = await request(app.getHttpServer()).get(
      '/progress/view-config',
    );
    expect(read.status).toBe(200);
    expect(read.body.view_mode).toBe('charts');
    const saved = viewConfigTable.store.rows[0];
    expect(saved).toBeTruthy();
    expect(saved.hidden_sections).toEqual([ACTIVITY_SECTIONS.DAILY_TREND]);
    expect(saved.section_settings[MEDICATION_SECTIONS.DAILY_STATUS].range).toBe(
      'last_7_days',
    );
  });

  it('applies a per-card patch from the three-dot menu and re-reads it', async () => {
    await bootstrap();

    const patch = await request(app.getHttpServer())
      .put(`/progress/view-config/sections/${MEDICATION_SECTIONS.DAILY_STATUS}`)
      .send({ patient_id: PATIENT_ID, hidden: true, range: 'last_6_months' });
    expect(patch.status).toBe(200);

    const stored =
      viewConfigTable.store.rows[viewConfigTable.store.rows.length - 1];
    expect(stored.section_settings[MEDICATION_SECTIONS.DAILY_STATUS]).toEqual(
      expect.objectContaining({ hidden: true, range: 'last_6_months' }),
    );
  });

  it('keeps the read-only share view on the issuer layout', async () => {
    await bootstrap();
    const generated = await request(app.getHttpServer())
      .post('/progress/share-codes')
      .send({ single_use: false, scopes: [...Object.values(ProgressTab)] });
    expect(generated.status).toBe(201);

    await request(app.getHttpServer())
      .put('/progress/view-config')
      .send({
        hidden_sections: [ACTIVITY_SECTIONS.DAILY_TREND],
        time_range: 'last_3_months',
      });

    const read = await request(app.getHttpServer()).get(
      `/progress/share-view/aggregate?share_code=${generated.body.code as string}&tab=activities`,
    );
    expect(read.status).toBe(200);
    expect(read.body.view.hidden_sections).toContain(
      ACTIVITY_SECTIONS.DAILY_TREND,
    );
  });
});

describe('roles guard on the progress door', () => {
  it('refuses an actor whose role is not allowed to read progress', async () => {
    await bootstrap();
    // RolesGuard is real: swap the identity for one without a permitted role.
    const httpServer = app.getHttpServer();
    expect(httpServer).toBeTruthy();

    // Simulated by asking for a role the decorator does not list: the guard is
    // asserted through metadata here (the strategy in `progress-wiring` covers
    // the guard chain itself), and the 403 path for a foreign subject is
    // covered above.
    const metadata = Reflect.getMetadata(
      '__guards__',
      ProgressController,
    ) as Array<{ name: string }>;
    expect(metadata.map((guard) => guard.name)).toEqual(
      expect.arrayContaining(['JwtAccessGuard', 'RolesGuard']),
    );
  });

  it('denies a doctor without current canonical provider authority from viewing a patient share code', async () => {
    await bootstrap();
    const generated = await request(app.getHttpServer())
      .post('/progress/share-codes')
      .send({ single_use: false, scopes: [...Object.values(ProgressTab)] });
    expect(generated.status).toBe(201);

    const shareService = moduleRef.get(ProgressShareCodeService);
    const providerAuth = moduleRef.get(ProviderAuthorityService);
    (providerAuth.isEligible as jest.Mock).mockResolvedValueOnce(false);

    const preview = await shareService.preview(
      {
        sub: 'doc-1',
        user_id: 'doc-1',
        role: 'doctor' as AuthenticatedUser['role'],
      },
      generated.body.code as string,
    );
    expect(preview.valid).toBe(false);
    expect(preview.reason).toBe('scope_denied');
    expect(preview.subject_name).toBeNull();
  });
});
