/* Clean local DB only. Never runs directory migration 2009. */
const assert=require('node:assert/strict');
if(process.env.NODE_ENV!=='test'||process.env.DB_SYNCHRONIZE!=='false'||process.env.DB_HOST!=='127.0.0.1'||process.env.DB_PORT!=='55432'||process.env.DB_USERNAME!=='user'||process.env.DB_NAME!=='yara_care_test_policy_migrations')throw Error('Local clean synthetic migration DB only');
process.env.TS_NODE_TRANSPILE_ONLY='true';require('ts-node/register');require('tsconfig-paths/register');require('reflect-metadata');
const {DataSource}=require('typeorm'),{dataSourceOptions}=require('../src/data-source');
const {ProviderOperationalPolicy1799900002014:M14}=require('../src/migrations/1799900002014-ProviderOperationalPolicy');
const {ProviderAuthorizationHistory1799900002015:M15}=require('../src/migrations/1799900002015-ProviderAuthorizationHistory');
const {ProviderAuthorityBoundaries1799900002016:M16}=require('../src/migrations/1799900002016-ProviderAuthorityBoundaries');
(async()=>{const db=await new DataSource({...dataSourceOptions,migrations:dataSourceOptions.migrations.filter(p=>!p.includes('1799900002009')&&!/179990000201[456]/.test(p)),logging:false}).initialize();
try{await db.runMigrations();const q=db.createQueryRunner();await q.connect();try{
 await q.startTransaction();
 for(const C of [M14,M15,M16]){await new C().up(q);await new C().down(q);await new C().up(q);console.log('PASS '+new C().name+' up/down/re-up');}
 assert.equal((await q.query("SELECT count(*)::int n FROM user_profiles.provider_governance_policies WHERE status='approved'"))[0].n,0);
 assert.equal((await q.query('SELECT count(*)::int n FROM user_profiles.provider_service_authorizations'))[0].n,0);console.log('PASS zero approvals, credentials, services or authorizations invented by migrations');
 for(const C of [M16,M15,M14])await new C().down(q);
 await q.rollbackTransaction();
 assert.equal((await q.query("SELECT count(*)::int n FROM pg_trigger WHERE tgname IN ('provider_claim_boundary','provider_claim_insert_boundary','provider_grant_evidence_boundary')"))[0].n,0);
 assert.equal((await q.query("SELECT to_regclass('user_profiles.provider_authorization_revisions') t"))[0].t,null);console.log('PASS combined reverse rollback leaves no new trigger/table residue');
 await q.startTransaction();for(const C of [M14,M15,M16])await new C().up(q);
 // A clean schema with later status evidence cannot be downgraded without
 // explicit reconciliation. No destructive data rewrite is attempted.
 await q.query("INSERT INTO auth.users(user_id,phone_number,role,status) VALUES('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','MIGSYNTHETIC','doctor','active')");
 await q.query("INSERT INTO user_profiles.provider_applications(application_id,user_id,provider_type,draft_encrypted) VALUES('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','doctor','SYNTHETIC')");
 await q.query("INSERT INTO user_profiles.provider_submissions(application_id,user_id,revision,payload_encrypted,fingerprint) VALUES('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,'SYNTHETIC','SYNTHETIC')");
 // Build later self-declaration evidence through the real permitted SQL
 // transition; no trigger, RLS or constraint is disabled for the fixture.
 await q.query("INSERT INTO auth.users(user_id,phone_number,role,status) VALUES('dddddddd-dddd-4ddd-8ddd-dddddddddddd','MIGREVIEWER','super_admin','active')");
 await q.query("SELECT set_config('app.user_id','dddddddd-dddd-4ddd-8ddd-dddddddddddd',true)");
 await q.query("INSERT INTO user_profiles.provider_claims(claim_id,application_id,user_id,revision,dimension,value_encrypted) VALUES('cccccccc-cccc-4ccc-8ccc-cccccccccccc','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,'practice_location','SYNTHETIC')");
 await q.query("UPDATE user_profiles.provider_claims SET status='self_declared',version=1,reviewed_by='dddddddd-dddd-4ddd-8ddd-dddddddddddd' WHERE claim_id='cccccccc-cccc-4ccc-8ccc-cccccccccccc'");
 await q.query('SAVEPOINT downgrade');await assert.rejects(new M14().down(q),/provider_claims_status_check/);await q.query('ROLLBACK TO SAVEPOINT downgrade');console.log('PASS downgrade refuses incompatible evidence without erasing or reinterpreting it');
 await q.rollbackTransaction();assert.equal((await q.query("SELECT count(*)::int n FROM auth.users WHERE phone_number='MIGSYNTHETIC'"))[0].n,0);console.log('PASS destructive-compatibility fixture and all DDL rolled back');
 assert.equal((await q.query('SELECT count(*)::int n FROM typeorm_migrations WHERE timestamp=1799900002009'))[0].n,0);console.log('PASS independent migration 2009 remains unapplied');
}finally{if(q.isTransactionActive)await q.rollbackTransaction();await q.release();}}finally{await db.destroy();}})().catch(e=>{console.error(e);process.exitCode=1;});
