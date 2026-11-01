// Disposable PostgreSQL only. Real Nest controller, JWT strategy/guards,
// PatientAccessService and ActivityLogService; aggregation is stubbed.
require('reflect-metadata');
require('ts-node/register');
require('tsconfig-paths/register');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const { Test } = require('@nestjs/testing');
const { getRepositoryToken } = require('@nestjs/typeorm');
if (process.env.ALLOW_DISPOSABLE_DB !== '1' || process.env.DB_HOST !== '127.0.0.1' || process.env.DB_PORT !== '55432' || process.env.DB_NAME !== 'yara_test') throw Error('Disposable local test DB required');
process.env.JWT_ACCESS_SECRET = randomBytes(32).toString('hex');
const ds = require('../src/data-source').default;
const { ActivityLogController } = require('../src/modules/activities/controllers/activityLog.controller');
const { ActivityLogService } = require('../src/modules/activities/services/activityLog.service');
const { ActivitySubjectService } = require('../src/modules/activities/services/activitySubject.service');
const { PatientAccessService } = require('../src/modules/userProfile/services/patientAccess.service');
const { JwtAccessStrategy } = require('../src/modules/auth/strategies/jwt-access.strategy');
const { JwtAccessGuard } = require('../src/modules/auth/guards/jwt-access.guard');
const { RolesGuard } = require('../src/modules/auth/guards/roles.guard');
const { IdempotencyMiddleware } = require('../src/modules/security/security.middleware');
const { User } = require('../src/entities/auth/user.entity');
const { Patient } = require('../src/entities/user-profiles/patient.entity');
const { Caregiver } = require('../src/entities/user-profiles/caregiver.entity');
const { PatientCaregiver } = require('../src/entities/user-profiles/patient-caregiver.entity');
const { ActivityLog } = require('../src/entities/activity/activity-log.entity');
const { ActivityPlan } = require('../src/entities/activity/activity-plan.entity');
(async () => {
  await ds.initialize();
  const ua = randomUUID(), ub = randomUUID(), pa = randomUUID(), pb = randomUUID(), plan = randomUUID(), key = randomUUID();
  let app;
  try {
    await ds.query('INSERT INTO auth.users(user_id,phone_number) VALUES($1,$2),($3,$4)', [ua, 'a'+ua.slice(0,15), ub, 'b'+ub.slice(0,15)]);
    await ds.query("INSERT INTO user_profiles.patients(patient_id,user_id,first_name,last_name,timezone) VALUES($1,$2,'Test','A','UTC'),($3,$4,'Test','B','UTC')", [pa,ua,pb,ub]);
    await ds.query("INSERT INTO activity.activity_plans(id,patient_id,frequency_type,active) VALUES($1,$2,'daily',true)", [plan,pa]);
    const access = new PatientAccessService(ds.getRepository(PatientCaregiver), ds.getRepository(Patient), ds.getRepository(Caregiver), { requireView: async () => { throw Error('doctor not exercised'); } });
    const logs = new ActivityLogService(ds.getRepository(ActivityLog), ds.getRepository(ActivityPlan), ds, { aggregate: async () => null }, new ActivitySubjectService());
    const module = await Test.createTestingModule({ controllers:[ActivityLogController], providers:[
      JwtAccessStrategy, JwtAccessGuard, RolesGuard,
      { provide:getRepositoryToken(User), useValue:ds.getRepository(User) },
      { provide:PatientAccessService, useValue:access },
      { provide:ActivityLogService, useValue:logs },
    ] }).compile();
    app=module.createNestApplication({ logger:false });
    const middleware=new IdempotencyMiddleware(ds);
    app.use((req,res,next)=>middleware.use(req,res,next));
    await app.init();
    const token = who => jwt.sign({sub:who,role:'patient'}, process.env.JWT_ACCESS_SECRET, {expiresIn:'1h'});
    const expired=jwt.sign({sub:ua,role:'patient',exp:1},process.env.JWT_ACCESS_SECRET);
    const payload={patient_id:pa,activity_plan_id:plan,value:15,unit:'minutes'};
    const call=(t,body=payload)=>{let q=request(app.getHttpServer()).post('/activities/logs').set('Idempotency-Key',key); if(t)q=q.set('Authorization','Bearer '+t); return q.send(body);};
    assert.equal((await call(null)).status,401);
    assert.equal((await call('invalid')).status,401);
    assert.equal((await call(expired)).status,401);
    assert.equal((await call(token(ub))).status,403);
    const results=await Promise.all(Array.from({length:8},()=>call(token(ua))));
    assert(results.every(r=>r.status===201)); assert.equal(new Set(results.map(r=>r.body.id)).size,1);
    assert.equal((await ds.query('SELECT count(*)::int n FROM activity.activity_logs WHERE activity_plan_id=$1',[plan]))[0].n,1);
    assert.equal((await call(token(ua),{...payload,value:99})).status,409);
    assert.equal((await call(token(ub))).status,403);
    console.log('PASS real Nest HTTP + JWT strategy/guards + patient access + PostgreSQL: missing/bad/expired JWT, cross-user denial, 8 concurrent, retry and 409. Aggregation stubbed.');
  } finally {
    if(app) await app.close();
    await ds.query('DELETE FROM public.api_idempotency_keys WHERE user_id IN ($1,$2)',[ua,ub]);
    await ds.query('DELETE FROM activity.activity_logs WHERE activity_plan_id=$1',[plan]);
    await ds.query('DELETE FROM activity.activity_plans WHERE id=$1',[plan]);
    await ds.query('DELETE FROM user_profiles.patients WHERE patient_id IN ($1,$2)',[pa,pb]);
    await ds.query('DELETE FROM auth.users WHERE user_id IN ($1,$2)',[ua,ub]);
    await ds.destroy();
  }
})().catch(e=>{console.error(e);process.exitCode=1});
