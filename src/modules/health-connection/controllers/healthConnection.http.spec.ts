import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { HealthDataConsentGuard } from '../../consents/guards/health-data-consent.guard';
import { HealthProvider } from '../health-provider.enum';
import { HealthConnectionService } from '../services/healthConnection.service';
import { HealthConnectionController } from './healthConnection.controller';

describe('HealthConnectionController HTTP contracts', () => {
  let app: any;
  const health = {
    status: jest.fn(),
    upsertState: jest.fn(),
    ingest: jest.fn(),
    list: jest.fn(),
    disconnect: jest.fn(),
  };
  const observationBody = {
    observations: [
      {
        data_type: 'steps',
        recorded_at: '2026-11-01T08:00:00+03:30',
        source_timezone: 'Asia/Tehran',
        payload: { count: 100 },
        native_id: 'steps-1',
      },
    ],
  };

  beforeAll(async () => {
    health.status.mockResolvedValue({
      supported_data_types: ['steps'],
      connectors: [],
    });
    health.upsertState.mockImplementation(async (_userId, dto) => ({
      provider: dto.provider,
      status: dto.status,
      requested_types: dto.requested_types ?? [],
      granted_types: dto.granted_types ?? [],
      last_sync_at: null,
      observation_count: 0,
      last_error_code: dto.error_code ?? null,
      device_timezone: dto.device_timezone ?? null,
    }));
    health.ingest.mockResolvedValue({
      inserted: 1,
      skipped: 0,
      synced_at: '2026-11-01T08:00:00.000Z',
    });
    health.list.mockResolvedValue({ observations: [], count: 0 });
    health.disconnect.mockImplementation(async (_userId, provider) => ({
      provider,
      observations_removed: 2,
      status: 'disconnected',
    }));

    const moduleRef = await Test.createTestingModule({
      controllers: [HealthConnectionController],
      providers: [{ provide: HealthConnectionService, useValue: health }],
    })
      .overrideGuard(JwtAccessGuard)
      .useValue({
        canActivate: (context: any) => {
          const req = context.switchToHttp().getRequest();
          req.user = {
            user_id: 'user-1',
            role: req.headers['x-test-role'] ?? 'patient',
          };
          return true;
        },
      })
      .overrideGuard(HealthDataConsentGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
    await app.init();
  }, 120_000);

  afterAll(async () => app?.close());
  beforeEach(() => jest.clearAllMocks());

  it('serves the App connector state and report URLs', async () => {
    const state = await request(app.getHttpServer()).get('/health/connector');
    expect(state.status).toBe(200);
    expect(state.body).toEqual({
      supported_data_types: ['steps'],
      connectors: [],
    });
    expect(health.status).toHaveBeenCalledWith('user-1');

    const reported = await request(app.getHttpServer())
      .patch('/health/connector')
      .send({
        provider: 'health_connect',
        status: 'connected',
        granted_types: ['steps'],
        device_timezone: 'Asia/Tehran',
      });
    expect(reported.status).toBe(200);
    expect(reported.body).toMatchObject({
      provider: 'health_connect',
      status: 'connected',
      granted_types: ['steps'],
      device_timezone: 'Asia/Tehran',
    });
    expect(health.upsertState).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ provider: 'health_connect' }),
    );
  });

  it('rejects connector writes from a caregiver over HTTP', async () => {
    const response = await request(app.getHttpServer())
      .patch('/health/connector')
      .set('x-test-role', 'caregiver')
      .send({ provider: 'health_connect', status: 'connected' });
    expect(response.status).toBe(403);
    expect(health.upsertState).not.toHaveBeenCalled();
  });

  it('supports both observation aliases and defaults the legacy provider', async () => {
    const legacy = await request(app.getHttpServer())
      .post('/health/observations')
      .send(observationBody);
    expect(legacy.status).toBe(200);
    expect(health.ingest).toHaveBeenLastCalledWith(
      'user-1',
      HealthProvider.HEALTH_CONNECT,
      expect.objectContaining(observationBody),
    );

    const apple = await request(app.getHttpServer())
      .post('/health/observations?provider=apple_health')
      .send(observationBody);
    expect(apple.status).toBe(200);
    expect(health.ingest).toHaveBeenLastCalledWith(
      'user-1',
      HealthProvider.APPLE_HEALTH,
      expect.objectContaining(observationBody),
    );

    const canonical = await request(app.getHttpServer())
      .post('/health/observations/apple_health')
      .send(observationBody);
    expect(canonical.status).toBe(200);
    expect(health.ingest).toHaveBeenLastCalledWith(
      'user-1',
      HealthProvider.APPLE_HEALTH,
      expect.objectContaining(observationBody),
    );
  });

  it('rejects unknown providers instead of passing them to the service', async () => {
    const query = await request(app.getHttpServer())
      .post('/health/observations?provider=unknown')
      .send(observationBody);
    expect(query.status).toBe(400);
    const path = await request(app.getHttpServer())
      .post('/health/observations/unknown')
      .send(observationBody);
    expect(path.status).toBe(400);
    expect(health.ingest).not.toHaveBeenCalled();
  });

  it('rejects an invalid provider in PATCH /health/connector', async () => {
    const response = await request(app.getHttpServer())
      .patch('/health/connector')
      .send({ provider: 'unknown', status: 'connected' });

    expect(response.status).toBe(400);
    expect(health.upsertState).not.toHaveBeenCalled();
  });

  it('reads a filtered observation window', async () => {
    const response = await request(app.getHttpServer())
      .get('/health/observations?types=steps&types=weight&limit=5');
    expect(response.status).toBe(200);
    expect(health.list).toHaveBeenCalledWith('user-1', {
      dataTypes: ['steps', 'weight'],
      since: undefined,
      limit: 5,
    });
  });

  it('keeps both disconnect URLs and validates their provider', async () => {
    for (const path of [
      '/health/connector/health_connect',
      '/health/provider/health_connect',
    ]) {
      const response = await request(app.getHttpServer()).delete(path);
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        provider: 'health_connect',
        observations_removed: 2,
      });
    }
    expect(health.disconnect).toHaveBeenCalledTimes(2);
    const invalid = await request(app.getHttpServer()).delete(
      '/health/connector/unknown',
    );
    expect(invalid.status).toBe(400);
  });
});
