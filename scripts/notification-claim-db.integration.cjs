// Real PostgreSQL claim service test; no provider call or push delivery.
require('reflect-metadata'); require('ts-node/register'); require('tsconfig-paths/register');
const assert=require('node:assert/strict'), {randomUUID}=require('node:crypto');
if(process.env.ALLOW_DISPOSABLE_DB!=='1'||process.env.DB_HOST!=='127.0.0.1'||process.env.DB_PORT!=='55432'||process.env.DB_NAME!=='yara_test')throw Error('Disposable local test DB required');
const ds=require('../src/data-source').default;
const {NotificationClaimService}=require('../src/modules/notification/services/notificationClaim.service');
const {NotificationAttempt}=require('../src/entities/notification/notification-attempt.entity');
(async()=>{await ds.initialize();const user=randomUUID(),notification=randomUUID(),attempt=randomUUID();
try{
 await ds.query('INSERT INTO auth.users(user_id,phone_number) VALUES($1,$2)',[user,'t'+user.slice(0,15)]);
 await ds.query("INSERT INTO notification.notifications(notification_id,user_id,channel) VALUES($1,$2,'push')",[notification,user]);
 await ds.query("INSERT INTO notification.notification_attempts(attempt_id,notification_id,user_id,channel,provider,status) VALUES($1,$2,$3,'PUSH','test','PROCESSING')",[attempt,notification,user]);
 const service=new NotificationClaimService(ds.getRepository(NotificationAttempt));
 const claims=await Promise.all(Array.from({length:20},()=>service.tryClaim(attempt)));const winners=claims.filter(Boolean);assert.equal(winners.length,1);
 const first=winners[0];assert.equal(await service.startProcessing(attempt,first),true);assert.equal(await service.tryClaim(attempt),null);
 await ds.query("UPDATE notification.notification_attempts SET claim_expires_at=NOW()-INTERVAL '1 second' WHERE attempt_id=$1",[attempt]);
 const second=await service.tryClaim(attempt);assert(second && second!==first);
 assert.equal(await service.finalise(attempt,first,'PROVIDER_ACCEPTED',{latency_ms:1}),false);
 assert.equal(await service.startProcessing(attempt,second),true);
 assert.equal(await service.finalise(attempt,second,'PROVIDER_ACCEPTED',{latency_ms:1}),true);
 assert.equal(await service.tryClaim(attempt),null);
 console.log('PASS: 20 real PostgreSQL concurrent claims produce one winner; active processing cannot be reclaimed; expired claim recovers; old token rejected; terminal attempt not reclaimed. No provider used.');
}finally{await ds.query('DELETE FROM notification.notification_attempts WHERE attempt_id=$1',[attempt]);await ds.query('DELETE FROM notification.notifications WHERE notification_id=$1',[notification]);await ds.query('DELETE FROM auth.users WHERE user_id=$1',[user]);await ds.destroy();}
})().catch(e=>{console.error(e);process.exitCode=1});
