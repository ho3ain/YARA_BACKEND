/* Full AppModule + real JWT/HTTP/PostgreSQL, isolated local synthetic DB only.
 * Uses explicit TEST-ONLY consent wording/scope ids: never legal approval.
 * This is NOT proof of all F002 sidepaths (exports/search/jobs still need audit).
 */
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
if(process.env.NODE_ENV!=='test'||process.env.DB_SYNCHRONIZE!=='false'||process.env.DB_HOST!=='127.0.0.1'||process.env.DB_PORT!=='55432'||process.env.DB_NAME!=='yara_care_test_completion'||process.env.DB_USERNAME!=='yara_completion_runtime')throw Error('Refusing non-local disposable runtime DB');
process.env.TS_NODE_TRANSPILE_ONLY='true';
require('ts-node/register');require('tsconfig-paths/register');require('reflect-metadata');
process.env.MEDICAL_DATA_KEY=randomBytes(32).toString('hex');process.env.JWT_ACCESS_SECRET=randomBytes(32).toString('hex');process.env.JWT_REFRESH_SECRET=randomBytes(32).toString('hex');
const fs=require('fs');const {DataSource}=require('typeorm');const {Test}=require('@nestjs/testing');const {ValidationPipe}=require('@nestjs/common');const {JwtService}=require('@nestjs/jwt');const request=require('supertest');const sharp=require('sharp');
const load=p=>require('../src/'+p);
const {dataSourceOptions}=load('data-source');const {AppModule}=load('app.module');
const {User}=load('entities/auth/user.entity');const {ServiceCase,CaseConsent}=load('modules/service-case/entities/service-case.entity');
const {ServiceTypeConfig,ServicePolicy}=load('modules/service-case/entities/service-catalog.entity');const {CaseConversation,CaseMessage}=load('modules/service-case/entities/conversation.entity');
const {EncryptionService}=load('modules/security/services/encryption.service');const {RlsContextService}=load('modules/security/services/rls-context.service');const {CaseAccessPolicyService}=load('modules/service-case/services/access-policy.service');
let owner,app,db,newPolicy;let previous=[];const checks=[];const pass=s=>{checks.push(s);console.log('PASS '+s);};const suffix=randomBytes(6).toString('hex');
async function main(){
 owner=await new DataSource({...dataSourceOptions,username:'user',logging:false,migrations:[],extra:{max:4,statement_timeout:10000}}).initialize();
 const [{rolsuper,rolbypassrls}]=await owner.query("SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname='yara_completion_runtime'");assert.equal(rolsuper,false);assert.equal(rolbypassrls,false);
 const mod=await Test.createTestingModule({imports:[AppModule]}).compile();app=mod.createNestApplication({logger:['error']});app.useGlobalPipes(new ValidationPipe({whitelist:true,transform:true,forbidNonWhitelisted:true}));await app.init();db=app.get(DataSource);
 assert.equal((await db.query('SELECT current_user u'))[0].u,'yara_completion_runtime');pass('full AppModule boots and HTTP repositories use nonowner NOBYPASSRLS role');
 const enc=app.get(EncryptionService);const rls=app.get(RlsContextService);const access=app.get(CaseAccessPolicyService);
 const patient=randomUUID(),provider=randomUUID(),other=randomUUID(),superAdmin=randomUUID();
 for(const [i,id,role]of [[0,patient,'patient'],[1,provider,'pharmacist'],[2,other,'pharmacist'],[3,superAdmin,'super_admin']])await owner.getRepository(User).insert({user_id:id,phone_number:`TC${suffix}${i}`,role,status:'active'});
 const stId=randomUUID(),serviceKey=`synthetic_${suffix}`;
 await owner.query("INSERT INTO service_case.service_types(service_type_id,domain,key,name_fa,version,active,approval_status,validation_status) VALUES($1,'pharmacist_services',$2,'SYNTHETIC CLINICAL SERVICE',1,true,'product_approved','validated')",[stId,serviceKey]);
 const st=await owner.getRepository(ServiceTypeConfig).findOneByOrFail({service_type_id:stId});
 const c=await owner.getRepository(ServiceCase).save({case_number:`TEST-${suffix}`,domain:'pharmacist_services',service_type_id:st.service_type_id,service_type_key:st.key,service_type_version:1,owner_user_id:patient,patient_user_id:patient,status:'in_consultation',assigned_provider_user_id:provider,question_encrypted:enc.encrypt('SYNTHETIC_PRIVATE_QUESTION'),priority:'standard'});
 const conv=await owner.getRepository(CaseConversation).save({case_id:c.case_id,status:'open',last_message_seq:1,version:0});
 await owner.query('UPDATE service_case.service_cases SET conversation_id=$2 WHERE case_id=$1',[c.case_id,conv.conversation_id]);
 await owner.getRepository(CaseMessage).insert({case_id:c.case_id,conversation_id:conv.conversation_id,sender_user_id:patient,sender_role:'patient',message_type:'text',content_encrypted:enc.encrypt('SYNTHETIC_PRIVATE_MESSAGE'),conversation_seq:1});
 const jwt=new JwtService({secret:process.env.JWT_ACCESS_SECRET});const tokenFor=(id,role)=>jwt.sign({sub:id,role},{expiresIn:'15m'});const token=id=>tokenFor(id,id===patient?'patient':'pharmacist');const adminToken=tokenFor(superAdmin,'super_admin');const h=app.getHttpServer();
 const get=(path,id=provider)=>request(h).get(path).set('Authorization','Bearer '+token(id));const post=(path,body,id=provider)=>request(h).post(path).set('Authorization','Bearer '+token(id)).send(body);
 const call=(method,path,tok,body)=>{let r=request(h)[method](path).set('Authorization','Bearer '+tok);return body===undefined?r:r.send(body);};
 // Build current canonical professional authority through the actual API.
 await owner.query("INSERT INTO auth.provider_registration_channels(user_id,provider_type,channel) VALUES($1,'pharmacist','panel')",[provider]);
 await owner.query("INSERT INTO user_profiles.pharmacists(user_id,first_name,last_name,license_number) VALUES($1,'SYNTHETIC','PHARMACIST',$2)",[provider,'CLINICAL-'+suffix]);
 await call('post','/admin/provider-reviews/policies',adminToken,{approval_reference:'SYNTHETIC CURRENT PRODUCT POLICIES — NOT LEGAL OR CLINICAL APPROVAL'}).expect(201);
 let a=await call('post','/provider-registration/me',token(provider),{}).expect(201).then(r=>r.body);
 const docs={};
 for(const[dimension,color]of[['identity','red'],['credential','blue']]){
   const bytes=await sharp({create:{width:120,height:80,channels:3,background:color}}).png().toBuffer();
   const r=await request(h).post('/provider-registration/me/documents/'+dimension).set('Authorization','Bearer '+token(provider)).set('If-Match',String(a.version)).attach('file',bytes,{filename:'synthetic.png',contentType:'image/png'}).expect(201);
   a.version=r.body.version;docs[dimension]=r.body.document.document_id;
 }
 const draft={first_name:'SYNTHETIC',last_name:'PHARMACIST',license_number:'CLINICAL-'+suffix,claims:[{dimension:'identity',value:'Synthetic identity',document_ids:[docs.identity]},{dimension:'credential',value:'Synthetic credential',document_ids:[docs.credential]},{dimension:'practice_location',value:'Synthetic private location',document_ids:[]}]};
 a=await call('patch','/provider-registration/me',token(provider),{expected_version:a.version,draft}).expect(200).then(r=>r.body);
 a=await call('post','/provider-registration/me/submit',token(provider),{expected_version:a.version}).expect(201).then(r=>r.body);
 const decisionPath=`/admin/provider-reviews/${a.application_id}/decisions`;
 a=await call('post',decisionPath,adminToken,{expected_version:a.version,state:'UNDER_REVIEW',reason:'Synthetic review start',evidence_source:'Synthetic private evidence'}).expect(201).then(r=>r.body);
 const detailBefore=await call('get',decisionPath.replace('/decisions',''),adminToken,undefined).expect(200).then(r=>r.body);
 const validFrom=new Date(Date.now()-86400000).toISOString();
 const decisions=detailBefore.claims.map(c=>({claim_id:c.claim_id,expected_version:c.version,status:c.dimension==='practice_location'?'self_declared':'verified',...(c.dimension==='practice_location'?{}:{valid_from:validFrom})}));
 await call('post',decisionPath,adminToken,{expected_version:a.version,state:'APPROVED',reason:'Synthetic independent approval',evidence_source:'Synthetic evidence inspected',claim_decisions:decisions}).expect(201);
 const requirement=await call('post','/admin/provider-services/requirements',adminToken,{expected_version:0,service_type_id:stId,provider_type:'pharmacist',description:'Synthetic clinical requirement',required_entry_ids:[],consultation_mode:'synthetic-only',prerequisites:[],safety_reference:'SYNTHETIC SAFETY ONLY',source_reference:'SYNTHETIC TEST — NOT OFFICIAL',status:'active',reason:'Synthetic attributed requirement'}).expect(201).then(r=>r.body);
 const approvedDetail=await call('get',`/admin/provider-reviews/${a.application_id}`,adminToken,undefined).expect(200).then(r=>r.body);
 const verifiedClaims=approvedDetail.claims.filter(c=>c.status==='verified').map(c=>c.claim_id);
 await call('post',`/admin/provider-services/authorizations/${a.application_id}`,adminToken,{expected_version:0,service_type_id:stId,requirement_version:requirement.version,status:'authorized',claim_ids:verifiedClaims,reason:'Synthetic linked service grant without invented expiry'}).expect(201);
 assert.equal((await owner.query('SELECT user_profiles.provider_is_eligible($1,$2) allowed',[provider,stId]))[0].allowed,true);
 pass('clinical consent scenario uses current canonical identity, credential, product policy, requirement and service authorization under real PG');
 const detail=`/pharmacist-services/cases/${c.case_id}`,messages=detail+'/messages';
 previous=await owner.getRepository(ServicePolicy).find({where:{domain:'pharmacist_services',key:'consent',active:true}});
 for(const p of previous)await owner.getRepository(ServicePolicy).update(p.policy_id,{active:false});
 const [{version}]=await owner.query("SELECT COALESCE(max(version),0)+1 version FROM service_case.service_policies WHERE domain='pharmacist_services' AND key='consent'");
 const config={policy_version:`TEST-${suffix}`,clinical_operation_scopes:{question:'synthetic_question_scope',messages:'case_messaging',attachments:'synthetic_attachment_scope'},approved_purposes:{synthetic_test:{text_version:'synthetic_text_v1',scopes:['synthetic_question_scope','case_messaging','synthetic_attachment_scope']}}};
 newPolicy=await owner.getRepository(ServicePolicy).save({domain:'pharmacist_services',key:'consent',version,config,active:true,approval_status:'engineering_validated',validation_status:'validated'});
 const denied=async(path)=>{const r=await get(path).expect(403);assert.ok(!JSON.stringify(r.body).includes('SYNTHETIC_PRIVATE'));};
 await denied(detail);await denied(messages);await post(messages,{content:'must not write'}).expect(403);pass('assigned provider without case consent cannot read question/messages or write messages');
 const consent=await owner.getRepository(CaseConsent).save({case_id:c.case_id,patient_user_id:patient,purpose:'synthetic_test',scopes:config.approved_purposes.synthetic_test.scopes,policy_version:config.policy_version,status:'granted',granted_at:new Date(Date.now()-1000),expires_at:new Date(Date.now()+600000),consent_text_version:'synthetic_text_v1',approved_purpose_version:config.policy_version,approval_status:'engineering_validated'});
 await get(detail).expect(200).expect(r=>assert.equal(r.body.question,'SYNTHETIC_PRIVATE_QUESTION'));
 await get(messages).expect(200).expect(r=>assert.equal(r.body.items[0].content,'SYNTHETIC_PRIVATE_MESSAGE'));
 await post(messages,{content:'SYNTHETIC_PROVIDER_REPLY'}).expect(200);pass('explicit synthetic operation-scoped consent enables question/message reads and message write');
 await get(detail,other).expect(403);pass('case consent does not authorize an unassigned professional');
 const [current]=await owner.query('SELECT * FROM service_case.service_cases WHERE case_id=$1',[c.case_id]);const actor={sub:provider,user_id:provider,role:'pharmacist'};
 await rls.withService('pharmacist-ops',m=>access.requireClinicalAccess(m,actor,current,'attachments'));pass('attachment consent boundary checks actual current grant under real PG context (not file delivery proof)');
 await owner.getRepository(CaseConsent).update(consent.consent_id,{status:'withdrawn',revoked_at:new Date(),revoked_by:patient});
 await denied(detail);await denied(messages);await post(messages,{content:'must not write after revoke'}).expect(403);
 await assert.rejects(rls.withService('pharmacist-ops',m=>access.requireClinicalAccess(m,actor,current,'attachments')),/CURRENT_CASE_SCOPED_CONSENT_REQUIRED/);pass('same existing JWT loses all tested clinical paths immediately on consent withdrawal');
 assert.equal((await owner.query('SELECT count(*)::int n FROM service_case.messages WHERE case_id=$1',[c.case_id]))[0].n,2);
 await owner.getRepository(CaseConsent).update(consent.consent_id,{status:'granted',revoked_at:null,revoked_by:null,expires_at:new Date(Date.now()-100)});await denied(detail);pass('expired consent denies clinical disclosure');
 await owner.getRepository(CaseConsent).update(consent.consent_id,{expires_at:new Date(Date.now()+600000),policy_version:'obsolete'});await denied(messages);pass('obsolete policy version is not current case consent');
 await owner.getRepository(CaseConsent).update(consent.consent_id,{policy_version:config.policy_version,scopes:['synthetic_question_scope']});await get(detail).expect(200);await denied(messages);pass('question consent cannot be reused for messages');
 await owner.getRepository(ServicePolicy).update(newPolicy.policy_id,{config:{...config,clinical_operation_scopes:{}}});await denied(detail);pass('missing approved operation mapping fails closed without invented legal scope');
 await owner.getRepository(ServicePolicy).update(newPolicy.policy_id,{config});
 const lock=owner.createQueryRunner();await lock.startTransaction();try{
   await lock.query("UPDATE service_case.case_consents SET status='withdrawn',revoked_at=now(),revoked_by=$2 WHERE consent_id=$1",[consent.consent_id,patient]);
   const [{pid}]=await lock.query('SELECT pg_backend_pid() pid');let completed=false;const pending=get(detail).then(r=>{completed=true;return r;});
   const until=Date.now()+5000;let observed=false;while(Date.now()<until){if((await owner.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) blocked',[pid]))[0].blocked){observed=true;break;}await new Promise(r=>setTimeout(r,20));}
   assert.equal(observed,true);assert.equal(completed,false);await lock.commitTransaction();assert.equal((await pending).status,403);pass('real PG revoke-wins row-lock race blocks in-flight stale clinical read then denies');
 }finally{if(lock.isTransactionActive)await lock.rollbackTransaction();await lock.release();}
 // Case reassignment must be read after waiting for the current case lock.
 await owner.getRepository(CaseConsent).update(consent.consent_id,{status:'granted',revoked_at:null,revoked_by:null,expires_at:new Date(Date.now()+600000)});
 const reassignment=owner.createQueryRunner();await reassignment.startTransaction();
 try {
  await reassignment.query('UPDATE service_case.service_cases SET assigned_provider_user_id=$2 WHERE case_id=$1',[c.case_id,other]);
  const [{pid}]=await reassignment.query('SELECT pg_backend_pid() pid');const pending=get(detail).then(r=>r);
  let observed=false;const until=Date.now()+5000;while(Date.now()<until){if((await owner.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) blocked',[pid]))[0].blocked){observed=true;break;}await new Promise(r=>setTimeout(r,20));}
  assert.equal(observed,true);await reassignment.commitTransaction();assert.equal((await pending).status,403);
  pass('reassignment-wins case lock denies stale formerly assigned provider');
 }finally{if(reassignment.isTransactionActive)await reassignment.rollbackTransaction();await reassignment.release();}
 await owner.query('UPDATE service_case.service_cases SET assigned_provider_user_id=$2 WHERE case_id=$1',[c.case_id,provider]);
 // Expiry is wall-clock current after a consent lock wait, not txn-start time.
 const expiry=owner.createQueryRunner();await expiry.startTransaction();
 try {
  await expiry.query("UPDATE service_case.case_consents SET expires_at=clock_timestamp()+interval '600 milliseconds' WHERE consent_id=$1",[consent.consent_id]);
  const [{pid}]=await expiry.query('SELECT pg_backend_pid() pid');const pending=get(detail).then(r=>r);
  let observed=false;const until=Date.now()+5000;while(Date.now()<until){if((await owner.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) blocked',[pid]))[0].blocked){observed=true;break;}await new Promise(r=>setTimeout(r,20));}
  assert.equal(observed,true);await new Promise(r=>setTimeout(r,700));await expiry.commitTransaction();assert.equal((await pending).status,403);
  pass('consent expiry during observed PG lock wait denies stale clinical read');
 }finally{if(expiry.isTransactionActive)await expiry.rollbackTransaction();await expiry.release();}
 await owner.getRepository(CaseConsent).update(consent.consent_id,{status:'withdrawn',revoked_at:new Date(),revoked_by:patient});
 await get(`/service-cases/${c.case_id}`,patient).expect(200).expect(r=>assert.equal(r.body.question,'SYNTHETIC_PRIVATE_QUESTION'));pass('patient own private case remains available after withdrawing provider consent');
 // F-002 comprehensive case-scoped sidepath sweep from the real router.
 const inventory=JSON.parse(fs.readFileSync('/home/user/yara-care-phase-0/final-closure-2026-11-09/evidence/route-inventory.json','utf8'));
 const allCodes=new Set(inventory.routes.flatMap(r=>r.permissions||[]));
 for(const code of allCodes){await owner.query('INSERT INTO auth.permissions(code,description) VALUES($1,$1) ON CONFLICT(code) DO NOTHING',[code]);await owner.query("INSERT INTO auth.role_permissions(role,permission_id) SELECT 'pharmacist',permission_id FROM auth.permissions WHERE code=$1 ON CONFLICT DO NOTHING",[code]);}
 const caseRoutes=inventory.routes.filter(r=>(r.guards||[]).includes('CaseConsentGuard'));
 const instantiate=(route)=>{
   let path=route.path.replace(/\/:([A-Za-z_][A-Za-z0-9_]*)/g,(_,name)=>{
     if(name==='caseId')return '/'+c.case_id;
     if(name==='id'&&/^(\/service-cases|\/pharmacist-services\/cases|\/consultation-lifecycle\/(provider|patient)\/cases)/.test(route.path))return '/'+c.case_id;
     if(name==='dimension')return '/identity';
     if(name==='slot')return '/avatar';
     return '/'+randomUUID();
   });
   if(!/:(?:id|caseId)\b/.test(route.path))path+=(path.includes('?')?'&':'?')+'caseId='+c.case_id;
   return path;
 };
 const sidepathCall=(route)=>{
   const method=String(route.method).toLowerCase();
   let r=request(h)[method](instantiate(route)).set('Authorization','Bearer '+token(provider));
   if(method!=='get'&&method!=='delete')r=r.send({});
   return r;
 };
 await owner.getRepository(CaseConsent).update(consent.consent_id,{status:'granted',revoked_at:null,revoked_by:null,expires_at:new Date(Date.now()+600000),policy_version:config.policy_version,scopes:config.approved_purposes.synthetic_test.scopes});
 const allowedClinicalContent=[
   /^\/pharmacist-services\/cases\/:id$/,
   /^\/service-cases\/:id$/,
   /\/messages$/,
   /\/attachments\/:attachmentId\/content$/,
   /\/health-records/,
 ];
 const positive=[];
 for(const route of caseRoutes){const r=await sidepathCall(route);positive.push({method:route.method,path:route.path,status:r.status});assert.notEqual(r.status,500,`500 on ${route.method} ${route.path}: ${r.text}`);
   if(!allowedClinicalContent.some(p=>p.test(route.path)))assert.ok(!JSON.stringify(r.body).includes('SYNTHETIC_PRIVATE'),`positive sidepath private leak ${route.path}`);}
 fs.writeFileSync('/home/user/yara-care-phase-0/final-closure-2026-11-09/evidence/clinical-sidepaths-positive.json',JSON.stringify({count:positive.length,results:positive},null,2)+'\n');
 pass(`F-002 positive sidepath sweep covered ${caseRoutes.length} real case-scoped routes with current consent; no 500 or private-content leak`);
 await owner.getRepository(CaseConsent).update(consent.consent_id,{status:'withdrawn',revoked_at:new Date(),revoked_by:patient});
 const negative=[];
 for(const route of caseRoutes){const r=await sidepathCall(route);negative.push({method:route.method,path:route.path,status:r.status});assert.equal(r.status,403,`${route.method} ${route.path} returned ${r.status}: ${r.text}`);assert.ok(!JSON.stringify(r.body).includes('SYNTHETIC_PRIVATE'),`revoked private leak ${route.path}`);}
 fs.writeFileSync('/home/user/yara-care-phase-0/final-closure-2026-11-09/evidence/clinical-sidepaths-negative.json',JSON.stringify({count:negative.length,results:negative},null,2)+'\n');
 pass(`F-002 revoked-consent sidepath sweep denies all ${caseRoutes.length} case-scoped routes without leaking clinical content`);
 await owner.query("UPDATE auth.users SET status='suspended' WHERE user_id=$1",[provider]);await get(detail).expect(401);pass('full-stack JWT revalidates current professional account status');
 const logs=JSON.stringify(await owner.query('SELECT payload FROM audit.medical_audit_log WHERE entity_id=$1 OR payload->>\'case_id\'=$1::text',[c.case_id]));assert.ok(!logs.includes('SYNTHETIC_PRIVATE'));pass('tested audit payloads contain no synthetic clinical text');
 console.log(JSON.stringify({status:'PASS',checks:checks.length,scope:'full AppModule/JWT/HTTP + selected clinical paths, not F002 complete',syntheticPoliciesOnly:true,labels:checks},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{
 if(owner?.isInitialized){if(newPolicy)await owner.getRepository(ServicePolicy).update(newPolicy.policy_id,{active:false});for(const p of previous)await owner.getRepository(ServicePolicy).update(p.policy_id,{active:true});}
 if(app)await app.close();if(owner?.isInitialized)await owner.destroy();
});
