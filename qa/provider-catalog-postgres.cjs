const assert=require('node:assert/strict');const {randomBytes,randomUUID}=require('node:crypto');
if(process.env.NODE_ENV!=='test'||process.env.DB_SYNCHRONIZE!=='false'||process.env.DB_HOST!=='127.0.0.1'||process.env.DB_PORT!=='55432'||process.env.DB_USERNAME!=='yara_completion_runtime'||process.env.DB_NAME!=='yara_care_test_completion')throw Error('Local disposable runtime only');
process.env.TS_NODE_TRANSPILE_ONLY='true';require('ts-node/register');require('tsconfig-paths/register');require('reflect-metadata');
for(const key of ['MEDICAL_DATA_KEY','JWT_ACCESS_SECRET','JWT_REFRESH_SECRET'])process.env[key]=randomBytes(32).toString('hex');
const {DataSource}=require('typeorm'),{Test}=require('@nestjs/testing'),{ValidationPipe}=require('@nestjs/common'),{JwtService}=require('@nestjs/jwt'),request=require('supertest');
const {dataSourceOptions}=require('../src/data-source'),{AppModule}=require('../src/app.module'),{User}=require('../src/entities/auth/user.entity');
const {ProviderReferenceHistory1799900002013:Migration}=require('../src/migrations/1799900002013-ProviderReferenceHistory');
let owner,app;const suffix=randomBytes(5).toString('hex'),checks=[];const pass=s=>{checks.push(s);console.log('PASS '+s);};
(async()=>{
 owner=await new DataSource({...dataSourceOptions,username:'user',migrations:[],logging:false,extra:{max:4,statement_timeout:10000}}).initialize();
 const q=owner.createQueryRunner();await q.connect();
 try {
  const exists=(await q.query("SELECT to_regclass('user_profiles.provider_reference_revisions') t"))[0].t;
  if(!exists){await q.startTransaction();await new Migration().up(q);await new Migration().down(q);await new Migration().up(q);await q.rollbackTransaction();assert.equal((await q.query("SELECT to_regclass('user_profiles.provider_reference_revisions') t"))[0].t,null);pass('2013 up/down/re-up/rollback without residue');
   await q.startTransaction();await new Migration().up(q);await q.query('INSERT INTO typeorm_migrations(timestamp,name) VALUES($1,$2)',[1799900002013,new Migration().name]);await q.commitTransaction();}
  await q.query('GRANT SELECT,INSERT,UPDATE,DELETE ON user_profiles.provider_reference_revisions TO yara_completion_runtime');
 }finally{if(q.isTransactionActive)await q.rollbackTransaction();await q.release();}
 const mod=await Test.createTestingModule({imports:[AppModule]}).compile();app=mod.createNestApplication({logger:false});app.useGlobalPipes(new ValidationPipe({whitelist:true,transform:true,forbidNonWhitelisted:true}));await app.init();
 const db=app.get(DataSource);assert.equal((await db.query('SELECT current_user u'))[0].u,'yara_completion_runtime');const [r]=await db.query("SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user");assert.equal(r.rolsuper,false);assert.equal(r.rolbypassrls,false);pass('actual AppModule HTTP uses nonowner NOBYPASSRLS runtime');
 const admin=randomUUID(),doctor=randomUUID();for(const[i,id,role]of [[0,admin,'admin'],[1,doctor,'doctor']])await owner.getRepository(User).insert({user_id:id,phone_number:`CAT${suffix}${i}`,role,status:'active'});
 const jwt=new JwtService({secret:process.env.JWT_ACCESS_SECRET});const auth=id=>'Bearer '+jwt.sign({sub:id,role:id===admin?'admin':'doctor'},{expiresIn:'15m'}),h=app.getHttpServer(),base='/admin/provider-catalog';
 const post=(body,id=admin)=>request(h).post(base).set('Authorization',auth(id)).send(body),patch=(id,body)=>request(h).patch(base+'/'+id).set('Authorization',auth(admin)).send(body),get=(path=base,id=admin)=>request(h).get(path).set('Authorization',auth(id));
 const draft={expected_version:0,kind:'specialty',key:'synthetic_'+suffix,provider_type:'doctor',label_fa:'آزمایشی — مرجع رسمی نیست',label_en:'SYNTHETIC TEST ONLY',parent_id:null,evidence_required:true,source_reference:'SYNTHETIC TEST — NOT AN OFFICIAL CATALOG DEFINITION',status:'draft',reason:'Synthetic catalog maintenance test'};
 await request(h).get(base).expect(401);await post(draft,doctor).expect(403);pass('anonymous and professional role cannot maintain catalog');
 const a=(await post(draft).expect(201)).body;assert.equal(a.version,1);assert.equal(a.status,'draft');await get().expect(200).expect(x=>assert.ok(x.body.items.some(i=>i.entry_id===a.entry_id)));pass('source-attributed private draft is persisted and listed without activation');
 await post(draft).expect(409);await patch(a.entry_id,{...draft,expected_version:1,status:'active'}).expect(400);await post({...draft,key:'empty_'+suffix,label_fa:' '}).expect(400);pass('duplicate key, unsupported activation and whitespace label are rejected');
 const responses=await Promise.all([patch(a.entry_id,{...draft,expected_version:1,label_fa:'ویرایش مصنوعی یک'}),patch(a.entry_id,{...draft,expected_version:1,label_fa:'ویرایش مصنوعی دو'})]);assert.deepEqual(responses.map(x=>x.status).sort(),[200,409]);pass('concurrent same-version catalog edits commit exactly one winner');
 await patch(a.entry_id,{...draft,expected_version:2,key:'identity_tampering'}).expect(409);await post({...draft,key:'bad_parent_'+suffix,kind:'qualification',parent_id:a.entry_id}).expect(400);await post({...draft,key:'orphan_'+suffix,kind:'subspecialty'}).expect(400);pass('catalog identity and parent-type/provider hierarchy are enforced');
 const child=(await post({...draft,key:'child_'+suffix,kind:'subspecialty',parent_id:a.entry_id}).expect(201)).body;assert.equal(child.parent_id,a.entry_id);
 const deactivated=(await patch(a.entry_id,{...draft,expected_version:2,status:'inactive'}).expect(200)).body;assert.equal(deactivated.version,3);
 const detail=(await get(base+'/'+a.entry_id).expect(200)).body;assert.deepEqual(detail.history.map(x=>x.version),[3,2,1]);assert.ok(detail.history.every(x=>x.changed_by===admin&&x.reason===draft.reason));await get(base+'/'+a.entry_id,doctor).expect(403);pass('deactivation and immutable source/reason/actor/version history use actual server state');
 await assert.rejects(owner.query('UPDATE user_profiles.provider_reference_revisions SET reason=$2 WHERE reference_id=$1',[a.entry_id,'tampered']),/IMMUTABLE_PROVIDER_EVIDENCE/);await assert.rejects(owner.query('UPDATE user_profiles.provider_catalog SET label_fa=$2 WHERE entry_id=$1',[a.entry_id,'tampered']),/REFERENCE_VERSION_REQUIRED/);pass('database independently rejects history tampering and non-CAS catalog updates');
 const [{n}]=await owner.query("SELECT count(*)::int n FROM audit.medical_audit_log WHERE entity_id=$1 AND action='provider.catalog_saved'",[a.entry_id]);assert.equal(n,3);pass('each committed catalog revision has canonical audit in its transaction');
 const fault='catalog_fault_'+suffix;
 try {
  await owner.query(`CREATE FUNCTION user_profiles.${fault}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.reason='SYNTHETIC_ROLLBACK_${suffix}' THEN RAISE EXCEPTION 'SYNTHETIC_HISTORY_FAILURE'; END IF; RETURN NEW; END $$`);
  await owner.query(`CREATE TRIGGER ${fault} BEFORE INSERT ON user_profiles.provider_reference_revisions FOR EACH ROW EXECUTE FUNCTION user_profiles.${fault}()`);
  await post({...draft,key:'rollback_'+suffix,reason:'SYNTHETIC_ROLLBACK_'+suffix}).expect(500);
  assert.equal((await owner.query('SELECT count(*)::int n FROM user_profiles.provider_catalog WHERE key=$1',['rollback_'+suffix]))[0].n,0);
  assert.equal((await owner.query('SELECT count(*)::int n FROM user_profiles.provider_reference_revisions WHERE reason=$1',['SYNTHETIC_ROLLBACK_'+suffix]))[0].n,0);
  pass('real history-write failure rolls back the catalog mutation and leaves no half-version');
 }finally{await owner.query(`DROP TRIGGER IF EXISTS ${fault} ON user_profiles.provider_reference_revisions`);await owner.query(`DROP FUNCTION IF EXISTS user_profiles.${fault}()`);}
 await owner.query("UPDATE auth.users SET status='suspended' WHERE user_id=$1",[admin]);await get().expect(401);await patch(a.entry_id,{...draft,expected_version:3}).expect(401);pass('existing JWT loses catalog read/write on current account suspension');
 console.log(JSON.stringify({status:'PASS',checks:checks.length,scope:'AppModule/JWT/HTTP/real PG catalog foundation, not Phase1 full acceptance',syntheticOnly:true,labels:checks},null,2));
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{if(app)await app.close();if(owner?.isInitialized)await owner.destroy();});
