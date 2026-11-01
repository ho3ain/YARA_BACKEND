// Disposable PostgreSQL test of real dispatcher/claim/repositories with a fake
// provider. Does NOT send push, exercise outbox or prove delivery/retry.
require('reflect-metadata'); require('ts-node/register'); require('tsconfig-paths/register');
const assert=require('node:assert/strict'), {randomUUID}=require('node:crypto');
if(process.env.ALLOW_DISPOSABLE_DB!=='1'||process.env.DB_HOST!=='127.0.0.1'||process.env.DB_PORT!=='55432'||process.env.DB_NAME!=='yara_test')throw Error('Disposable local test DB required');
const ds=require('../src/data-source').default;
const {NotificationDispatcherService}=require('../src/modules/notification/services/notificationDispatcher.service');
const {NotificationClaimService}=require('../src/modules/notification/services/notificationClaim.service');
const {NotificationAttempt}=require('../src/entities/notification/notification-attempt.entity');
const {Notification}=require('../src/entities/notification/notification.entity');
(async()=>{await ds.initialize();const user=randomUUID(), ids=Array.from({length:6},()=>randomUUID());let sent=[],allow=true;
try{
 await ds.query('INSERT INTO auth.users(user_id,phone_number) VALUES($1,$2)',[user,'t'+user.slice(0,15)]);
 for(const id of ids) await ds.query("INSERT INTO notification.notifications(notification_id,user_id,channel) VALUES($1,$2,'push')",[id,user]);
 const attempts=ds.getRepository(NotificationAttempt), notifications=ds.getRepository(Notification);
 const provider={getName:()=> 'TEST',supportsDeliveryConfirmation:()=>false,send:async n=>{sent.push(n.notification_id);if(n.notification_id===ids[4]) await ds.query('UPDATE notification.notification_attempts SET claim_token=$1 WHERE notification_id=$2',[randomUUID(),ids[4]]);if(n.notification_id===ids[5]) throw Error('test provider failure');await new Promise(r=>setTimeout(r,100));return {status:n.notification_id===ids[2]?'DELIVERED':'ACCEPTED'};}};
 const service=new NotificationDispatcherService({allow:()=>allow},{incrementSent:()=>{},incrementFailed:()=>{}},new NotificationClaimService(attempts),provider,provider,provider,attempts,notifications);
 const a=await notifications.findOneByOrFail({notification_id:ids[0]}),b=await notifications.findOneByOrFail({notification_id:ids[1]}),c=await notifications.findOneByOrFail({notification_id:ids[2]});
 await Promise.all([...Array.from({length:12},()=>service.dispatchNotification(a)),service.dispatchNotification(b)]);
 assert.equal(sent.filter(id=>id===ids[0]).length,1); assert.equal(sent.filter(id=>id===ids[1]).length,1);
 const rows=await attempts.find({where:{user_id:user}});assert.equal(rows.length,2);
 await service.dispatchNotification(c);const cAttempt=await attempts.findOneByOrFail({notification_id:ids[2]});const cNotification=await notifications.findOneByOrFail({notification_id:ids[2]});
 assert.equal(cAttempt.status,'PROVIDER_ACCEPTED');assert.equal(cNotification.status,'sent');assert.equal(cNotification.delivered_at,null);
 const d=await notifications.findOneByOrFail({notification_id:ids[3]});allow=false;await assert.rejects(()=>service.dispatchNotification(d),/Rate limit/);assert.equal(await attempts.countBy({notification_id:ids[3]}),0);allow=true;await service.dispatchNotification(d);assert.equal(sent.filter(id=>id===ids[3]).length,1);
 const e=await notifications.findOneByOrFail({notification_id:ids[4]});await service.dispatchNotification(e);assert.equal((await notifications.findOneByOrFail({notification_id:ids[4]})).status,'pending');
 const f=await notifications.findOneByOrFail({notification_id:ids[5]});await service.dispatchNotification(f);assert.equal((await notifications.findOneByOrFail({notification_id:ids[5]})).status,'failed');assert.equal((await attempts.findOneByOrFail({notification_id:ids[5]})).status,'FAILED');
 console.log('PASS: real PostgreSQL dispatcher: 12 concurrent same-notification calls => one provider call/attempt; distinct same-user notification not suppressed; non-confirming provider cannot claim delivered; rate-limited call can retry; stale finalisation leaves notification unchanged; provider exception marked failed. Provider is fake.');
}finally{await ds.query('DELETE FROM notification.notification_attempts WHERE user_id=$1',[user]);await ds.query('DELETE FROM notification.notifications WHERE user_id=$1',[user]);await ds.query('DELETE FROM auth.users WHERE user_id=$1',[user]);await ds.destroy();}
})().catch(e=>{console.error(e);process.exitCode=1});
