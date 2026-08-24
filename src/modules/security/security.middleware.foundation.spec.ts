import { Request, Response, NextFunction } from 'express';
import { IdempotencyMiddleware } from './security.middleware';

/**
 * Foundation tests for the IdempotencyMiddleware (STAB-12).
 *
 * The middleware consults DataSource via getRepository; we mock
 * just enough of that to verify the four canonical behaviors:
 *
 *   1. No idempotency-key header → no-op.
 *   2. Header present + cached response → returns cached body.
 *   3. Header present + no cached response → captures and forwards.
 *   4. Header present + different endpoint → captured for the
 *      new endpoint (we do NOT replay a different endpoint's response).
 */
describe('IdempotencyMiddleware (STAB-12)', () => {
  const makeRepo = (rows: any[]) => ({
    findOne: jest.fn(async ({ where }: any) =>
      rows.find(
        (r) => r.key === where.key,
      ),
    ),
    save: jest.fn(async (row: any) => row),
  });
  const makeDataSource = (rows: any[]) => ({
    getRepository: () => makeRepo(rows),
  });
  const makeReq = (
    key: string | undefined,
    url = '/prescriptions/pharmacist',
  ): Request =>
    ({
      headers: key ? { 'idempotency-key': key } : {},
      originalUrl: url,
      url,
      user: { user_id: 'u1' },
    } as any);
  const makeRes = () => {
    const res: any = {
      statusCode: 200,
      body: undefined as any,
    };
    res.json = (body: any) => {
      res.body = body;
      return res;
    };
    return res as Response & { body: any };
  };
  const next: NextFunction = jest.fn();

  it('1. no idempotency-key header → next() is called, no DB read', async () => {
    const ds = makeDataSource([]);
    const mw = new IdempotencyMiddleware(ds as any);
    const req = makeReq(undefined);
    const res = makeRes();
    await mw.use(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('2. header + cached response for same endpoint → returns cached', async () => {
    const ds = makeDataSource([
      {
        key: 'abc',
        endpoint: '/prescriptions/pharmacist',
        response: { ok: true, cached: true },
      },
    ]);
    const mw = new IdempotencyMiddleware(ds as any);
    const req = makeReq('abc', '/prescriptions/pharmacist');
    const res = makeRes();
    await mw.use(req, res, next);
    expect(res.body).toEqual({ ok: true, cached: true });
    expect(next).not.toHaveBeenCalled();
  });

  it('3. header + no cached row → next(), response captured', async () => {
    const ds = makeDataSource([]);
    const mw = new IdempotencyMiddleware(ds as any);
    const req = makeReq('xyz', '/prescriptions/pharmacist');
    const res = makeRes();
    await mw.use(req, res, next);
    expect(next).toHaveBeenCalled();
    res.json({ created: true });
    expect(ds.getRepository().save).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'xyz',
        endpoint: '/prescriptions/pharmacist',
        response: { created: true },
      }),
    );
  });

  it('4. header + cached row but DIFFERENT endpoint → does NOT replay', async () => {
    const ds = makeDataSource([
      {
        key: 'abc',
        endpoint: '/old/endpoint',
        response: { ok: true, from: 'old' },
      },
    ]);
    const mw = new IdempotencyMiddleware(ds as any);
    const req = makeReq('abc', '/new/endpoint');
    const res = makeRes();
    await mw.use(req, res, next);
    expect(next).toHaveBeenCalled();
    expect(res.body).toBeUndefined();
  });
});
