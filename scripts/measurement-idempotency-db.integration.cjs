// Actual measurement service and PostgreSQL, with audit stubbed; not Nest E2E.
require('reflect-metadata'); require('ts-node/register'); require('tsconfig-paths/register');
const assert=require('node:assert/strict'), {randomUUID}=require('node:crypto');
if (process.env.ALLOW_DISPOSABLE_DB!=='1' || process.env.DB_HOST!=='127.0.0.1' || process.env.DB_PORT!=='55432' || process.env.DB_NAME!=='yara_test') throw Error('Disposable local test DB required');
const ds=require('../src/data-source').default;
const {MeasurementRecordService}=require('../src/modules/measurement/services/MeasurementRecord.service');
const {MeasurementUnitConversionService}=require('../src/modules/measurement/services/measurementUnitConversion.service');
const {MeasurementSubjectService}=require('../src/modules/measurement/services/measurementSubject.service');
const {MeasurementRecord}=require('../src/entities/measurement/measurement-record.entity');
const {MeasurementPlan}=require('../src/entities/measurement/measurement-plan.entity');
const {MeasurementDefinition}=require('../src/entities/measurement/measurement-definition.entity');
const {MeasurementUnit}=require('../src/entities/measurement/measurement-unit.entity');
const {MeasurementRecipient}=require('../src/entities/measurement/measurement-recipient.entity');
(async()=>{
 await ds.initialize(); const user=randomUUID(), patient=randomUUID(), def=randomUUID(), unit='t'+randomUUID().slice(0,8), key=randomUUID();
 try {
  await ds.query('INSERT INTO auth.users(user_id, phone_number) VALUES($1,$2)',[user,'t'+user.slice(0,15)]);
  await ds.query("INSERT INTO user_profiles.patients(patient_id,first_name,last_name,timezone) VALUES($1,'Test','One','UTC')",[patient]);
  await ds.query('INSERT INTO measurement.units(code,name,symbol) VALUES($1,$1,$1)',[unit]);
  await ds.query("INSERT INTO measurement.definitions(id,slug,display_name,category,value_type,default_unit_code,allowed_unit_codes,is_active) VALUES($1,$2,'Test','body','single',$3::text,ARRAY[$3::text],true)",[def,'test-'+def,unit]);
  const service=new MeasurementRecordService(ds,{log:async()=>null},ds.getRepository(MeasurementRecord),ds.getRepository(MeasurementPlan),ds.getRepository(MeasurementDefinition),new MeasurementUnitConversionService(ds.getRepository(MeasurementUnit)),new MeasurementSubjectService(ds.getRepository(MeasurementRecipient)));
  const subject={patient_id:patient,timezone:'UTC'}; const dto={patient_id:patient,measurement_definition_id:def,source:'manual',entered_unit_code:unit,components:[{component_key:'value',value:70}]};
  const results=await Promise.all(Array.from({length:8},()=>service.create(user,subject,dto,key)));
  assert.equal(new Set(results.map(x=>x.id)).size,1);
  assert.equal((await ds.query('SELECT count(*)::int AS n FROM measurement.records WHERE patient_id=$1',[patient]))[0].n,1);
  assert.equal((await ds.query('SELECT count(*)::int AS n FROM measurement.record_components c JOIN measurement.records r ON r.id=c.measurement_record_id WHERE r.patient_id=$1',[patient]))[0].n,1);
  await assert.rejects(()=>service.create(user,subject,{...dto,components:[{component_key:'value',value:71}]},key),e=>e.status===409);
  const replay=await service.create(user,subject,dto,key); assert.equal(replay.id,results[0].id); assert.equal(replay.components.length,1);
  console.log('PASS: PostgreSQL service: 8 concurrent same-key requests, one record/component, replay and payload conflict; audit stubbed, no Nest HTTP guard.');
 } finally {
  await ds.query('DELETE FROM public.api_idempotency_keys WHERE user_id=$1',[user]);
  await ds.query('DELETE FROM measurement.record_components WHERE measurement_record_id IN (SELECT id FROM measurement.records WHERE patient_id=$1)',[patient]);
  await ds.query('DELETE FROM measurement.records WHERE patient_id=$1',[patient]);
  await ds.query('DELETE FROM measurement.definitions WHERE id=$1',[def]);
  await ds.query('DELETE FROM measurement.units WHERE code=$1',[unit]);
  await ds.query('DELETE FROM user_profiles.patients WHERE patient_id=$1',[patient]);
  await ds.query('DELETE FROM auth.users WHERE user_id=$1',[user]); await ds.destroy();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
