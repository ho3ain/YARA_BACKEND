// Real Redis/BullMQ producer + NotificationWorker transport; dispatcher is
// deliberately stubbed. This does NOT prove provider/outbox retry semantics.
require('reflect-metadata'); require('ts-node/register'); require('tsconfig-paths/register');
const assert=require('node:assert/strict'), {randomUUID}=require('node:crypto');
const {Queue,Worker}=require('bullmq');
const {NotificationProducerService}=require('../src/modules/notification/services/notificationProducer.service');
const {NotificationWorker}=require('../src/modules/notification/workers/notification.worker');
const {NOTIFICATION_QUEUE}=require('../src/modules/notification/queues/notification.queue');
if(process.env.ALLOW_DISPOSABLE_REDIS!=='1')throw Error('Disposable local Redis required');
(async()=>{
 const prefix='yara-test-'+randomUUID(), connection={host:'127.0.0.1',port:56379};
 const queue=new Queue(NOTIFICATION_QUEUE,{connection,prefix}); let calls=0;
 const adapter=new NotificationWorker({dispatchNotification:async()=>{if(++calls===1)throw Error('transient test failure');}}, {findOne:async()=>({notification_id:'fixture'})});
 const worker=new Worker(NOTIFICATION_QUEUE,job=>adapter.process(job),{connection,prefix});
 try {
  const done=new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('retry timeout')),25000);
   worker.on('completed',job=>{clearTimeout(timer);resolve(job);});worker.on('error',e=>{clearTimeout(timer);reject(e);});
  });
  await new NotificationProducerService(queue).enqueue('fixture'); const result=await done;
  assert.equal(calls,2);assert.equal(result.attemptsMade,2);
  console.log('PASS: real Redis BullMQ producer/worker retries a thrown dispatcher error and succeeds on attempt 2; dispatcher stubbed, no push provider.');
 } finally {await worker.close();await queue.obliterate({force:true});await queue.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
