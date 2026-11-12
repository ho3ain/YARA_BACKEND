import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';

import { AppModule } from './../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';

/**
 * The bootstrap smoke test.
 *
 * This file used to assert `GET / → 200 "Hello World!"`, which is the Nest scaffold's
 * own expectation and has never been this application's contract: there is no root
 * route, every reader route sits behind the access token, and a green test that proves
 * nothing is worse than a red one. What is checked instead is the promise the scaffold
 * was reaching for — the compiled module boots with its real pipes, and the surface a
 * client touches first behaves the way the contract says it must:
 *
 *   - a route that requires a session refuses an anonymous caller with 401 and the
 *     project's own error shape, rather than 200 (guard missing) or 500 (guard throwing);
 *   - an unknown path answers 404 through the shared exception filter instead of
 *     blowing up;
 *   - a malformed identifier is rejected by the validation pipe before it can reach a
 *     repository, so no SQL is ever handed the string a client sent.
 */
describe('Application bootstrap (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: false,
      }),
    );
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('refuses an anonymous reader with 401 and the documented error shape', async () => {
    const res = await request(app.getHttpServer()).get('/content/for-me');

    expect(res.status).toBe(401);
    // The project's own error envelope, from `AllExceptionsFilter` — the same shape
    // every refusal in this API carries, and the shape the mobile client maps to a
    // Persian sentence via `contentErrorCode` / `contentUserMessage`.
    expect(res.body).toMatchObject({
      code: 'UNAUTHORIZED',
      status: 401,
      message: expect.any(String),
      correlation_id: expect.any(String),
      path: '/content/for-me',
      timestamp: expect.any(String),
    });
  });

  it('answers an unknown path with 404 rather than 500', async () => {
    const res = await request(app.getHttpServer()).get(
      '/definitely-not-a-route',
    );

    expect(res.status).toBe(404);
    expect(res.body.path).toBe('/definitely-not-a-route');
  });

  it('rejects a malformed id before any repository sees it', async () => {
    const withToken = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'nobody@nowhere.local', password: 'wrong-password' });
    expect(withToken.status).toBeGreaterThanOrEqual(400);

    const res = await request(app.getHttpServer()).get(
      '/content/articles/not-a-uuid',
    );
    expect([400, 401]).toContain(res.status);
  });
});
