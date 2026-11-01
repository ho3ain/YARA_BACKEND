// Real service + migrated PostgreSQL; aggregation is stubbed, not E2E Nest auth.
// Refuses to run unless explicitly pointed at the disposable local test DB.
require('reflect-metadata');
require('ts-node/register');
require('tsconfig-paths/register');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
if (process.env.ALLOW_DISPOSABLE_DB !== '1' || process.env.DB_HOST !== '127.0.0.1' || process.env.DB_PORT !== '55432' || process.env.DB_NAME !== 'yara_test') throw Error('Disposable local test DB required');
const ds = require('../src/data-source').default;
const {ActivityLogService} = require('../src/modules/activities/services/activityLog.service');
const {ActivitySubjectService} = require('../src/modules/activities/services/activitySubject.service');
const {ActivityLog} = require('../src/entities/activity/activity-log.entity');
const {ActivityPlan} = require('../src/entities/activity/activity-plan.entity');
(async () => {
 await ds.initialize();
 const user=randomUUID(), patient=randomUUID(), patient2=randomUUID(), plan=randomUUID(), key=randomUUID();
 const actor={user_id:user,sub:user,role:'patient'};
 const dto={activity_plan_id:plan,patient_id:patient,value:15,unit:'minutes'};
 try {
  await ds.query('INSERT INTO auth.users(user_id, phone_number) VALUES ($1,$2)',[user,'t'+user.slice(0,15)]);
  await ds.query("INSERT INTO user_profiles.patients(patient_id, first_name, last_name, timezone) VALUES ($1,'Test','One','UTC'),($2,'Test','Two','UTC')",[patient,patient2]);
  await ds.query("INSERT INTO activity.activity_plans(id,patient_id,frequency_type,active) VALUES ($1,$2,'daily',true)",[plan,patient]);
  const service=new ActivityLogService(ds.getRepository(ActivityLog), ds.getRepository(ActivityPlan),ds,{aggregate:async()=>null},new ActivitySubjectService());
  const subject={patient_id:patient,timezone:'UTC'};
  const results=await Promise.all(Array.from({length:8},()=>service.logActivity(actor,subject,dto,key)));
  assert.equal(new Set(results.map(x=>x.id)).size,1);
  assert.equal((await ds.query('SELECT count(*)::int AS n FROM activity.activity_logs WHERE activity_plan_id=$1',[plan]))[0].n,1);
  await assert.rejects(()=>service.logActivity(actor,subject,{...dto,value:16},key),e=>e.status===409);
  await assert.rejects(()=>service.logActivity(actor,{patient_id:patient2,timezone:'UTC'},dto,key),e=>e.status===400);
  const again=await service.logActivity(actor,subject,dto,key); assert.equal(again.id,results[0].id);
  console.log('PASS: real PostgreSQL service: 8 concurrent same-key calls, one log, replay, payload conflict and mismatched patient denial; aggregation stubbed; no HTTP guard tested.');
 } finally {
  await ds.query('DELETE FROM public.api_idempotency_keys WHERE user_id=$1',[user]);
  await ds.query('DELETE FROM activity.activity_logs WHERE activity_plan_id=$1',[plan]);
  await ds.query('DELETE FROM activity.activity_plans WHERE id=$1',[plan]);
  await ds.query('DELETE FROM user_profiles.patients WHERE patient_id IN ($1,$2)',[patient,patient2]);
  await ds.query('DELETE FROM auth.users WHERE user_id=$1',[user]);
  await ds.destroy();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
