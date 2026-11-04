import 'reflect-metadata';

import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { ForbiddenException, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import type { Server } from 'http';
import request from 'supertest';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../../auth/enums/user-role.enum';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { MedicationModule } from '../medication.module';
import { MedicationPlanPreviewService } from '../services/medicationPlanPreview.service';
import { MedicationPlanService } from '../services/medicationPlan.service';
import { PatientMedicationService } from '../services/patientMedication.service';
import { MedicationPlanController } from './medicationPlan.controller';
import { PatientMedicationController } from './patientMedication.controller';

const PATIENT_ID = '11111111-1111-4111-8111-111111111111';
const PATIENT_MEDICATION_ID = '22222222-2222-4222-8222-222222222222';
const PLAN_ID = '33333333-3333-4333-8333-333333333333';

const ACTOR: AuthenticatedUser = {
  sub: 'user-1',
  user_id: 'user-1',
  role: UserRole.PATIENT,
};

const patientAccess = {
  resolvePatientIdForActor: jest.fn(() => Promise.resolve(PATIENT_ID)),
};

const previewService = {
  preview: jest.fn(),
  resolveTimezone: jest.fn(() => Promise.resolve('Europe/Berlin')),
};

const planService = {
  listMedicationPlans: jest.fn(() => Promise.resolve([{ plan_id: PLAN_ID }])),
};

const patientMedicationService = {
  getPatientMedicationOrFail: jest.fn((_patientId: string, id: string) =>
    Promise.resolve({
      patient_medication_id: id,
    }),
  ),
};

function productionControllerOrder() {
  const registered = Reflect.getMetadata('controllers', MedicationModule) as
    unknown[] | undefined;
  if (!registered) throw new Error('MedicationModule controllers not found');

  // Preserve the production module's relative order: the bug this file pins
  // exists only when the parameterized controller is registered first.
  return registered.filter(
    (controller) =>
      controller === MedicationPlanController ||
      controller === PatientMedicationController,
  ) as Array<
    typeof MedicationPlanController | typeof PatientMedicationController
  >;
}

describe('Medication HTTP route precedence', () => {
  let app: INestApplication;
  let moduleRef: TestingModule;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      controllers: productionControllerOrder(),
      providers: [
        { provide: PatientAccessService, useValue: patientAccess },
        { provide: MedicationPlanService, useValue: planService },
        {
          provide: MedicationPlanPreviewService,
          useValue: previewService,
        },
        {
          provide: PatientMedicationService,
          useValue: patientMedicationService,
        },
      ],
    })
      .overrideGuard(JwtAccessGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          context
            .switchToHttp()
            .getRequest<{ user: AuthenticatedUser }>().user = ACTOR;
          return true;
        },
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ transform: true, whitelist: true }),
    );
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterAll(async () => {
    await app?.close();
    await moduleRef?.close();
  });

  it('routes the literal plans segment to the plan list, not the patient-medication UUID route', async () => {
    const response = await request(app.getHttpServer() as Server).get(
      '/medication/my/plans',
    );

    expect(response.status).toBe(200);
    expect(response.body).toEqual([{ plan_id: PLAN_ID }]);
    expect(planService.listMedicationPlans).toHaveBeenCalledWith(PATIENT_ID);
    expect(
      patientMedicationService.getPatientMedicationOrFail,
    ).not.toHaveBeenCalled();
  });

  it('exposes the effective scheduling timezone only after resolving edit permission', async () => {
    const response = await request(app.getHttpServer() as Server).get(
      `/medication/my/plans/effective-timezone?patient_id=${PATIENT_ID}`,
    );
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ timezone: 'Europe/Berlin' });
    expect(patientAccess.resolvePatientIdForActor).toHaveBeenCalledWith(
      ACTOR,
      PATIENT_ID,
      CaregiverPermission.MANAGE_MEDICATION_PLAN,
    );
    expect(previewService.resolveTimezone).toHaveBeenCalledWith(PATIENT_ID);
  });

  it('does not reveal the effective zone without edit permission', async () => {
    patientAccess.resolvePatientIdForActor.mockRejectedValueOnce(
      new ForbiddenException(),
    );
    const response = await request(app.getHttpServer() as Server).get(
      `/medication/my/plans/effective-timezone?patient_id=${PATIENT_ID}`,
    );
    expect(response.status).toBe(403);
    expect(previewService.resolveTimezone).not.toHaveBeenCalled();
  });

  it('still routes a UUID segment to the patient-medication detail', async () => {
    const response = await request(app.getHttpServer() as Server).get(
      `/medication/my/${PATIENT_MEDICATION_ID}`,
    );

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      patient_medication_id: PATIENT_MEDICATION_ID,
    });
    expect(
      patientMedicationService.getPatientMedicationOrFail,
    ).toHaveBeenCalledWith(PATIENT_ID, PATIENT_MEDICATION_ID);
  });
});
