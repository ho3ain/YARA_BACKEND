/* Real AppModule/JWT/HTTP/nonowner PostgreSQL verification. Synthetic local DB only. */
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
if (process.env.NODE_ENV !== 'test' || process.env.DB_SYNCHRONIZE !== 'false' || process.env.DB_HOST !== '127.0.0.1' || process.env.DB_PORT !== '55432' || process.env.DB_USERNAME !== 'yara_completion_runtime' || process.env.DB_NAME !== 'yara_care_test_completion') throw Error('Local synthetic runtime only');
process.env.TS_NODE_TRANSPILE_ONLY = 'true'; require('ts-node/register'); require('tsconfig-paths/register'); require('reflect-metadata');
for (const key of ['MEDICAL_DATA_KEY', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) process.env[key] = randomBytes(32).toString('hex');
const { DataSource } = require('typeorm'), { Test } = require('@nestjs/testing'), { ValidationPipe } = require('@nestjs/common'), { JwtService } = require('@nestjs/jwt'), request = require('supertest'), sharp = require('sharp');
const { dataSourceOptions } = require('../src/data-source'), { AppModule } = require('../src/app.module'), { User } = require('../src/entities/auth/user.entity');
const { Doctor } = require('../src/entities/user-profiles/doctor.entity'), { Pharmacist } = require('../src/entities/user-profiles/pharmacist.entity');
const { ProviderOperationalPolicy1799900002014: Migration } = require('../src/migrations/1799900002014-ProviderOperationalPolicy');
const { ProviderAuthorizationHistory1799900002015: AuthorizationMigration } = require('../src/migrations/1799900002015-ProviderAuthorizationHistory');
const { ProviderAuthorityBoundaries1799900002016: BoundariesMigration } = require('../src/migrations/1799900002016-ProviderAuthorityBoundaries');
let owner, app; const checks = [], suffix = randomBytes(6).toString('hex'), users = {};
const pass = label => { checks.push(label); console.log('PASS ' + label); };
(async () => {
  owner = await new DataSource({ ...dataSourceOptions, username: 'user', migrations: [], logging: false, extra: { max: 5, statement_timeout: 10000 } }).initialize();
  const q = owner.createQueryRunner(); await q.connect();
  try {
    const present = (await q.query('SELECT count(*)::int n FROM typeorm_migrations WHERE timestamp=1799900002014'))[0].n;
    if (!present) {
      await q.startTransaction(); await new Migration().up(q); await new Migration().down(q); await new Migration().up(q); await q.rollbackTransaction();
      assert.equal((await q.query("SELECT count(*)::int n FROM pg_trigger WHERE tgname='provider_claim_boundary'"))[0].n, 0);
      pass('2014 up/down/re-up/transaction rollback leaves no trigger residue');
      await q.startTransaction(); await new Migration().up(q); await q.query('INSERT INTO typeorm_migrations(timestamp,name) VALUES($1,$2)', [1799900002014, new Migration().name]); await q.commitTransaction();
    }
  } finally { if (q.isTransactionActive) await q.rollbackTransaction(); await q.release(); }
  const q3 = owner.createQueryRunner(); await q3.connect();
  try { if (!(await q3.query('SELECT count(*)::int n FROM typeorm_migrations WHERE timestamp=1799900002015'))[0].n) { await q3.startTransaction(); await new AuthorizationMigration().up(q3); await new AuthorizationMigration().down(q3); await new AuthorizationMigration().up(q3); await q3.rollbackTransaction(); pass('2015 authorization history migration up/down/re-up/rollback'); await q3.startTransaction(); await new AuthorizationMigration().up(q3); await q3.query('INSERT INTO typeorm_migrations(timestamp,name) VALUES($1,$2)', [1799900002015,new AuthorizationMigration().name]); await q3.commitTransaction(); } } finally { if(q3.isTransactionActive)await q3.rollbackTransaction();await q3.release(); }
  const q4 = owner.createQueryRunner();await q4.connect();
  try {if(!(await q4.query('SELECT count(*)::int n FROM typeorm_migrations WHERE timestamp=1799900002016'))[0].n){await q4.startTransaction();await new BoundariesMigration().up(q4);await new BoundariesMigration().down(q4);await new BoundariesMigration().up(q4);await q4.rollbackTransaction();pass('2016 claim/application/grant boundaries up/down/re-up/rollback');await q4.startTransaction();await new BoundariesMigration().up(q4);await q4.query('INSERT INTO typeorm_migrations(timestamp,name) VALUES($1,$2)',[1799900002016,new BoundariesMigration().name]);await q4.commitTransaction();}}finally{if(q4.isTransactionActive)await q4.rollbackTransaction();await q4.release();}
  assert.equal((await owner.query('SELECT count(*)::int n FROM typeorm_migrations WHERE timestamp=1799900002009'))[0].n, 0);
  for (const [name, role] of [['reviewer','super_admin'],['worker','admin'],['doctor','doctor'],['pharmacist','pharmacist']]) {
    users[name] = { id: randomUUID(), role };
    await owner.getRepository(User).insert({ user_id: users[name].id, phone_number: `P${suffix}${Object.keys(users).length}`, role, status: 'active' });
  }
  for (const [name, Entity] of [['doctor', Doctor], ['pharmacist', Pharmacist]]) await owner.getRepository(Entity).insert({ user_id: users[name].id, first_name: 'آزمایشی', last_name: 'مصنوعی', license_number: `SYNTHETIC-${suffix}-${name}` });
  for (const { nspname } of await owner.query("SELECT nspname FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname<>'information_schema'")) {
    const schema = '"'+nspname.replaceAll('"','""')+'"';
    await owner.query(`GRANT USAGE ON SCHEMA ${schema} TO yara_completion_runtime`);
    await owner.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA ${schema} TO yara_completion_runtime`);
    await owner.query(`GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA ${schema} TO yara_completion_runtime`);
  }
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile(); app = mod.createNestApplication({ logger: false }); app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true })); await app.init();
  const db = app.get(DataSource), h = app.getHttpServer(), jwt = new JwtService({ secret: process.env.JWT_ACCESS_SECRET });
  assert.equal((await db.query('SELECT current_user u'))[0].u, 'yara_completion_runtime');
  const [role] = await db.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user'); assert.equal(role.rolsuper, false); assert.equal(role.rolbypassrls, false);
  pass('actual AppModule runs as nonowner NOSUPERUSER NOBYPASSRLS');
  const auth = name => 'Bearer ' + jwt.sign({ sub: users[name].id, role: users[name].role }, { expiresIn: '15m' });
  const call = (method, path, name, body) => { let r = request(h)[method](path).set('Authorization', auth(name)); return body === undefined ? r : r.send(body); };
  const policy = '/admin/provider-reviews/policies';
  await request(h).post(policy).send({ approval_reference: 'SYNTHETIC' }).expect(401);
  await call('post', policy, 'worker', { approval_reference: 'SYNTHETIC' }).expect(403);
  await call('post', policy, 'reviewer', { approval_reference: 'SYNTHETIC product decisions test — not clinical/legal approval' }).expect(201).expect(r => assert.equal(r.body.length,4));
  await call('post', policy, 'reviewer', { approval_reference: 'SYNTHETIC duplicate request' }).expect(201);
  assert.equal((await owner.query("SELECT count(*)::int n FROM user_profiles.provider_governance_policies WHERE status='approved'"))[0].n,4);
  await assert.rejects(owner.query("UPDATE user_profiles.provider_governance_policies SET approval_reference='tamper'"), /IMMUTABLE_PROVIDER_EVIDENCE/);
  pass('four exact user-selected policies recorded with current reviewer/reference; replay creates no duplicate; immutable');
  const start = new Date(Date.now()-86400000).toISOString(), end = new Date(Date.now()+86400000*40).toISOString();
  const applications = {};
  for (const name of ['doctor', 'pharmacist']) {
    let a = (await call('post', '/provider-registration/me', name, {}).expect(201)).body;
    const docs = {};
    for (const [dim,color] of [['identity','red'],['credential','blue']]) {
      const bytes = await sharp({ create: { width: 120, height: 80, channels: 3, background: color } }).png().toBuffer();
      const r = (await request(h).post('/provider-registration/me/documents/'+dim).set('Authorization',auth(name)).set('If-Match',String(a.version)).attach('file',bytes,{filename:'synthetic.png',contentType:'image/png'}).expect(201)).body;
      a.version = r.version; docs[dim] = r.document.document_id;
    }
    const draft = { first_name:'آزمایشی', last_name:'مصنوعی', license_number:`SYNTHETIC-${suffix}-${name}`, claims:[{dimension:'identity',value:'Synthetic identity',document_ids:[docs.identity]},{dimension:'credential',value:'Synthetic credential',document_ids:[docs.credential]},{dimension:'practice_location',value:'Private synthetic self-declaration',document_ids:[]}] };
    a = (await call('patch','/provider-registration/me',name,{ expected_version:a.version,draft }).expect(200)).body;
    a = (await call('post','/provider-registration/me/submit',name,{ expected_version:a.version }).expect(201)).body;
    const decisionPath = `/admin/provider-reviews/${a.application_id}/decisions`;
    a = (await call('post',decisionPath,'worker',{expected_version:a.version,state:'UNDER_REVIEW',reason:'Synthetic begin review',evidence_source:'Synthetic submitted evidence'}).expect(201)).body;
    const detail = (await call('get',`/admin/provider-reviews/${a.application_id}`,'reviewer').expect(200)).body;
    const decisions = detail.claims.map(c => ({ claim_id:c.claim_id, expected_version:c.version, status:c.dimension==='practice_location'?'self_declared':'verified', ...(c.dimension==='practice_location'?{}:{valid_from:start,expires_at:end}) }));
    const final = {expected_version:a.version,state:'APPROVED',reason:'Synthetic attributable final decision',evidence_source:'Synthetic evidence independently inspected',claim_decisions:decisions};
    await call('post',decisionPath,'worker',final).expect(403);
    await call('post',decisionPath,'reviewer',{...final,claim_decisions:undefined}).expect(400);
    await call('post',decisionPath,'reviewer',{...final,claim_decisions:decisions.map((d,i)=>({...d,claim_id:decisions[0].claim_id}))}).expect(400);
    await call('post',decisionPath,'reviewer',{...final,claim_decisions:decisions.map(d=>({...d,status:'verified',valid_from:start,expires_at:end}))}).expect(400);
    await call('post',decisionPath,'reviewer',{...final,claim_decisions:decisions.map(d=>({...d,expires_at:undefined}))}).expect(400);
    const results = await Promise.all([call('post',decisionPath,'reviewer',final),call('post',decisionPath,'reviewer',final)]);
    assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
    const updated = (await call('get',`/admin/provider-reviews/${a.application_id}`,'reviewer').expect(200)).body;
    assert.equal(updated.application.approved_revision,1); assert.equal(updated.application.state,'APPROVED');
    assert.equal(updated.claims.find(c=>c.dimension==='practice_location').status,'self_declared');
    assert.ok(updated.claims.every(c=>c.reviewed_by===users.reviewer.id&&c.version===1));
    assert.equal((await owner.query('SELECT user_profiles.provider_is_eligible($1,NULL) allowed',[users[name].id]))[0].allowed,true);
    assert.equal((await owner.query('SELECT user_profiles.provider_is_eligible($1,$2) allowed',[users[name].id,randomUUID()]))[0].allowed,false);
    if (name === 'doctor') { await call('get','/doctor/patients','doctor').expect(200); await call('get','/professionals/me','doctor').expect(200).expect(r=>assert.equal(r.body.can_publish,false)); await call('patch','/professionals/me','doctor',{revision:0,published:true}).expect(403).expect(r=>assert.match(JSON.stringify(r.body),/PHASE1_PRIVATE_PUBLICATION_DISABLED/)); } 
    applications[name] = updated;
    pass(`${name}: actual private document→draft→submit→single authorized final review; invalid/missing/replayed decisions fail; no automatic service authorization`);
  }
  const serviceId = randomUUID();
  await owner.query("INSERT INTO service_case.service_types(service_type_id,domain,key,name_fa,version,active,approval_status,validation_status) VALUES($1,'pharmacist_services',$2,'SYNTHETIC ONLY',1,true,'product_approved','validated')",[serviceId,'policy_test_'+suffix]);
  const reqBody = {expected_version:0,service_type_id:serviceId,provider_type:'pharmacist',description:'Synthetic test requirement, not a clinical service definition',required_entry_ids:[],consultation_mode:'synthetic-only',prerequisites:[],safety_reference:'SYNTHETIC TEST SAFETY REFERENCE',source_reference:'SYNTHETIC TEST — NOT OFFICIAL',status:'active',reason:'Synthetic attributable requirement'};
  const serviceBase = '/admin/provider-services';
  await call('post',serviceBase+'/requirements','pharmacist',reqBody).expect(403);
  await call('post',serviceBase+'/requirements','worker',{...reqBody,safety_reference:undefined}).expect(409);
  let req = (await call('post',serviceBase+'/requirements','worker',reqBody).expect(201)).body;
  await call('post',serviceBase+'/requirements','worker',reqBody).expect(409);
  await call('get',serviceBase+'/requirements/'+req.requirement_id,'worker').expect(200).expect(r=>assert.equal(r.body.history.length,1));
  const pa = applications.pharmacist;
  const authorizationPath = serviceBase+'/authorizations/'+pa.application.application_id;
  const authBody = {expected_version:0,service_type_id:serviceId,requirement_version:req.version,status:'authorized',claim_ids:pa.claims.filter(c=>c.status==='verified').map(c=>c.claim_id),expires_at:new Date(Date.now()+86400000*20).toISOString(),reason:'Synthetic authorization decision'};
  await call('post',authorizationPath,'worker',{...authBody,claim_ids:[]}).expect(400);
  await call('post',authorizationPath,'worker',{...authBody,expires_at:new Date(Date.now()+86400000*80).toISOString()}).expect(400);
  const fault = 'auth_fault_'+suffix;
  try {
    await owner.query(`CREATE FUNCTION user_profiles.${fault}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.reason='SYNTHETIC_FAULT_${suffix}' THEN RAISE EXCEPTION 'SYNTHETIC_AUTHORIZATION_HISTORY_FAILURE'; END IF; RETURN NEW; END $$`);
    await owner.query(`CREATE TRIGGER ${fault} BEFORE INSERT ON user_profiles.provider_authorization_revisions FOR EACH ROW EXECUTE FUNCTION user_profiles.${fault}()`);
    await call('post',authorizationPath,'worker',{...authBody,reason:'SYNTHETIC_FAULT_'+suffix}).expect(500);
    assert.equal((await owner.query('SELECT count(*)::int n FROM user_profiles.provider_service_authorizations WHERE application_id=$1',[pa.application.application_id]))[0].n,0);
  } finally {await owner.query(`DROP TRIGGER IF EXISTS ${fault} ON user_profiles.provider_authorization_revisions`);await owner.query(`DROP FUNCTION IF EXISTS user_profiles.${fault}()`);}
  pass('real authorization history failure rolls back service grant, leaving no half-authorized provider');
  await assert.rejects(db.transaction(async m=>{await m.query("SELECT set_config('app.user_id',$1,true)",[users.worker.id]);await m.query("INSERT INTO user_profiles.provider_service_authorizations(user_id,application_id,service_type_id,requirement_version,claim_ids,status,expires_at,approved_by,reason) VALUES($1,$2,$3,$4,'{}','authorized',$5,$6,'Synthetic forged empty grant')",[users.pharmacist.id,pa.application.application_id,serviceId,req.version,authBody.expires_at,users.worker.id]);}),/CURRENT_LINKED_EVIDENCE_REQUIRED/);
  pass('nonowner direct SQL cannot mint a grant without explicitly linked current identity and credential evidence');
  const grants = await Promise.all([call('post',authorizationPath,'worker',authBody),call('post',authorizationPath,'worker',authBody)]);
  assert.deepEqual(grants.map(r=>r.status).sort(),[201,409]);let grant = grants.find(r=>r.status===201).body;
  const profileBase='/pharmacist-services/admin/pharmacists';
  const profile=(await call('post',profileBase,'worker',{userId:users.pharmacist.id,maxActiveCases:5,freeFormEnabled:true,specialties:[]}).expect(201)).body;
  const image=await sharp({create:{width:120,height:80,channels:3,background:'green'}}).png().toBuffer();
  const legacyCredential=(await call('post',profileBase+'/'+profile.provider_profile_id+'/credentials','worker',{credentialType:'SYNTHETIC TEST ONLY',declaredMimeType:'image/png',contentBase64:image.toString('base64')}).expect(201)).body;
  await call('post',profileBase+'/'+profile.provider_profile_id+'/credentials/'+legacyCredential.credential_id+'/verify','worker',{}).expect(200);
  await call('patch',profileBase+'/'+profile.provider_profile_id,'worker',{status:'verified',acceptingCases:true}).expect(200);
  for(let weekday=0;weekday<7;weekday++)await call('post',profileBase+'/'+profile.provider_profile_id+'/availability','worker',{weekday,startMinute:0,endMinute:1440}).expect(201);
  const {PharmacistEligibilityService}=require('../src/modules/pharmacist-services/services/eligibility.service');
  const {PharmacistServiceProfile}=require('../src/modules/pharmacist-services/entities/pharmacist.entity');
  const {RlsContextService}=require('../src/modules/security/services/rls-context.service');
  const evaluate=async()=> app.get(RlsContextService).withActor(async m=> app.get(PharmacistEligibilityService).evaluate(m,{case_id:randomUUID(),service_type_id:serviceId,topic_id:null,intent_id:null,priority:'standard'},await m.getRepository(PharmacistServiceProfile).findOneByOrFail({provider_profile_id:profile.provider_profile_id}),{timezone:'Asia/Tehran',offerTtlMinutes:1,topicMatchWeight:1,intentMatchWeight:1,loadBalanceWeight:1,availabilityWeight:1,priorityWeights:{standard:1}}),users.pharmacist.id);
  assert.equal((await evaluate()).eligible,true);
  const eligible = async()=> (await owner.query('SELECT user_profiles.provider_is_eligible($1,$2) allowed',[users.pharmacist.id,serviceId]))[0].allowed;
  assert.equal(await eligible(),true);
  req = (await call('patch',serviceBase+'/requirements/'+req.requirement_id,'worker',{...reqBody,expected_version:req.version,description:'Synthetic updated requirement version'}).expect(200)).body;
  assert.equal(await eligible(),false);
  assert.equal((await evaluate()).disqualificationCode,'CURRENT_SERVICE_AUTHORIZATION_REQUIRED');
  await call('post',authorizationPath,'worker',{...authBody,expected_version:grant.version}).expect(409);
  grant = (await call('post',authorizationPath,'worker',{...authBody,expected_version:grant.version,requirement_version:req.version}).expect(201)).body;
  assert.equal(await eligible(),true);
  grant = (await call('post',authorizationPath,'worker',{...authBody,expected_version:grant.version,requirement_version:req.version,status:'suspended'}).expect(201)).body;
  assert.equal(await eligible(),false);
  grant = (await call('post',authorizationPath,'worker',{...authBody,expected_version:grant.version,requirement_version:req.version}).expect(201)).body;
  assert.equal(await eligible(),true);
  grant = (await call('post',authorizationPath,'worker',{...authBody,expected_version:grant.version,requirement_version:req.version,status:'revoked'}).expect(201)).body;
  assert.equal(await eligible(),false);
  await call('post',authorizationPath,'worker',{...authBody,expected_version:grant.version,requirement_version:req.version}).expect(409);
  assert.equal((await evaluate()).disqualificationCode,'CURRENT_SERVICE_AUTHORIZATION_REQUIRED');
  pass('actual PharmacistEligibilityService with real operational profile/document/availability is positive only for current service authority; requirement version and revocation deny despite legacy verification');
  const hist = (await call('get',authorizationPath,'worker').expect(200)).body;
  assert.equal(hist.history.length,5);assert.deepEqual(hist.history.map(x=>x.version),[5,4,3,2,1]);
  await assert.rejects(owner.query("UPDATE user_profiles.provider_authorization_revisions SET reason='tamper' WHERE authorization_id=$1",[grant.authorization_id]),/IMMUTABLE_PROVIDER_EVIDENCE/);
  pass('sourced requirements and service-specific grant CAS/version/expiry bounds/suspend/restore/revoke/history; requirement edit immediately invalidates stale authorization');
  const a = applications.doctor, credential = a.claims.find(c=>c.dimension==='credential');
  const validityPath = '/admin/provider-reviews/claims/'+credential.claim_id+'/validity';
  const validity = { expected_version:credential.version, status:'verified',valid_from:start,expires_at:end,reason:'Synthetic explicit validity management',evidence_source:'Synthetic credential document'};
  await call('patch',validityPath,'worker',validity).expect(403); await call('patch',validityPath,'doctor',validity).expect(403);
  await call('patch',validityPath,'reviewer',{...validity,expires_at:new Date(Date.now()-1000).toISOString()}).expect(400);
  const suspended = (await call('patch',validityPath,'reviewer',{...validity,status:'suspended'}).expect(200)).body;
  assert.equal((await owner.query('SELECT user_profiles.provider_is_eligible($1,NULL) allowed',[users.doctor.id]))[0].allowed,false);
  await call('get','/doctor/patients','doctor').expect(403);
  await call('patch',validityPath,'reviewer',validity).expect(409);
  const restored = (await call('patch',validityPath,'reviewer',{...validity,expected_version:suspended.version}).expect(200)).body;
  assert.equal((await owner.query('SELECT user_profiles.provider_is_eligible($1,NULL) allowed',[users.doctor.id]))[0].allowed,true);
  await call('get','/doctor/patients','doctor').expect(200);
  const revoked = (await call('patch',validityPath,'reviewer',{expected_version:restored.version,status:'revoked',reason:'Synthetic revocation',evidence_source:'Synthetic current source'}).expect(200)).body;
  assert.equal(revoked.status,'revoked');
  await call('get','/doctor/patients','doctor').expect(403);
  pass('actual doctor patient route uses current canonical authority, denies on suspension/revocation and restores after explicit current validity review');
  assert.equal((await owner.query('SELECT user_profiles.provider_is_eligible($1,NULL) allowed',[users.doctor.id]))[0].allowed,false);
  await call('patch',validityPath,'reviewer',{...validity,expected_version:revoked.version}).expect(409);
  pass('admin explicit validity lifecycle: permission/current validity/CAS/suspend/restore/revoke; revoked evidence cannot be resurrected');
  const pc = applications.pharmacist.claims.find(c=>c.dimension==='credential');
  // Time travel is local to a real transaction, no production mutation; replace
  // only the reviewed synthetic expiry then immediately roll back.
  const q2 = owner.createQueryRunner(); await q2.connect(); await q2.startTransaction();
  try { await q2.query("SELECT set_config('app.user_id',$1,true)",[users.reviewer.id]); await q2.query('UPDATE user_profiles.provider_claims SET valid_from=now()-interval \'2 days\',expires_at=now()-interval \'1 day\',version=version+1 WHERE claim_id=$1',[pc.claim_id]); assert.equal((await q2.query('SELECT user_profiles.provider_is_eligible($1,NULL) allowed',[users.pharmacist.id]))[0].allowed,false); } finally { await q2.rollbackTransaction(); await q2.release(); }
  assert.equal((await owner.query('SELECT user_profiles.provider_is_eligible($1,NULL) allowed',[users.pharmacist.id]))[0].allowed,true);
  pass('expired current credential fails closed at real database time; rollback restores independent positive scenario');
  await assert.rejects(db.transaction(async m=>{await m.query("SELECT set_config('app.user_id',$1,true)",[users.worker.id]);await m.query("UPDATE user_profiles.provider_claims SET version=version+1,status='verified',reviewed_by=$2 WHERE claim_id=$1",[pc.claim_id,users.worker.id]);}),/CLAIM_REVIEW_AUTHORITY_REQUIRED/);
  await assert.rejects(db.transaction(async m=>{await m.query("SELECT set_config('app.user_id',$1,true)",[users.reviewer.id]);await m.query("UPDATE user_profiles.provider_claims SET version=version+1,value_encrypted='tampered',reviewed_by=$2 WHERE claim_id=$1",[pc.claim_id,users.reviewer.id]);}),/CLAIM_EVIDENCE_IMMUTABLE/);
  await assert.rejects(db.transaction(async m=>{await m.query("SELECT set_config('app.user_id',$1,true)",[users.worker.id]);await m.query("INSERT INTO user_profiles.provider_claims(user_id,application_id,revision,dimension,value_encrypted,status,provenance,valid_from,expires_at,reviewed_by) SELECT user_id,application_id,revision,dimension,value_encrypted,'verified','human_reviewed',valid_from,expires_at,$2 FROM user_profiles.provider_claims WHERE claim_id=$1",[pc.claim_id,users.worker.id]);}),/CLAIM_MUST_START_AS_SUBMITTED_EVIDENCE/);
  pass('nonowner work-only staff cannot bypass final review by inserting preverified claims');
  assert.equal((await db.query('SELECT count(*)::int n FROM user_profiles.provider_claims'))[0].n,0);
  pass('database independently blocks work-only verification/evidence alteration and clears transaction actor context');
  assert.equal((await owner.query("SELECT count(*)::int n FROM audit.medical_audit_log WHERE entity_id=$1 AND action='provider.claim_validity_changed'",[credential.claim_id]))[0].n,3);
  assert.equal((await owner.query('SELECT count(*)::int n FROM user_profiles.provider_reviews WHERE claim_id=$1',[credential.claim_id]))[0].n,4);
  pass('every committed claim lifecycle change retains immutable attributable review plus canonical transaction audit');
  await owner.query("UPDATE auth.users SET status='suspended' WHERE user_id=$1",[users.reviewer.id]); await call('patch',validityPath,'reviewer',validity).expect(401);
  pass('current account suspension invalidates an already-issued reviewer JWT');
  console.log(JSON.stringify({status:'PASS',checks:checks.length,labels:checks,scope:'Operational Phase1 policy/claim validity/service requirement/authorization slices; not all sensitive consumers/CC/native APP acceptance',syntheticOnly:true},null,2));
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{if(app)await app.close();if(owner?.isInitialized)await owner.destroy();});
