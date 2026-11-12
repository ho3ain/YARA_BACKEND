/* Real PostgreSQL + HTTP/JWT route slices, all domain repositories/services real.
 * No AppModule/browser/E2E claim. Only the named local synthetic DB is allowed.
 * Run: NODE_ENV=test DB_SYNCHRONIZE=false DB_HOST=127.0.0.1 DB_PORT=55432
 * DB_USERNAME=user DB_PASSWORD='' DB_NAME=yara_care_test_completion
 * node qa/completion-postgres-runtime.cjs
 * Baseline must already be migrated through 2008. Never applies 2009.
 * Generates ephemeral crypto/JWT keys IN MEMORY, never writes them.
 */
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
if (process.env.NODE_ENV !== 'test' || process.env.DB_SYNCHRONIZE !== 'false' ||
  process.env.DB_HOST !== '127.0.0.1' || process.env.DB_PORT !== '55432' ||
  process.env.DB_NAME !== 'yara_care_test_completion' || process.env.DB_USERNAME !== 'user') {
  throw Error('Refusing non-disposable/non-local DB');
}
process.env.TS_NODE_TRANSPILE_ONLY = 'true';
require('ts-node/register');
require('tsconfig-paths/register');
require('reflect-metadata');
process.env.MEDICAL_DATA_KEY = randomBytes(32).toString('hex');
process.env.JWT_ACCESS_SECRET = randomBytes(32).toString('hex');
const { DataSource } = require('typeorm');
const { Test } = require('@nestjs/testing');
const { ValidationPipe } = require('@nestjs/common');
const { JwtService } = require('@nestjs/jwt');
const { getRepositoryToken } = require('@nestjs/typeorm');
const request = require('supertest');
const sharp = require('sharp');
const { Queue } = require('bullmq');
const load = p => require(`../src/${p}`);
const { dataSourceOptions } = load('data-source');
const { ProviderTrustFoundation1799900002010: Migration } = load('migrations/1799900002010-ProviderTrustFoundation');
const { User } = load('entities/auth/user.entity');
const { Doctor } = load('entities/user-profiles/doctor.entity');
const { Patient } = load('entities/user-profiles/patient.entity');
const { Caregiver } = load('entities/user-profiles/caregiver.entity');
const { MedicationPlan } = load('entities/medication/medication-plan.entity');
const { Connection } = load('modules/connection/entities/connection.entity');
const { RelationshipConsent } = load('modules/consents/entities/relationship-consent.entity');
const { CURRENT_POLICY_VERSION } = load('modules/consents/consent.policy');
const { CareHandover } = load('modules/care-handover/entities/care-handover.entity');
const { MedicalAuditLog } = load('entities/audit/medical-audit-log.entity');
const { Notification } = load('entities/notification/notification.entity');
const { NotificationTemplate } = load('entities/notification/notification-template.entity');
const { NotificationPreferences } = load('entities/notification/notification-preferences.entity');
const { RolePermission } = load('entities/auth/role-permission.entity');
const { RlsContextService } = load('modules/security/services/rls-context.service');
const { AuditService } = load('modules/audit/services/audit.service');
const { AuthorizationPolicyService } = load('modules/authorization/services/authorization-policy.service');
const { PatientAccessService } = load('modules/userProfile/services/patientAccess.service');
const { NotificationPreferencesService } = load('modules/notification/services/notificationPreferences.service');
const { NotificationRoutingService } = load('modules/notification/services/notificationRouting.service');
const { NotificationProducerService } = load('modules/notification/services/notificationProducer.service');
const { NotificationAuthorizationService } = load('modules/notification/services/notification-authorization.service');
const { NotificationCreatorService } = load('modules/notification/services/notificationCreator.service');
const { CareCircleLifecycleNotifier } = load('modules/notification/services/care-circle-lifecycle-notifier.service');
const { CareHandoverService } = load('modules/care-handover/services/care-handover.service');
const { CareHandoverController } = load('modules/care-handover/controllers/care-handover.controller');
const { DoctorPatientsService } = load('modules/doctor/services/doctorPatients.service');
const { DoctorPatientsController } = load('modules/doctor/controllers/doctorPatients.controller');
const { PermissionsService } = load('modules/auth/services/permissions.service');
const { JwtAccessStrategy } = load('modules/auth/strategies/jwt-access.strategy');
const { RolesGuard } = load('modules/auth/guards/roles.guard');
const { PermissionGuard } = load('modules/auth/guards/permission.guard');
const { EncryptionService } = load('modules/security/services/encryption.service');
const { AttachmentCryptoService } = load('modules/service-case/services/attachment-crypto.service');
const { ProviderFoundationService } = load('modules/provider-foundation/provider.service');
const { ProviderRegistrationController, ProviderReviewController } = load('modules/provider-foundation/provider.controller');

let owner, runtime, app, queue;
const checks = [];
const pass = name => { checks.push(name); console.log(`PASS ${name}`); };
const suffix = randomBytes(5).toString('hex');
const users = {};
const token = name => new JwtService({ secret: process.env.JWT_ACCESS_SECRET }).sign({ sub: users[name].id, role: users[name].role }, { expiresIn: '15m' });
const auth = name => `Bearer ${token(name)}`;
const options = { ...dataSourceOptions, migrations: [], logging: false, extra: { max: 5, statement_timeout: 10000 } };
async function seedUser(name, role) {
  const id = randomUUID();
  await owner.getRepository(User).insert({ user_id: id, phone_number: `T${suffix}${Object.keys(users).length}`, role, status: 'active' });
  users[name] = { id, role };
  return id;
}
async function waitBlocked(pid) {
  const until = Date.now() + 5000;
  while (Date.now() < until) {
    const [r] = await owner.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS blocked', [pid]);
    if (r.blocked) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw Error('Expected observable database lock wait');
}
async function main() {
  owner = await new DataSource(options).initialize();
  assert.equal((await owner.query('SELECT current_database() db'))[0].db, 'yara_care_test_completion');
  assert.equal((await owner.query("SELECT count(*)::int n FROM typeorm_migrations WHERE timestamp=1799900002009"))[0].n, 0);
  const already = (await owner.query("SELECT to_regclass('user_profiles.provider_applications') t"))[0].t;
  if (!already) {
    const q = owner.createQueryRunner();
    await q.startTransaction();
    try {
      await new Migration().up(q); pass('migration 2010 up');
      await new Migration().down(q); pass('migration 2010 down');
      await new Migration().up(q); pass('migration 2010 re-up');
      await q.rollbackTransaction();
      assert.equal((await q.query("SELECT to_regclass('user_profiles.provider_applications') t"))[0].t, null); pass('migration rollback has no schema residue');
    } finally { if (q.isTransactionActive) await q.rollbackTransaction(); await q.release(); }
    const q2 = owner.createQueryRunner();
    await q2.startTransaction();
    try {
      await new Migration().up(q2);
      await q2.query('INSERT INTO typeorm_migrations(timestamp,name) VALUES($1,$2)', [1799900002010, new Migration().name]);
      await q2.commitTransaction();
    } finally { if (q2.isTransactionActive) await q2.rollbackTransaction(); await q2.release(); }
  }
  await owner.query(`DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='yara_completion_runtime') THEN CREATE ROLE yara_completion_runtime LOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT NOCREATEDB NOCREATEROLE; END IF; END $$`);
  await owner.query('GRANT CONNECT ON DATABASE yara_care_test_completion TO yara_completion_runtime');
  for (const schema of ['public','auth','user_profiles','audit','notification','medication','service_case','pharmacist_services']) {
    await owner.query(`GRANT USAGE ON SCHEMA ${schema} TO yara_completion_runtime`);
    await owner.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA ${schema} TO yara_completion_runtime`);
    await owner.query(`GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA ${schema} TO yara_completion_runtime`);
  }
  runtime = await new DataSource({ ...options, username: 'yara_completion_runtime', extra: { max: 5, statement_timeout: 10000 } }).initialize();
  const [role] = await runtime.query("SELECT rolsuper,rolbypassrls,pg_has_role(current_user,'user','USAGE') owns FROM pg_roles WHERE rolname=current_user");
  assert.deepEqual(role, { rolsuper: false, rolbypassrls: false, owns: false });
  pass('all runtime assertions use nonowner NOSUPERUSER NOBYPASSRLS role');
  for (const [name, role] of [['patient','patient'],['receiver','caregiver'],['stranger','caregiver'],['doctor','doctor'],['applicant','doctor'],['pharmacist','pharmacist'],['admin','admin'],['super','super_admin']]) await seedUser(name,role);
  const p = await owner.getRepository(Patient).save({ user_id: users.patient.id, first_name: 'مصنوعی', last_name: 'آزمون' });
  const caregiver = await owner.getRepository(Caregiver).save({ user_id: users.receiver.id, first_name: 'همراه', last_name: 'مصنوعی' });
  const doctor = await owner.getRepository(Doctor).save({ user_id: users.doctor.id, first_name: 'پزشک', last_name: 'مصنوعی', license_number: `test-${suffix}`, verification_status: 'APPROVED' });
  const relation = await owner.getRepository(Connection).save({ requester_person_id: p.patient_id, target_person_id: p.patient_id,
    acceptor_account_id: users.receiver.id, acceptor_person_id: caregiver.caregiver_id, connection_type: 'caregiver', status: 'active', permissions: [], expires_at: null, revoked_at: null });
  const consent = await owner.getRepository(RelationshipConsent).save({ relationship_id: relation.id, subject_user_id: users.patient.id, actor_user_id: users.receiver.id,
    revision: 1, policy_version: CURRENT_POLICY_VERSION, permission_snapshot: [], status: 'granted', granted_at: new Date(), granted_by: users.patient.id, revoked_at: null });
  await owner.query('INSERT INTO user_profiles.patient_caregivers(patient_id,caregiver_id,permissions) VALUES($1,$2,$3)',[p.patient_id,caregiver.caregiver_id,['manage_care_tasks']]);
  const repo = e => runtime.getRepository(e);
  const audit = new AuditService(repo(MedicalAuditLog));
  const {ProviderAuthorityService}=load('modules/security/services/provider-authority.service');
  const authority=new ProviderAuthorityService(new RlsContextService(runtime));
  const policy = new AuthorizationPolicyService(repo(Connection),audit,repo(Doctor),repo(User),authority);
  const access = new PatientAccessService(repo(Connection),repo(RelationshipConsent),repo(Patient),repo(Caregiver),policy,audit);
  queue = new Queue(`completion-test-${suffix}`, { connection: { host: '127.0.0.1', port: 56379 }, skipVersionCheck: true });
  const creator = new NotificationCreatorService(repo(Notification),repo(NotificationTemplate),repo(User),repo(Patient),
    new NotificationPreferencesService(repo(NotificationPreferences)),new NotificationRoutingService(),new NotificationProducerService(queue),
    new NotificationAuthorizationService(repo(Patient),repo(NotificationPreferences),access));
  const notifier = new CareCircleLifecycleNotifier(creator,runtime);
  const handovers = new CareHandoverService(repo(CareHandover),runtime,access,audit,notifier);
  const rls = new RlsContextService(runtime);
  const doctorPatients = new DoctorPatientsService(runtime,repo(Patient),repo(MedicationPlan),policy,audit,rls);
  const encryption = new EncryptionService();
  const provider = new ProviderFoundationService(runtime,rls,encryption,new AttachmentCryptoService(encryption),audit);
  const mod = await Test.createTestingModule({ controllers: [CareHandoverController,DoctorPatientsController,ProviderRegistrationController,ProviderReviewController],
    providers: [JwtAccessStrategy,RolesGuard,PermissionGuard,PermissionsService,
      {provide:ProviderAuthorityService,useValue:authority},
      ...[User,MedicalAuditLog,Doctor,RolePermission].map(e => ({ provide: getRepositoryToken(e), useValue: repo(e) })),
      {provide:CareHandoverService,useValue:handovers},{provide:DoctorPatientsService,useValue:doctorPatients},{provide:ProviderFoundationService,useValue:provider}]
  }).compile();
  app = mod.createNestApplication({ logger:false });
  app.useGlobalPipes(new ValidationPipe({ transform:true,whitelist:true,forbidNonWhitelisted:true }));
  await app.init();
  const http = app.getHttpServer();
  const post = (url,name,body) => request(http).post(url).set('Authorization',auth(name)).send(body);
  const get = (url,name) => request(http).get(url).set('Authorization',auth(name));
  const newHandover = () => owner.getRepository(CareHandover).save({ patient_id:p.patient_id,from_user_id:users.patient.id,to_user_id:users.receiver.id,summary:'Synthetic coordination only',status:'pending' });
  const respond = async (expected,mutation,endpoint='acknowledge') => {
    await mutation(); const h=await newHandover();
    await post(`/care-handovers/${h.id}/${endpoint}`,'receiver',{}).expect(expected);
    assert.equal((await owner.getRepository(CareHandover).findOneByOrFail({id:h.id})).status,expected===201?(endpoint==='acknowledge'?'acknowledged':'declined'):'pending');
  };
  await get('/care-handovers/team?patient_id='+p.patient_id,'patient').expect(200).expect(r=>assert.equal(r.body.length,1));
  await respond(201,async()=>{}); pass('handover recipient with live membership and no clinical grant can acknowledge');
  await respond(201,async()=>{},'decline'); pass('live membership can decline without broad clinical grant');
  await respond(403,()=>owner.query("UPDATE connections SET status='revoked',revoked_at=now() WHERE id=$1",[relation.id])); pass('revoked canonical relationship denies despite legacy projection');
  await get('/care-handovers/team?patient_id='+p.patient_id,'patient').expect(200).expect(r=>assert.equal(r.body.length,0));
  await respond(403,()=>owner.query("UPDATE connections SET status='active',revoked_at=NULL,expires_at=now()-interval '1 second' WHERE id=$1",[relation.id])); pass('expired relationship denies response');
  await owner.query('UPDATE connections SET expires_at=NULL WHERE id=$1',[relation.id]);
  await respond(403,()=>owner.query("UPDATE user_profiles.relationship_consents SET status='withdrawn',revoked_at=now(),revoked_by=$2 WHERE id=$1",[consent.id,users.patient.id])); pass('withdrawn consent denies response');
  await get('/care-handovers/team?patient_id='+p.patient_id,'patient').expect(200).expect(r=>assert.equal(r.body.length,0));
  await assert.rejects(owner.query("UPDATE user_profiles.relationship_consents SET status='granted',revoked_at=now() WHERE id=$1",[consent.id]), /CHK_relationship_consent_state/); pass('database rejects inconsistent granted plus revoked consent');
  await respond(403,()=>owner.query("UPDATE user_profiles.relationship_consents SET status='granted',revoked_at=NULL,revoked_by=NULL,policy_version='outdated' WHERE id=$1",[consent.id])); pass('outdated policy consent fails closed');
  await owner.query('UPDATE user_profiles.relationship_consents SET policy_version=$2 WHERE id=$1',[consent.id,CURRENT_POLICY_VERSION]);
  const hStranger=await newHandover();
  await post(`/care-handovers/${hStranger.id}/acknowledge`,'stranger',{}).expect(403); pass('named recipient ownership check rejects other caregiver');
  const hRace=await newHandover();
  const race=await Promise.all([post(`/care-handovers/${hRace.id}/acknowledge`,'receiver',{}),post(`/care-handovers/${hRace.id}/decline`,'receiver',{})]);
  assert.deepEqual(race.map(x=>x.status).sort(),[201,400]);
  assert.equal(await owner.getRepository(MedicalAuditLog).count({where:{entity_id:hRace.id}}),1); pass('concurrent acknowledge/decline commits one transition and one audit');
  const block=owner.createQueryRunner(); await block.startTransaction();
  try {
    const [{pid}]=await block.query('SELECT pg_backend_pid() pid');
    await block.query("UPDATE connections SET status='revoked',revoked_at=now() WHERE id=$1",[relation.id]);
    const hr=await newHandover();
    const pending=post(`/care-handovers/${hr.id}/acknowledge`,'receiver',{}).then(x=>x);
    await waitBlocked(pid); await block.commitTransaction();
    assert.equal((await pending).status,403);
    assert.equal((await owner.getRepository(CareHandover).findOneByOrFail({id:hr.id})).status,'pending');
    pass('real PG revoke-wins lock race denies stale queued response');
  } finally {if(block.isTransactionActive)await block.rollbackTransaction();await block.release();}
  await owner.query("UPDATE connections SET status='active',revoked_at=NULL WHERE id=$1",[relation.id]);
  const base={requester_person_id:p.patient_id,target_person_id:p.patient_id,acceptor_account_id:users.doctor.id,acceptor_person_id:doctor.doctor_id,connection_type:'doctor',status:'active',permissions:[]};
  const dc=await owner.getRepository(Connection).save(base);
  await get('/doctor/patients','doctor').expect(200).expect(r=>{assert.equal(r.body.total,1);assert.equal(r.body.patients.length,1);});
  await owner.query("UPDATE connections SET expires_at=now()-interval '1 second' WHERE id=$1",[dc.id]);
  await get('/doctor/patients','doctor').expect(200).expect(r=>{assert.equal(r.body.total,0);assert.equal(r.body.patients.length,0);});
  await owner.query('UPDATE connections SET expires_at=NULL,revoked_at=now() WHERE id=$1',[dc.id]);
  await get('/doctor/patients','doctor').expect(200).expect(r=>{assert.equal(r.body.total,0);assert.equal(r.body.patients.length,0);});
  pass('doctor list and total both filter expiry and revoked_at even if status remains active');
  await owner.query("UPDATE auth.users SET status='suspended' WHERE user_id=$1",[users.receiver.id]);
  const hs=await newHandover();await post(`/care-handovers/${hs.id}/acknowledge`,'receiver',{}).expect(401);
  await assert.rejects(runtime.transaction(m=>access.lockCurrentCaregiverMembership(m,p.patient_id,users.receiver.id)),/Active account required/);
  pass('suspended account denied by JWT and transaction-level membership');
  await owner.query("UPDATE auth.users SET status='active' WHERE user_id=$1",[users.receiver.id]);

  // Provider registration: actual new endpoints and real nonowner RLS.
  await request(http).get('/provider-registration/me').expect(401);
  await post('/provider-registration/me','patient',{}).expect(403);
  let a=(await post('/provider-registration/me','applicant',{}).expect(201)).body;
  assert.equal(a.state,'DRAFT');assert.equal(a.version,0);
  await post('/provider-registration/me','applicant',{}).expect(201).expect(r=>assert.equal(r.body.application_id,a.application_id));
  await post('/provider-registration/me/submit','applicant',{expected_version:0}).expect(400);
  await request(http).patch('/provider-registration/me').set('Authorization',auth('applicant')).send({expected_version:0,draft:{first_name:'مصنوعی',last_name:'آزمون',license_number:`LICENSE-${suffix}`,claims:[]},verified:true}).expect(400);
  pass('provider entry rejects anonymous/wrong role/incomplete submission/client verification flags; initialize is idempotent');
  const upload=async(name,dimension,version,color)=>{
    const bytes=await sharp({create:{width:240,height:100,channels:3,background:color}}).png().toBuffer();
    return (await request(http).post('/provider-registration/me/documents/'+dimension).set('Authorization',auth(name)).set('If-Match',String(version)).attach('file',bytes,{filename:'synthetic.png',contentType:'image/png'}).expect(201)).body;
  };
  const d1=await upload('applicant','identity',0,'red');assert.equal(d1.document.content_encrypted,undefined);
  const d2=await upload('applicant','credential',d1.version,'blue');
  await get('/provider-registration/me/documents/'+d1.document.document_id+'/content','applicant').expect(200).expect('Content-Type',/image\/webp/);
  await post('/provider-registration/me','pharmacist',{}).expect(201);
  await get('/provider-registration/me/documents/'+d1.document.document_id+'/content','pharmacist').expect(404);
  await request(http).post('/provider-registration/me/documents/identity').set('Authorization',auth('applicant')).set('If-Match',String(d2.version)).attach('file',Buffer.from('<svg/>'),{filename:'fake.png',contentType:'image/png'}).expect(400);
  pass('private documents sanitize/reencode, omit ciphertext, enforce ownership, reject MIME spoofing');
  const draft={first_name:'مصنوعی',last_name:'آزمون',license_number:`LICENSE-${suffix}`,claims:[{dimension:'identity',value:'Synthetic identity',document_ids:[d1.document.document_id]},{dimension:'credential',value:'Synthetic credential',document_ids:[d2.document.document_id]}]};
  const patch=(version,payload=draft)=>request(http).patch('/provider-registration/me').set('Authorization',auth('applicant')).send({expected_version:version,draft:payload});
  const saves=await Promise.all([patch(d2.version),patch(d2.version)]);
  assert.deepEqual(saves.map(r=>r.status).sort(),[200,409]);a=saves.find(r=>r.status===200).body;
  a=(await post('/provider-registration/me/submit','applicant',{expected_version:a.version}).expect(201)).body;
  assert.equal(a.state,'SUBMITTED');assert.equal(a.revision,1);
  await patch(a.version).expect(409);
  await get('/provider-registration/me','applicant').expect(200).expect(r=>{assert.equal(r.body.claims.length,2);assert.ok(r.body.claims.every(c=>c.status==='submitted'&&c.provenance==='self_declared'&&!c.reviewed_by));assert.equal(r.body.documents[0].content_encrypted,undefined);});
  pass('concurrent CAS saves one winner; immutable submission/claims remain self-declared; submitted edits rejected');
  await get('/admin/provider-reviews','applicant').expect(403);
  await get('/admin/provider-reviews','admin').expect(200).expect(r=>assert.ok(r.body.items.some(x=>x.application_id===a.application_id)));
  const decision=(state,version)=>post(`/admin/provider-reviews/${a.application_id}/decisions`,'admin',{state,expected_version:version,reason:'Synthetic review reason',evidence_source:'synthetic test document'});
  a=(await decision('UNDER_REVIEW',a.version).expect(201)).body;
  await post(`/admin/provider-reviews/${a.application_id}/decisions`,'super',{state:'APPROVED',expected_version:a.version,reason:'Synthetic decision',evidence_source:'synthetic test'}).expect(409);
  a=(await decision('NEEDS_CORRECTION',a.version).expect(201)).body;
  const after=(await get('/provider-registration/me','applicant').expect(200)).body;assert.equal(after.reviews.length,2);
  const saved=(await patch(a.version,{...draft,last_name:'اصلاح مصنوعی'}).expect(200)).body;
  a=(await post('/provider-registration/me/submit','applicant',{expected_version:saved.version}).expect(201)).body;
  assert.equal(a.revision,2);
  const detail=(await get(`/admin/provider-reviews/${a.application_id}`,'admin').expect(200)).body;
  assert.equal(detail.submitted.last_name,'اصلاح مصنوعی');assert.equal(detail.claims.length,2);
  assert.equal((await owner.query('SELECT count(*)::int n FROM user_profiles.provider_submissions WHERE application_id=$1',[a.application_id]))[0].n,2);
  pass('admin reasoned review/correction/resubmit retains both immutable revisions; unapproved final approval is not activated');
  await assert.rejects(owner.query("UPDATE user_profiles.provider_reviews SET reason='tamper' WHERE application_id=$1",[a.application_id]),/IMMUTABLE_PROVIDER_EVIDENCE/);
  await assert.rejects(owner.query('DELETE FROM user_profiles.provider_submissions WHERE application_id=$1',[a.application_id]),/IMMUTABLE_PROVIDER_EVIDENCE/);
  pass('DB triggers reject review mutation and submission deletion including schema-owner attempts');
  await rls.withActor(async m=>{
    assert.equal((await m.query('SELECT count(*)::int n FROM user_profiles.provider_applications WHERE user_id=$1',[users.applicant.id]))[0].n,0);
    assert.equal((await m.query("SELECT user_profiles.provider_has_permission('provider.review.read') allowed"))[0].allowed,false);
  },users.pharmacist.id);
  await assert.rejects(rls.withActor(m=>m.query("UPDATE user_profiles.provider_applications SET eligibility_status='revoked',version=version+1 WHERE user_id=$1",[users.pharmacist.id]),users.pharmacist.id),/OWNER_CANNOT_REVIEW/);
  assert.equal((await runtime.query('SELECT count(*)::int n FROM user_profiles.provider_applications'))[0].n,0);
  pass('nonowner RLS hides other applicants/no-context rows and denies owner authority forgery');
  const [elig]=await owner.query('SELECT user_profiles.provider_is_eligible($1,NULL) allowed',[users.applicant.id]);assert.equal(elig.allowed,false);
  assert.equal((await owner.query("SELECT count(*)::int n FROM user_profiles.provider_governance_policies WHERE status='approved'"))[0].n,0);
  pass('no approved governance/pending claims never grant professional eligibility');

  // Poison a pooled connection's session defaults; actor helper must override
  // ALL authority settings locally, then rollback must clear local actor too.
  const single=await new DataSource({...options,username:'yara_completion_runtime',extra:{max:1}}).initialize();
  try {
    await single.query("SELECT set_config('app.rls_service','pharmacist-ops',false),set_config('app.rls_actor_role','super_admin',false),set_config('app.rls_permissions','provider.review.read',false)");
    const isolated=new RlsContextService(single);
    await isolated.withActor(async m=>{
      const [ctx]=await m.query("SELECT current_setting('app.user_id',true) actor,current_setting('app.rls_service',true) service,current_setting('app.rls_actor_role',true) role,current_setting('app.rls_permissions',true) permissions");
      assert.deepEqual(ctx,{actor:users.pharmacist.id,service:'',role:'',permissions:''});
      assert.equal((await m.query('SELECT count(*)::int n FROM user_profiles.provider_applications WHERE user_id=$1',[users.applicant.id]))[0].n,0);
    },users.pharmacist.id);
    await assert.rejects(isolated.withActor(async()=>{throw Error('intentional rollback');},users.pharmacist.id),/intentional rollback/);
    assert.ok(!(await single.query("SELECT current_setting('app.user_id',true) actor"))[0].actor);
    await single.query('RESET ALL');
  } finally {await single.destroy();}
  pass('pool poisoned session authority is cleared inside actor transactions; rollback leaks no actor');
  const [evidence]=await owner.query('SELECT count(*)::int n FROM audit.medical_audit_log WHERE entity_id=$1',[a.application_id]);assert.ok(evidence.n>=7);
  assert.ok((await owner.query("SELECT count(*)::int n FROM notification.notifications WHERE user_id=$1 AND metadata->>'category'='provider_application'",[users.applicant.id]))[0].n>=5);
  pass('provider transitions persist canonical audit and neutral in-app notifications');
  console.log(JSON.stringify({status:'PASS',checks:checks.length,database:'local synthetic',runtimeRole:'nonowner/NOBYPASSRLS',scope:'HTTP/JWT route slices, not full AppModule/browser/E2E',migration2009:'NOT_APPLIED',labels:checks},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{
  if(app)await app.close();if(queue)await queue.close();if(runtime?.isInitialized)await runtime.destroy();if(owner?.isInitialized)await owner.destroy();
});
