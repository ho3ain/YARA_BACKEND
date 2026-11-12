import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { RlsContextService } from '../../security/services/rls-context.service';
import { ProviderAuthorityService } from '../../security/services/provider-authority.service';
import { getRepositoryToken } from '@nestjs/typeorm';
import { RequestMethod } from '@nestjs/common';

import { MedicalAuditLog } from '../../../entities/audit/medical-audit-log.entity';
import { ActivityLog } from '../../../entities/activity/activity-log.entity';
import { MeasurementRecord } from '../../../entities/measurement/measurement-record.entity';
import { MedicationAdherence } from '../../../entities/medication/medication-adherence.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { SymptomLog } from '../../../entities/symptom/symptomLog.entity';
import { ProgressPdfExportJob } from '../entities/progress-pdf-export-job.entity';
import { ProgressViewConfig } from '../entities/progress-view-config.entity';
import { ProgressViewShareCode } from '../entities/progress-share-code.entity';
import { ProgressController } from '../controllers/progress.controller';
import { ProgressShareViewController } from '../controllers/progress-share-view.controller';
import { MAIL_TRANSPORT } from '../mail/mail-transport.interface';
import { ProgressModule } from '../progress.module';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { HealthDataConsentGuard } from '../../consents/guards/health-data-consent.guard';
import { ConsentService } from '../../consents/services/consent.service';
import { ConnectionCodeService } from '../../connection/services/connectionCode.service';
import { AuditService } from '../../audit/services/audit.service';
import { ProgressAccessService } from '../services/progress-access.service';
import { ProgressAggregationService } from '../services/progress-aggregation.service';
import { ProgressExportService } from '../services/progress-export.service';
import { ProgressShareCodeService } from '../services/progress-share-code.service';
import { ProgressViewConfigService } from '../services/progress-view-config.service';
import { ProgressPdfRendererService } from '../pdf/progress-pdf-renderer.service';
import { ProgressTab } from '../enums/progress-tab.enum';
import { ProgressChartStrategyRegistry } from '../utils/chart-strategies';
import { ProgressMedicationAggregationService } from '../services/progress-medication-aggregation.service';
import { ProgressMeasurementAggregationService } from '../services/progress-measurement-aggregation.service';
import { ProgressActivityAggregationService } from '../services/progress-activity-aggregation.service';
import { ProgressSymptomAggregationService } from '../services/progress-symptom-aggregation.service';

/**
 * Progress wiring tests.
 *
 * Two things unit tests of isolated services cannot see:
 *  1. the HTTP surface is exactly the contract the app was written against — a
 *     route the FE calls either exists here or the test goes red, which is also
 *     the guard against "navigating to a route that does not exist";
 *  2. the provider graph of `ProgressModule` instantiates: a constructor with
 *     the wrong dependency order, a missing repository token or a forgotten
 *     module import fails here rather than on the first production request.
 */

/**
 * Nest's metadata keys, read as literals rather than imported from
 * `@nestjs/core/constants`: that module does not re-export them in v11, and
 * importing a non-existent named binding silently yields `undefined` — which is
 * exactly how a route table ends up empty and a test starts asserting nothing.
 */
const PATH_METADATA = 'path';
const METHOD_METADATA = 'method';

interface Route {
  method: string;
  path: string;
  handler: string;
}

/** Read routing metadata off the controller class (no HTTP server needed). */
function routesOf(controller: new (...args: any[]) => any): Route[] {
  const base = String(Reflect.getMetadata(PATH_METADATA, controller) ?? '');
  const prototype = controller.prototype;
  const out: Route[] = [];

  for (const key of Object.getOwnPropertyNames(prototype)) {
    if (key === 'constructor') continue;
    const method = prototype[key];
    if (typeof method !== 'function') continue;
    const verb = Reflect.getMetadata(METHOD_METADATA, method);
    if (verb === undefined) continue;
    const path = String(Reflect.getMetadata(PATH_METADATA, method) ?? '');
    const name =
      typeof verb === 'object'
        ? 'ALL'
        : RequestMethod[verb as keyof typeof RequestMethod]
            .toString()
            .toUpperCase();
    out.push({
      method: name,
      path: `/${[base, path].filter(Boolean).join('/').replace(/\/+/g, '/')}`,
      handler: key,
    });
  }
  return out;
}

const repositoryStub = () => ({
  find: jest.fn().mockResolvedValue([]),
  findOne: jest.fn().mockResolvedValue(null),
  save: jest.fn((value: unknown) => Promise.resolve(value)),
  create: jest.fn((value: unknown) => value),
  update: jest.fn().mockResolvedValue({ affected: 0 }),
  delete: jest.fn().mockResolvedValue({ affected: 0 }),
  count: jest.fn().mockResolvedValue(0),
});

const dataSourceStub = () => ({
  query: jest.fn().mockResolvedValue([]),
  getRepository: jest.fn(() => ({
    findOne: jest.fn().mockResolvedValue(null),
    find: jest.fn().mockResolvedValue([]),
  })),
});

const progressPatient = {
  patient_id: 'p1',
  user_id: 'u1',
  timezone: 'Asia/Tehran',
  first_name: 'سارا',
  last_name: 'محمدی',
  nickname: null,
};

/**
 * Global stub module: replaces everything `ProgressModule` reaches *outside*
 * itself (repositories, cross-module services, the mail transport). Global
 * because `TypeOrmModule.forFeature` registers its repositories inside its own
 * dynamic module, where `overrideProvider` cannot reach them.
 */
@Module({
  providers: [
    // The app's ConfigService is global via ConfigModule.forRoot in AppModule;
    // here it is provided directly with no env file, so every `config.get`
    // returns undefined and each service exercises its documented default.
    {
      provide: ConfigService,
      useFactory: () =>
        new ConfigService({
          PROGRESS_PDF_FONT_PATH: '',
          PROGRESS_PDF_MAX_FONT_BYTES: '16000000',
        }),
    },
    { provide: DataSource, useValue: dataSourceStub() },
    {
      provide: RlsContextService,
      useValue: {
        currentActorUserId: () => 'u1',
        enforcementStatus: async () => 'enforced',
        applyActor: async () => undefined,
        withActor: async (work: (manager: unknown) => unknown) =>
          work({ getRepository: () => repositoryStub() }),
      },
    },
    {
      provide: getRepositoryToken(ProgressViewConfig),
      useValue: repositoryStub(),
    },
    {
      provide: getRepositoryToken(ProgressPdfExportJob),
      useValue: repositoryStub(),
    },
    {
      provide: getRepositoryToken(ProgressViewShareCode),
      useValue: repositoryStub(),
    },
    {
      provide: getRepositoryToken(MedicalAuditLog),
      useValue: repositoryStub(),
    },
    // Cross-domain read sources (see ProgressModule's forFeature list).
    {
      provide: getRepositoryToken(MedicationAdherence),
      useValue: repositoryStub(),
    },
    {
      provide: getRepositoryToken(PatientMedication),
      useValue: repositoryStub(),
    },
    {
      provide: getRepositoryToken(MeasurementRecord),
      useValue: repositoryStub(),
    },
    { provide: getRepositoryToken(ActivityLog), useValue: repositoryStub() },
    { provide: getRepositoryToken(SymptomLog), useValue: repositoryStub() },
    {
      provide: PatientAccessService,
      useValue: {
        resolvePatientForActor: jest.fn().mockResolvedValue(progressPatient),
        resolvePatientIdForActor: jest.fn().mockResolvedValue('p1'),
      },
    },
    {
      provide: AuditService,
      useValue: { log: jest.fn().mockResolvedValue(undefined) },
    },
    {
      provide: ProviderAuthorityService,
      useValue: { isEligible: jest.fn().mockResolvedValue(true) },
    },
    // The real code service: its crypto is exactly what the share tests assert.
    ConnectionCodeService,
    {
      provide: MAIL_TRANSPORT,
      useValue: {
        name: 'logging',
        send: jest.fn().mockResolvedValue({
          accepted: false,
          provider_message_id: null,
          transport: 'logging',
        }),
      },
    },
  ],
  exports: [
    ConfigService,
    DataSource,
    RlsContextService,
    getRepositoryToken(ProgressViewConfig),
    getRepositoryToken(ProgressPdfExportJob),
    getRepositoryToken(ProgressViewShareCode),
    getRepositoryToken(MedicalAuditLog),
    getRepositoryToken(MedicationAdherence),
    getRepositoryToken(PatientMedication),
    getRepositoryToken(MeasurementRecord),
    getRepositoryToken(ActivityLog),
    getRepositoryToken(SymptomLog),
    PatientAccessService,
    AuditService,
    ProviderAuthorityService,
    ConnectionCodeService,
    MAIL_TRANSPORT,
  ],
})
@Global()
class ProgressTestStubsModule {}

describe('Progress HTTP surface', () => {
  it('exposes exactly the routes the app calls', () => {
    const routes = [
      ...routesOf(ProgressController),
      ...routesOf(ProgressShareViewController),
    ].sort((a, b) =>
      `${a.method} ${a.path}`.localeCompare(`${b.method} ${b.path}`),
    );

    expect(routes.map((route) => `${route.method} ${route.path}`)).toEqual([
      'GET /progress/aggregate',
      'GET /progress/months',
      'GET /progress/persons',
      'GET /progress/share-codes',
      'GET /progress/share-view/aggregate',
      'GET /progress/share-view/granted',
      'GET /progress/view-config',
      'POST /progress/export/pdf',
      'POST /progress/share-codes',
      'POST /progress/share-codes/:id/revoke',
      'POST /progress/share-codes/redeem',
      'PUT /progress/view-config',
      'PUT /progress/view-config/sections/:sectionId',
    ]);
  });

  it('protects every route with the JWT + roles guards', () => {
    const routes = [
      ...routesOf(ProgressController),
      ...routesOf(ProgressShareViewController),
    ];
    expect(routes.length).toBe(13);

    for (const controller of [
      ProgressController,
      ProgressShareViewController,
    ]) {
      const guards = Reflect.getMetadata('__guards__', controller) ?? [];
      expect(guards.map((guard: any) => guard.name)).toEqual(
        expect.arrayContaining(['JwtAccessGuard', 'RolesGuard']),
      );
    }
  });

  it('never takes the health subject from the URL', () => {
    // `patient_id` always arrives as an optional query/body field so the server
    // can ignore it and resolve the subject from the token — a `:patientId`
    // route shape invites exactly the IDOR this module must prevent.
    for (const route of [
      ...routesOf(ProgressController),
      ...routesOf(ProgressShareViewController),
    ]) {
      expect(route.path).not.toMatch(/patientId/i);
    }
  });

  it('throttles the brute-forceable endpoints (redeem, export, generate)', () => {
    // @nestjs/throttler v6 writes `THROTTLER:LIMIT<name>` per handler, so the
    // assertion reads that key directly (it is what the guard actually applies).
    const limit = (handler: (...args: any[]) => any, name = 'default') =>
      Reflect.getMetadata(`THROTTLER:LIMIT${name}`, handler);
    const ttl = (handler: (...args: any[]) => any, name = 'default') =>
      Reflect.getMetadata(`THROTTLER:TTL${name}`, handler);

    expect(limit(ProgressController.prototype.redeem)).toBe(5);
    expect(ttl(ProgressController.prototype.redeem)).toBe(60_000);
    expect(limit(ProgressController.prototype.exportPdf)).toBeLessThanOrEqual(
      6,
    );
    expect(
      limit(ProgressController.prototype.createShareCode),
    ).toBeLessThanOrEqual(10);
    // A route without its own throttle falls back to the app default (100/min),
    // which is far too generous for a 6-digit space.
    expect(limit(ProgressShareViewController.prototype.aggregate)).toBe(30);
  });

  it('keeps exactly four tabs, matching the screen design', () => {
    expect(Object.values(ProgressTab)).toEqual([
      'medications',
      'measurements',
      'activities',
      'symptoms',
    ]);
  });
});

describe('Progress service graph', () => {
  it('builds the module metadata the app expects', () => {
    const metadata = {
      imports: (Reflect.getMetadata('imports', ProgressModule) ??
        []) as unknown[],
      controllers: (Reflect.getMetadata('controllers', ProgressModule) ??
        []) as unknown[],
      providers: (Reflect.getMetadata('providers', ProgressModule) ??
        []) as unknown[],
      exports: (Reflect.getMetadata('exports', ProgressModule) ??
        []) as unknown[],
    };
    // The imports are the contract with the rest of the app: no progress service
    // may reach into another module's internals, they all come through here.
    const importNames = metadata.imports.map((item: any) =>
      typeof item === 'function'
        ? item.name
        : (item?.module?.name ?? item?.name ?? String(item)),
    );
    expect(importNames).toEqual(
      expect.arrayContaining([
        'TypeOrmModule',
        'UserProfileModule',
        'ConnectionModule',
        'AuditModule',
        'MailModule',
      ]),
    );
    expect(metadata.controllers).toHaveLength(2);
    expect(metadata.providers.length).toBeGreaterThanOrEqual(11);
    expect(metadata.exports).toEqual(
      expect.arrayContaining([
        ProgressAggregationService,
        ProgressAccessService,
      ]),
    );
  });

  it('instantiates the module services against the repository and cross-module tokens', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ProgressTestStubsModule],
      // The module's own providers, minus TypeORM's `forFeature` registrations
      // (those would build real repositories on a real DataSource). Everything
      // else — cross-module services, the mail transport, the config service —
      // comes from the global stub module, so this is the same wiring Nest does
      // at boot.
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
      controllers: [ProgressController, ProgressShareViewController],
    }).compile();

    expect(moduleRef.get(ProgressAccessService)).toBeDefined();
    expect(moduleRef.get(ProgressViewConfigService)).toBeDefined();
    expect(moduleRef.get(ProgressAggregationService)).toBeDefined();
    expect(moduleRef.get(ProgressShareCodeService)).toBeDefined();
    expect(moduleRef.get(ProgressPdfRendererService)).toBeDefined();
    expect(moduleRef.get(ProgressExportService)).toBeDefined();
    expect(moduleRef.get(ProgressController)).toBeDefined();
    expect(moduleRef.get(ProgressShareViewController)).toBeDefined();
    await moduleRef.close();
  });
});
