import { All, Body, Controller, Logger, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { getRepositoryToken } from '@nestjs/typeorm';
import { json } from 'express';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import * as bcrypt from 'bcrypt';
import { configureRequestBodyParsers } from './request-body.config';
import { AllExceptionsFilter } from '../common/filters/all-exceptions.filter';
import { AuthController } from '../modules/auth/auth.controller';
import { AuthService } from '../modules/auth/auth.service';
import { PermissionsService } from '../modules/auth/services/permissions.service';
import { JwtRefreshStrategy } from '../modules/auth/strategies/jwt-refresh.strategy';
import { UserRole } from '../modules/auth/enums/user-role.enum';
import { User } from '../entities/auth/user.entity';
import { UserSession } from '../entities/auth/user-session.entity';
import { UserVerificationToken } from '../entities/auth/user-verification-token.entity';

@Controller()
class BodyProbeController {
  @All(['qa/body-probe', 'professionals/me/body-probe'])
  probe(@Body() body: { marker?: string }) {
    return { size: body.marker?.length ?? 0 };
  }
}

type Tokens = { access_token: string; refresh_token: string };
type ErrorBody = {
  code: string;
  message: string;
  details?: { validation_errors: string[] };
};

describe('production bootstrap JSON parsing + real OTP/JWT services (in-memory repositories, no live DB)', () => {
  const originalEnv = { ...process.env };
  const phone = '+989120000001';
  const user = Object.assign(new User(), {
    user_id: randomUUID(),
    phone_number: phone,
    role: UserRole.PATIENT,
    status: 'active',
    onboarding_completed: false,
  });
  let app: NestExpressApplication;
  let legacy: NestExpressApplication;
  let logs: jest.SpyInstance;
  let warns: jest.SpyInstance;
  let otpRows: UserVerificationToken[] = [];
  const sessionRows = new Map<string, UserSession>();
  const users = {
    findOne: jest.fn().mockResolvedValue(user),
    create: (input: Partial<User>) => Object.assign(new User(), input),
    save: (value: User) => Promise.resolve(value),
  };
  const otp = {
    find: () => Promise.resolve([...otpRows].reverse()),
    create: (input: Partial<UserVerificationToken>) =>
      Object.assign(
        new UserVerificationToken(),
        { token_id: randomUUID(), created_at: new Date() },
        input,
      ),
    save: (value: UserVerificationToken) => {
      otpRows.push(value);
      return Promise.resolve(value);
    },
    delete: () => {
      const affected = otpRows.length;
      otpRows = [];
      return Promise.resolve({ affected });
    },
  };
  const sessions = {
    create: (input: Partial<UserSession>) =>
      Object.assign(new UserSession(), { session_id: randomUUID() }, input),
    save: (value: UserSession) => {
      sessionRows.set(value.refresh_token_hash, value);
      return Promise.resolve(value);
    },
    findOne: (query: { where: { refresh_token_hash: string } }) =>
      Promise.resolve(sessionRows.get(query.where.refresh_token_hash) ?? null),
    delete: (query: {
      session_id?: string;
      refresh_token_hash?: string;
      user_id?: string;
    }) => {
      let affected = 0;
      for (const [key, row] of sessionRows)
        if (
          row.session_id === query.session_id ||
          key === query.refresh_token_hash ||
          row.user_id === query.user_id
        ) {
          sessionRows.delete(key);
          affected++;
        }
      return Promise.resolve({ affected });
    },
  };
  async function createApp(useLegacy: boolean) {
    const module = await Test.createTestingModule({
      imports: [JwtModule.register({}), PassportModule],
      controllers: [AuthController, BodyProbeController],
      providers: [
        AuthService,
        JwtRefreshStrategy,
        { provide: PermissionsService, useValue: {} },
        { provide: getRepositoryToken(User), useValue: users },
        { provide: getRepositoryToken(UserSession), useValue: sessions },
        { provide: getRepositoryToken(UserVerificationToken), useValue: otp },
      ],
    }).compile();
    const instance = module.createNestApplication<NestExpressApplication>({
      logger: false,
    });
    if (useLegacy) instance.use('/professionals/me', json({ limit: '512kb' }));
    else configureRequestBodyParsers(instance);
    instance.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: false,
      }),
    );
    instance.useGlobalFilters(new AllExceptionsFilter());
    await instance.init();
    return instance;
  }
  beforeAll(async () => {
    process.env.NODE_ENV = 'development';
    process.env.AUTH_OTP_CONSOLE = 'true';
    process.env.AUTH_DEV_BYPASS = 'false';
    process.env.JWT_ACCESS_SECRET = 'fixture-only-access-signing-secret';
    process.env.JWT_REFRESH_SECRET = 'fixture-only-refresh-signing-secret';
    logs = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    warns = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    legacy = await createApp(true);
    app = await createApp(false);
  });
  beforeEach(() => {
    logs.mockClear();
    warns.mockClear();
    users.findOne.mockClear();
    otpRows = [];
    sessionRows.clear();
  });
  afterAll(async () => {
    await app?.close();
    await legacy?.close();
    logs.mockRestore();
    warns.mockRestore();
    process.env = originalEnv;
  });
  const server = (instance = app) => instance.getHttpServer<Server>();
  it('reproduces the reported 304-byte OTP 400 with the OLD scoped-only parser despite a valid phone payload', async () => {
    const result = await request(server(legacy))
      .post('/auth/phone/request-otp')
      .send({ phone })
      .expect(400);
    const body = result.body as ErrorBody;
    expect(result.headers['content-length']).toBe('304');
    expect(body.code).toBe('BAD_REQUEST');
    expect(body.details?.validation_errors).toEqual(
      expect.arrayContaining([
        'phone should not be empty',
        'phone must be a string',
        'Invalid phone number format',
      ]),
    );
    expect(users.findOne).not.toHaveBeenCalled();
  });
  it('reproduces the OLD refresh 401 even for a valid session because its JSON token is missing', async () => {
    const tokens = await app.get(AuthService).login(user, '', 'test');
    await request(server(legacy))
      .post('/auth/refresh')
      .send({ refresh_token: tokens.refresh_token })
      .expect(401);
  });
  it('accepts JSON, prints the actual random OTP, hashes it, verifies once, and rotates a valid refresh token', async () => {
    const result = await request(server())
      .post('/auth/phone/request-otp')
      .send({ phone })
      .expect(200);
    const output = logs.mock.calls
      .flat()
      .filter((value): value is string => typeof value === 'string')
      .join('\n');
    const code = output.match(/\[DEV-OTP\].*?: (\d{6}) /)?.[1];
    expect(code).toMatch(/^\d{6}$/);
    expect(output).not.toContain(phone);
    expect(output).toContain('delivery=DEV_CONSOLE');
    expect(warns).not.toHaveBeenCalled();
    expect(result.text).not.toContain(code);
    expect((result.body as { message: string }).message).toContain('console');
    expect(Object.keys(result.body as object)).toEqual(['message']);
    expect(otpRows).toHaveLength(1);
    expect(otpRows[0].token).not.toBe(code);
    expect(await bcrypt.compare(code!, otpRows[0].token)).toBe(true);
    expect(users.findOne).toHaveBeenCalledWith({
      where: { phone_number: phone },
    });
    const verified = await request(server())
      .post('/auth/phone/verify-otp')
      .send({ phone, code })
      .expect(200);
    const tokens = verified.body as Tokens;
    expect(
      app
        .get(JwtService)
        .verify(tokens.access_token, { secret: process.env.JWT_ACCESS_SECRET }),
    ).toMatchObject({ sub: user.user_id, role: 'patient' });
    await request(server())
      .post('/auth/phone/verify-otp')
      .send({ phone, code })
      .expect(401);
    const refreshed = await request(server())
      .post('/auth/refresh')
      .send({ refresh_token: tokens.refresh_token })
      .expect(200);
    expect((refreshed.body as Tokens).refresh_token).not.toBe(
      tokens.refresh_token,
    );
    await request(server())
      .post('/auth/refresh')
      .send({ refresh_token: tokens.refresh_token })
      .expect(401);
  });
  it('never prints OTPs in production even when console printing is enabled', async () => {
    process.env.NODE_ENV = 'production';
    try {
      const response = await request(server())
        .post('/auth/phone/request-otp')
        .send({ phone })
        .expect(200);
      const output = logs.mock.calls
        .flat()
        .filter((v): v is string => typeof v === 'string')
        .join('\n');
      expect(output).not.toContain('[DEV-OTP]');
      expect(output).not.toMatch(/\b\d{6}\b/);
      expect((response.body as { message: string }).message).not.toContain(
        'console',
      );
    } finally {
      process.env.NODE_ENV = 'development';
    }
  });
  it.each(['post', 'put', 'patch', 'delete'] as const)(
    'parses ordinary JSON %s outside the special profile route',
    async (method) => {
      await request(server())
        [method]('/qa/body-probe')
        .send({ marker: 'parsed' })
        .expect(200, { size: 6 });
    },
  );
  it('retains normal URL-encoded parsing', async () => {
    await request(server())
      .post('/qa/body-probe')
      .type('form')
      .send({ marker: 'parsed' })
      .expect(200, { size: 6 });
  });
  it('allows CV JSON over 100kb under the scoped 512kb limit', async () => {
    await request(server())
      .patch('/professionals/me/body-probe')
      .send({ marker: 'x'.repeat(120 * 1024) })
      .expect(200, { size: 120 * 1024 });
  });
  it.each(['/qa/body-probe', '/auth/phone/request-otp'])(
    'keeps the 100kb limit outside owner routes: %s',
    async (path) => {
      const res = await request(server())
        .post(path)
        .send({ marker: 'x'.repeat(120 * 1024) })
        .expect(413);
      expect(res.body as unknown).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });
    },
  );
  it('retains the 512kb CV upper bound', async () => {
    await request(server())
      .patch('/professionals/me/body-probe')
      .send({ marker: 'x'.repeat(513 * 1024) })
      .expect(413);
  });
  it('returns a safe 400 for malformed JSON, not a false 500 or raw credential echo', async () => {
    const res = await request(server())
      .post('/auth/phone/request-otp')
      .type('json')
      .send('{"phone":"secret-fragment"')
      .expect(400);
    expect(res.text).not.toContain('secret-fragment');
    expect(res.body as unknown).toMatchObject({
      code: 'BAD_REQUEST',
      message: 'Invalid JSON request body',
    });
  });
  it('returns 415 for an unsupported JSON charset, not a false 500', async () => {
    await request(server())
      .post('/qa/body-probe')
      .set('Content-Type', 'application/json; charset=iso-8859-1')
      .send('{"marker":"test"}')
      .expect(415);
  });
  it('keeps invalid phones and missing OTP payloads as genuine validation errors', async () => {
    for (const body of [{ phone: 'invalid' }, {}])
      await request(server())
        .post('/auth/phone/request-otp')
        .send(body)
        .expect(400);
    expect(users.findOne).not.toHaveBeenCalled();
  });
  it('does not permit a genuinely invalid refresh token', async () => {
    await request(server())
      .post('/auth/refresh')
      .send({ refresh_token: 'invalid-session-token' })
      .expect(401);
  });
});
