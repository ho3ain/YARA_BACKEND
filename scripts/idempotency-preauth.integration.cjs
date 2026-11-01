// Disposable DB only. Exercises the actual middleware in an Express/JWT fixture,
// NOT the application's full Nest guard/ownership stack.
require('reflect-metadata');
require('ts-node/register');
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const assert = require('assert/strict');
const { DataSource } = require('typeorm');
const { ApiIdempotencyKey } = require('../src/entities/public/idempotency-key.entity');
const { IdempotencyMiddleware } = require('../src/modules/security/security.middleware');
const Redis = require('ioredis');
(async () => {
 if (process.env.ALLOW_DISPOSABLE_DB !== '1') throw Error('Requires disposable DB');
 const ds = new DataSource({ type: 'postgres', host: '127.0.0.1', port: 55432, username: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, entities: [ApiIdempotencyKey] });
 await ds.initialize();
 const key = 'preauth-test-' + Date.now();
 const a='11111111-1111-4111-8111-111111111111', b='22222222-2222-4222-8222-222222222222';
 const secret='fixture-only-not-a-production-secret';
 try {
  await ds.getRepository(ApiIdempotencyKey).save({key,user_id:a,endpoint:'/resource/'+a,response:{private:'cached-private-data'}});
  const app=express(), middleware=new IdempotencyMiddleware(ds); let mutations=0;
  app.use(express.json()); app.use((req,res,next)=>middleware.use(req,res,next));
  app.use((req,res,next)=>{try { req.fixtureUser=jwt.verify((req.headers.authorization||'').replace(/^Bearer /,''),secret).sub; next(); } catch { res.status(401).json({error:'unauthorized'}); }});
  app.post('/resource/:owner',(req,res)=>req.params.owner!==req.fixtureUser ? res.status(403).json({error:'forbidden'}) : res.json({mutations:++mutations}));
  const token=who=>jwt.sign({sub:who},secret,{expiresIn:'1h'});
  const call=(bearer,url='/resource/'+a)=>request(app).post(url).set('Idempotency-Key',key).set('Authorization','Bearer '+bearer).send({value:1});
  assert.equal((await call('bad-token')).status,401);
  assert.equal((await call(jwt.sign({sub:a,exp:1},secret))).status,401);
  assert.equal((await call(token(b))).status,403);
  assert.deepEqual((await call(token(a))).body,{mutations:1});
  assert.deepEqual((await call(token(a))).body,{mutations:2}); // deliberately proves missing replay
  const runner=ds.createQueryRunner(); await runner.connect(); await runner.startTransaction();
  await runner.query('INSERT INTO public.api_idempotency_keys(key,endpoint) VALUES ($1,$2)',[key+'-rollback','/']); await runner.rollbackTransaction(); await runner.release();
  assert.equal(await ds.getRepository(ApiIdempotencyKey).countBy({key:key+'-rollback'}),0);
  const redis=new Redis('redis://127.0.0.1:56379'); assert.equal(await redis.ping(),'PONG'); await redis.quit();
  console.log('PASS: real PostgreSQL + Redis; fixture HTTP bad/expired JWT, cross-user denial, 2 valid calls, rollback, Redis PING. WARNING: repeated valid mutation executed twice; no end-to-end Nest/authz coverage.');
 } finally {await ds.getRepository(ApiIdempotencyKey).delete({key}); await ds.destroy();}
})().catch(e=>{console.error(e); process.exitCode=1});
