import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import type { Server } from 'node:http';

import { User } from '../../../entities/auth/user.entity';
import { RolePermission } from '../../../entities/auth/role-permission.entity';
import { Doctor } from '../../../entities/user-profiles/doctor.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { Caregiver } from '../../../entities/user-profiles/caregiver.entity';
import { JwtAccessStrategy } from '../strategies/jwt-access.strategy';
import { ProviderAuthorityService } from '../../security/services/provider-authority.service';
import { PermissionsService } from './permissions.service';
import { PermissionGuard } from '../guards/permission.guard';
import { RolesGuard } from '../guards/roles.guard';
import { DoctorPatientsController } from '../../doctor/controllers/doctorPatients.controller';
import { DoctorPatientsService } from '../../doctor/services/doctorPatients.service';
import { ConnectionRequestController } from '../../connection/controllers/connectionRequest.controller';
import { ConnectionRequestService } from '../../connection/services/connectionRequest.service';
import { ConnectionService } from '../../connection/services/connection.service';
import { ConnectionType } from '../../connection/enums/connection-type.enum';
import { PharmacistContextService } from '../../prescription/services/pharmacistContext.service';

/** Real HTTP, JWT strategy, permission resolver and guards. Repositories and
 * downstream patient/relationship writes are test doubles: NOT a DB/RLS E2E. */
describe('F-001 professional verification (HTTP/JWT, mock repositories)', () => {
  let app: INestApplication<Server>;
  let previousSecret: string | undefined;
  const secret = 'test-only-professional-verification-secret';
  const userId = '11111111-1111-4111-8111-111111111111';
  const requestId = '22222222-2222-4222-8222-222222222222';
  let verification: string | null;
  let accountStatus: string;
  const listPatients = jest.fn().mockResolvedValue({ total: 0, patients: [] });
  const acceptRequest = jest.fn().mockResolvedValue({ status: 'active' });
  const codes = [
    'doctor.profile.manage',
    'doctor.patients.view',
    'doctor.conversation.read',
    'doctor.conversation.send',
  ];
  const token = () =>
    new JwtService({ secret }).sign({ sub: userId, role: 'doctor' });

  beforeAll(async () => {
    previousSecret = process.env.JWT_ACCESS_SECRET;
    process.env.JWT_ACCESS_SECRET = secret;
    const module = await Test.createTestingModule({
      controllers: [DoctorPatientsController, ConnectionRequestController],
      providers: [
        JwtAccessStrategy,
        PermissionsService,
        {
          provide: ProviderAuthorityService,
          useValue: {
            isEligible: jest.fn(() =>
              Promise.resolve(verification === 'APPROVED'),
            ),
          },
        },
        PermissionGuard,
        RolesGuard,
        {
          provide: getRepositoryToken(User),
          useValue: {
            findOne: jest.fn(() =>
              Promise.resolve({
                user_id: userId,
                role: 'doctor',
                status: accountStatus,
              }),
            ),
          },
        },
        {
          provide: getRepositoryToken(RolePermission),
          useValue: {
            find: jest.fn(() =>
              Promise.resolve(codes.map((code) => ({ permission: { code } }))),
            ),
          },
        },
        {
          provide: getRepositoryToken(Doctor),
          useValue: {
            findOne: jest.fn(() =>
              Promise.resolve(
                verification === null
                  ? null
                  : {
                      doctor_id: userId,
                      user_id: userId,
                      verification_status: verification,
                    },
              ),
            ),
          },
        },
        { provide: getRepositoryToken(Patient), useValue: {} },
        { provide: getRepositoryToken(Caregiver), useValue: {} },
        {
          provide: DoctorPatientsService,
          useValue: { listMyPatients: listPatients },
        },
        {
          provide: ConnectionRequestService,
          useValue: {
            getById: jest.fn(() =>
              Promise.resolve({
                connection_type: ConnectionType.DOCTOR,
                requested_permissions: ['view_measurements'],
              }),
            ),
          },
        },
        { provide: ConnectionService, useValue: { acceptRequest } },
        { provide: PharmacistContextService, useValue: {} },
      ],
    }).compile();
    app = module.createNestApplication<INestApplication<Server>>({
      logger: false,
    });
    await app.init();
  });
  beforeEach(() => {
    verification = 'APPROVED';
    accountStatus = 'active';
    listPatients.mockClear();
    acceptRequest.mockClear();
  });
  afterAll(async () => {
    await app?.close();
    if (previousSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
    else process.env.JWT_ACCESS_SECRET = previousSecret;
  });

  it.each(['PENDING', 'REJECTED', 'EXPIRED', null])(
    'denies patient view for %s without reaching patient service',
    async (status) => {
      verification = status;
      await request(app.getHttpServer())
        .get('/doctor/patients')
        .auth(token(), { type: 'bearer' })
        .expect(403);
      expect(listPatients).not.toHaveBeenCalled();
    },
  );
  it('allows the existing approved doctor gate; relationship scoping remains downstream', async () => {
    await request(app.getHttpServer())
      .get('/doctor/patients')
      .auth(token(), { type: 'bearer' })
      .expect(200);
    expect(listPatients).toHaveBeenCalledTimes(1);
  });
  it('rechecks approval on the next request using the same JWT', async () => {
    const jwt = token();
    await request(app.getHttpServer())
      .get('/doctor/patients')
      .auth(jwt, { type: 'bearer' })
      .expect(200);
    verification = 'REJECTED';
    await request(app.getHttpServer())
      .get('/doctor/patients')
      .auth(jwt, { type: 'bearer' })
      .expect(403);
    expect(listPatients).toHaveBeenCalledTimes(1);
  });
  it('preserves onboarding permission but removes clinical permissions for a pending doctor', async () => {
    verification = 'PENDING';
    await expect(
      app.get(PermissionsService).loadForUser(userId),
    ).resolves.toEqual(['doctor.profile.manage']);
  });
  it.each(['PENDING', 'REJECTED', null])(
    'denies accepting a doctor relationship for %s without a write',
    async (status) => {
      verification = status;
      await request(app.getHttpServer())
        .post(`/connection-requests/${requestId}/accept`)
        .auth(token(), { type: 'bearer' })
        .send({})
        .expect(403);
      expect(acceptRequest).not.toHaveBeenCalled();
    },
  );
  it('allows approved doctor relationship acceptance', async () => {
    await request(app.getHttpServer())
      .post(`/connection-requests/${requestId}/accept`)
      .auth(token(), { type: 'bearer' })
      .send({})
      .expect(201);
    expect(acceptRequest).toHaveBeenCalledTimes(1);
  });
  it('rejects a suspended account even with approved professional state', async () => {
    accountStatus = 'suspended';
    await request(app.getHttpServer())
      .get('/doctor/patients')
      .auth(token(), { type: 'bearer' })
      .expect(401);
    expect(listPatients).not.toHaveBeenCalled();
  });
  it('rejects missing JWT', async () => {
    await request(app.getHttpServer()).get('/doctor/patients').expect(401);
  });
});
