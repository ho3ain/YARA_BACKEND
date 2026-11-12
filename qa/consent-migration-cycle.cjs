const assert = require('node:assert/strict');
if(process.env.NODE_ENV!=='test'||process.env.DB_HOST!=='127.0.0.1'||process.env.DB_PORT!=='55432'||process.env.DB_USERNAME!=='user'||process.env.DB_NAME!=='yara_care_test_completion')throw Error('Local disposable DB only');
process.env.TS_NODE_TRANSPILE_ONLY='true';require('ts-node/register');require('tsconfig-paths/register');require('reflect-metadata');
const {DataSource}=require('typeorm');const {dataSourceOptions}=require('../src/data-source');
const {CaseProviderMutationRls1799900002011:M11}=require('../src/migrations/1799900002011-CaseProviderMutationRls');
const {ConsentPolicyApprovalCompatibility1799900002012:M12}=require('../src/migrations/1799900002012-ConsentPolicyApprovalCompatibility');
(async()=>{
 const db=await new DataSource({...dataSourceOptions,migrations:[],logging:false}).initialize();const q=db.createQueryRunner();await q.connect();
 try {
  await q.startTransaction();await new M11().down(q);await new M11().up(q);console.log('PASS revised 2011 down/up');
  await new M12().up(q);console.log('PASS 2012 up');
  const constraint=async()=> (await q.query("SELECT pg_get_constraintdef(oid) definition FROM pg_constraint WHERE conrelid='service_case.service_policies'::regclass AND conname='chk_service_policies_approval_status'"))[0].definition;
  assert.match(await constraint(),/legal_approved/);
  assert.equal((await q.query("SELECT count(*)::int n FROM service_case.service_policies WHERE approval_status='legal_approved'"))[0].n,0);console.log('PASS zero approvals created or backfilled');
  const [{policy_id}]=await q.query("INSERT INTO service_case.service_policies(domain,key,version,config,active,approval_status) VALUES('pharmacist_services','consent',2147483000,'{}',false,'awaiting_legal_approval') RETURNING policy_id");
  await assert.rejects(new M12().down(q),/EXPLICIT_ROLLBACK_RECONCILIATION/);console.log('PASS rollback refuses to erase later legal-status evidence');
  await q.query('DELETE FROM service_case.service_policies WHERE policy_id=$1',[policy_id]);
  await q.query('SAVEPOINT bad_status');
  await assert.rejects(q.query("INSERT INTO service_case.service_policies(domain,key,version,config,active,approval_status) VALUES('pharmacist_services','not_consent',2147483000,'{}',false,'legal_approved')"),/chk_service_policies_approval_status/);
  await q.query('ROLLBACK TO SAVEPOINT bad_status');console.log('PASS nonconsent product policy cannot use legal status');
  await new M12().down(q);assert.doesNotMatch(await constraint(),/legal_approved/);console.log('PASS 2012 down');
  await new M12().up(q);console.log('PASS 2012 re-up');await q.rollbackTransaction();assert.doesNotMatch(await constraint(),/legal_approved/);console.log('PASS rollback leaves original schema');
  await q.startTransaction();await new M11().down(q);await new M11().up(q);await new M12().up(q);
  await q.query('INSERT INTO typeorm_migrations(timestamp,name) VALUES($1,$2)',[1799900002012,new M12().name]);await q.commitTransaction();console.log('PASS revised 2011 + 2012 installed in synthetic local database only');
 } finally {if(q.isTransactionActive)await q.rollbackTransaction();await q.release();await db.destroy();}
})().catch(e=>{console.error(e);process.exitCode=1;});
