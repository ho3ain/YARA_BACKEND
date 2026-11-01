// Actual occurrence service and PostgreSQL; access is stubbed, not Nest E2E.
require('reflect-metadata');require('ts-node/register');require('tsconfig-paths/register');
const assert=require('node:assert/strict'), {randomUUID}=require('node:crypto');
if(process.env.ALLOW_DISPOSABLE_DB!=='1'||process.env.DB_HOST!=='127.0.0.1'||process.env.DB_PORT!=='55432'||process.env.DB_NAME!=='yara_test')throw Error('Disposable local test DB required');
const ds=require('../src/data-source').default;
const {ReminderOccurrenceService}=require('../src/modules/reminder-core/services/reminderOccurrence.service');
const {ReminderOccurrence}=require('../src/entities/reminder/reminder-occurrence.entity');
const {Reminder}=require('../src/entities/reminder/reminder.entity');
(async()=>{await ds.initialize(); const user=randomUUID(),patient=randomUUID(),reminder=randomUUID(),occ=randomUUID();
try{
 await ds.query('INSERT INTO auth.users(user_id,phone_number) VALUES($1,$2)',[user,'t'+user.slice(0,15)]);
 await ds.query("INSERT INTO user_profiles.patients(patient_id,first_name,last_name) VALUES($1,'Test','Patient')",[patient]);
 await ds.query("INSERT INTO reminder.reminder(reminder_id,patient_id,entity_type,entity_id,schedule_config) VALUES($1,$2,'test',$3,'{}'::jsonb)",[reminder,patient,randomUUID()]);
 await ds.query("INSERT INTO reminder.reminder_occurrences(occurrence_id,reminder_id,patient_id,due_at,status) VALUES($1,$2,$3,now(),'due')",[occ,reminder,patient]);
 const actor={user_id:user,sub:user,role:'patient'};
 const access={resolvePatientForActor:async (a,p)=>{if(a.user_id!==user||p!==patient)throw Error('forbidden fixture');return {patient_id:p};}};
 const svc=new ReminderOccurrenceService(ds.getRepository(ReminderOccurrence),ds.getRepository(Reminder),access,ds);
 const results=await Promise.allSettled(Array.from({length:20},(_,i)=>svc.applyAction(actor,occ,i%2?'skipped':'completed')));
 const row=await ds.getRepository(ReminderOccurrence).findOneByOrFail({occurrence_id:occ});
 const succeeded=results.filter(r=>r.status==='fulfilled'); const failed=results.filter(r=>r.status==='rejected');
 assert(succeeded.length>0 && failed.length>0); assert(succeeded.every(r=>r.value.status===row.status)); assert(failed.every(r=>r.reason.status===409));
 const again=await svc.applyAction(actor,occ,row.status); assert.equal(again.status,row.status);
 await assert.rejects(()=>svc.updateOccurrenceForActor(actor,occ,{note:'late'}),e=>e.status===409);
 await assert.rejects(()=>svc.applyAction({...actor,user_id:randomUUID()},occ,row.status),/forbidden fixture/);
 console.log('PASS real PostgreSQL: 20 conflicting concurrent actions have one terminal state; same-action retry, stale update and access-stub denial tested.');
}finally{await ds.query('DELETE FROM reminder.reminder_occurrences WHERE occurrence_id=$1',[occ]);await ds.query('DELETE FROM reminder.reminder WHERE reminder_id=$1',[reminder]);await ds.query('DELETE FROM user_profiles.patients WHERE patient_id=$1',[patient]);await ds.query('DELETE FROM auth.users WHERE user_id=$1',[user]);await ds.destroy();}
})().catch(e=>{console.error(e);process.exitCode=1});
