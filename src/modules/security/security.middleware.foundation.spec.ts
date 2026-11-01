import { NextFunction, Request, Response } from 'express';
import { DataSource } from 'typeorm';
import { IdempotencyMiddleware } from './security.middleware';
import { IdempotencyMiddleware as LegacyImport } from './middleware/idempotency.middleware';

describe('retired pre-authorization idempotency cache', () => {
  it('maps the historical middleware path to the same safe pass-through', () => {
    expect(LegacyImport).toBe(IdempotencyMiddleware);
  });
  it.each([
    ['no key', undefined, undefined],
    ['anonymous with key', 'key', undefined],
    ['principal with key', 'key', { user_id: 'owner' }],
    ['different principal', 'key', { user_id: 'other' }],
    ['ownerless legacy key', 'legacy', { user_id: 'owner' }],
    ['different endpoint', 'key', { user_id: 'owner' }],
  ])('%s never reads or replays a pre-guard cache', (_name, key, user) => {
    const getRepository = jest.fn();
    const middleware = new IdempotencyMiddleware({
      getRepository,
    } as unknown as DataSource);
    const req = {
      headers: key ? { 'idempotency-key': key } : {},
      user,
      originalUrl: '/resource',
    } as unknown as Request;
    const json = jest.fn();
    const res = { json } as unknown as Response;
    const next = jest.fn() as unknown as NextFunction;
    middleware.use(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(getRepository).not.toHaveBeenCalled();
    expect(json).not.toHaveBeenCalled();
    expect(res.json).toBe(json);
  });
});
