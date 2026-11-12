import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { getRepositoryToken } from '@nestjs/typeorm';
import type { Server } from 'node:http';
import request from 'supertest';

import { User } from '../../../entities/auth/user.entity';
import { JwtAccessStrategy } from '../../auth/strategies/jwt-access.strategy';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import { ProviderAuthorityService } from '../../security/services/provider-authority.service';
import { MedicationCatalogService } from '../services/medicationCatalog.service';
import { MedicationCatalogController } from './medicationCatalog.controller';

describe('MedicationCatalogController authority gate (F-001)', () => {
  let app: INestApplication<Server>;
  let prevSecret: string | undefined;
  const secret = 'test-only-medication-catalog-authority-secret';
  const pharmacistId = '11111111-1111-4111-8111-111111111111';
  const patientId = '22222222-2222-4222-8222-222222222222';
  const medId = '33333333-3333-4333-8333-333333333333';
  let eligible = false;

  const catalogService = {
    listMedications: jest.fn(() => Promise.resolve([])),
    getMedicationById: jest.fn(() => Promise.resolve({ medication_id: medId })),
    listIndications: jest.fn(() => Promise.resolve([])),
    createMedication: jest.fn(() => Promise.resolve({ medication_id: medId })),
    updateMedication: jest.fn(() => Promise.resolve({ medication_id: medId })),
    deleteMedication: jest.fn(() => Promise.resolve({ deleted: true })),
  };
  const isEligible = jest.fn(() => Promise.resolve(eligible));
  const token = (sub: string, role: string) =>
    new JwtService({ secret }).sign({ sub, role });

  beforeAll(async () => {
    prevSecret = process.env.JWT_ACCESS_SECRET;
    process.env.JWT_ACCESS_SECRET = secret;
    const mod = await Test.createTestingModule({
      controllers: [MedicationCatalogController],
      providers: [
        JwtAccessStrategy,
        RolesGuard,
        ProfessionalAuthorityGuard,
        { provide: ProviderAuthorityService, useValue: { isEligible } },
        { provide: MedicationCatalogService, useValue: catalogService },
        {
          provide: getRepositoryToken(User),
          useValue: {
            findOne: jest.fn(({ where }: { where: { user_id: string } }) =>
              Promise.resolve({
                user_id: where.user_id,
                role: where.user_id === pharmacistId ? 'pharmacist' : 'patient',
                status: 'active',
              }),
            ),
          },
        },
      ],
    }).compile();
    app = mod.createNestApplication<INestApplication<Server>>({
      logger: false,
    });
    await app.init();
  });

  beforeEach(() => {
    eligible = false;
    jest.clearAllMocks();
  });

  afterAll(async () => {
    await app?.close();
    if (prevSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
    else process.env.JWT_ACCESS_SECRET = prevSecret;
  });

  it('denies POST/PATCH/DELETE /medication/catalog when pharmacist lacks live canonical authority', async () => {
    const jwt = token(pharmacistId, 'pharmacist');
    await request(app.getHttpServer())
      .post('/medication/catalog')
      .auth(jwt, { type: 'bearer' })
      .send({ name: 'Test' })
      .expect(403)
      .expect((r) =>
        expect((r.body as { error_code: string }).error_code).toBe(
          'CURRENT_PROFESSIONAL_AUTHORITY_REQUIRED',
        ),
      );
    await request(app.getHttpServer())
      .patch(`/medication/catalog/${medId}`)
      .auth(jwt, { type: 'bearer' })
      .send({ name: 'Test' })
      .expect(403);
    await request(app.getHttpServer())
      .delete(`/medication/catalog/${medId}`)
      .auth(jwt, { type: 'bearer' })
      .expect(403);
    expect(catalogService.createMedication).not.toHaveBeenCalled();
    expect(catalogService.updateMedication).not.toHaveBeenCalled();
    expect(catalogService.deleteMedication).not.toHaveBeenCalled();
  });

  it('allows POST/PATCH/DELETE when live canonical authority is true, and keeps GET reference reads open to patients', async () => {
    eligible = true;
    const pharmJwt = token(pharmacistId, 'pharmacist');
    await request(app.getHttpServer())
      .post('/medication/catalog')
      .auth(pharmJwt, { type: 'bearer' })
      .send({ name: 'Test' })
      .expect(201);
    await request(app.getHttpServer())
      .patch(`/medication/catalog/${medId}`)
      .auth(pharmJwt, { type: 'bearer' })
      .send({ name: 'Updated' })
      .expect(200);
    await request(app.getHttpServer())
      .delete(`/medication/catalog/${medId}`)
      .auth(pharmJwt, { type: 'bearer' })
      .expect(200);
    expect(catalogService.createMedication).toHaveBeenCalledTimes(1);
    expect(catalogService.updateMedication).toHaveBeenCalledTimes(1);
    expect(catalogService.deleteMedication).toHaveBeenCalledTimes(1);

    eligible = false;
    await request(app.getHttpServer())
      .get('/medication/catalog')
      .auth(token(patientId, 'patient'), { type: 'bearer' })
      .expect(200);
    expect(catalogService.listMedications).toHaveBeenCalledTimes(1);
  });
});
