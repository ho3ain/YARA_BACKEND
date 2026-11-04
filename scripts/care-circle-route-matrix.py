#!/usr/bin/env python3
"""Produce a conservative route inventory from runtime + controller metadata.

Run the guarded OpenAPI generator with ROUTE_INVENTORY_OUTPUT, then the
controller-inventory script. This script reports static declarations, not a
security proof. Only the explicitly listed evidence annotations have been
reviewed, and each remains OPEN until every requested gate is met.
"""
import csv
import json
import re
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parent.parent
EVIDENCE = ROOT / 'docs/audit/evidence'
DOC = ROOT / 'docs/audit/CARE-CIRCLE-ROUTE-AUTHORIZATION-MATRIX.md'
CSV = ROOT / 'docs/audit/CARE-CIRCLE-ROUTE-INVENTORY.csv'
controllers = json.loads((EVIDENCE / 'controller-route-metadata.json').read_text())
runtime = json.loads((EVIDENCE / 'runtime-route-registrations.json').read_text())
spec = yaml.safe_load((EVIDENCE / 'runtime-openapi-metadata.yaml').read_text())
http_methods = {'get', 'post', 'put', 'patch', 'delete', 'head', 'options'}

def normalize(path):
    return re.sub(r':([A-Za-z0-9_]+)', r'{\1}', path)

actual = {(r['method'], normalize(r['path'])): r['index'] for r in runtime if '{*path}' not in r['path']}
code = {(r['method'], r['path'], r['class'], r['handler']): r for r in controllers}
operations = []
for path, operations_in_path in spec['paths'].items():
    for method, op in operations_in_path.items():
        if method not in http_methods:
            continue
        controller, _, handler = op.get('operationId', '').partition('_')
        key = (method.upper(), path)
        controller_key = (*key, controller, handler)
        if key not in actual or controller_key not in code:
            raise RuntimeError(f'Runtime / metadata mismatch: {key} {controller_key}')
        operations.append((key, op, code[controller_key]))
if len(operations) != len(actual):
    raise RuntimeError(f'Unmatched runtime registrations: {len(operations)} != {len(actual)}')

# Exclusions are inventory-only, not assertions that unrelated security works.
review_tags = {
    'medication', 'medication-adherence', 'measurement', 'measurement-analytics',
    'activity', 'activity-analytics', 'symptoms', 'symptom-logs', 'symptom-analytics',
    'routine', 'reminder-core', 'reminder-core-admin', 'care-tasks', 'care-reports',
    'Connection', 'ConnectionRequest', 'relationship-consents', 'patient-profile',
    'caregiver-profile', 'progress', 'health', 'account', 'devices', 'notifications',
    'notifications-admin', 'notification', 'content', 'content-admin', 'prescription',
    'pharmacy-prescription', 'pharmacy', 'audit',
}

# These are partial evidence annotations, not a claim of comprehensive closure.
def e(subject, permission, consent, ownership, transaction, audit, idem, replay, coverage):
    return dict(subject=subject, permission=permission, consent=consent, ownership=ownership,
                transaction=transaction, audit=audit, idempotency=idem, replay=replay, coverage=coverage)
verified = {}
def put(methods, path, value):
    for method in methods.split():
        verified[(method, path)] = value

put('POST', '/measurement/plans', e('DTO patient_id → server resolver', 'edit_measurements', 'locked live Connection + consent', 'definition/unit checked', 'plan+reminder+occurrences+key', 'same transaction', 'optional actor/operation key+fingerprint', 'current access; 409 changed payload', 'HTTP/JWT/PG: revoke race, 3 retries, audit rollback'))
put('POST', '/medication/my/intake', e('query patient_id → server resolver', 'log_medications', 'locked live Connection + consent', 'medication/plan/occurrence ownership', 'intake+inventory+projection+key', 'same transaction', 'actor-scoped key+fingerprint', 'current access; adherence independently hidden', 'HTTP/JWT/PG: cross-subject, revoke race, retry, projection/audit rollback'))
put('POST', '/medication/my/inventory/{patientMedicationId}/events', e('query patient_id → server resolver', 'edit_medications', 'locked live Connection + consent', 'patient-medication rechecked in tx', 'inventory+ledger+refill reminder+audit', 'event_applied in transaction', 'required client_event_id; actor/payload match', 'current access; original event + current inventory; no repeated reminder', 'HTTP/JWT/PG: revoke race, 3 retries, conflict, reminder and audit rollback'))
put('POST', '/measurement/records', e('DTO patient_id → server resolver', 'log_measurements', 'locked live Connection + consent', 'definition/components scoped', 'record+key', 'same transaction', 'actor/endpoint-scoped key', 'current access; changed payload conflict', 'HTTP/JWT/PG: nested record, revoke race/replay'))
put('POST', '/activities/logs', e('DTO patient_id → server resolver', 'log_activities', 'locked live Connection + consent', 'plan subject checked', 'log+key; aggregation after commit', 'same transaction', 'keyed retry', 'consent withdrawal denies replay; aggregation repeats post-commit', 'HTTP/JWT/PG: cross-subject and withdrawal replay'))
put('POST', '/symptom-logs', e('DTO patient_id → server resolver', 'log_symptoms; mood additionally log_mood', 'locked live Connection + consent', 'plan subject checked before tx; race NOT VERIFIED', 'log+key', 'same transaction', 'keyed retry', 'current mood grant checked', 'HTTP/JWT/PG: symptom-only denial and mood replay'))
for method, path in [('GET','/care-reports/{patientId}/intakes'),('GET','/care-reports/{patientId}/adherence')]:
    p = 'view_reports' if path.endswith('intakes') else 'view_adherence'
    put(method, path, e('path patientId → server resolver', p, 'locked live Connection + consent', 'SQL joins subject patient_id', 'read+audit under relationship lock', 'care_report.viewed in tx; denial separately', 'not applicable: read', 'not applicable: read', 'HTTP/JWT/PG: independent grants, subject, revoke race'))
for path in ['/care-tasks','/care-tasks/{id}','/care-tasks/{id}/assign','/care-tasks/{id}/complete','/care-tasks/{id}/cancel']:
    for method in ['GET','POST','PUT']:
        if (method,path) not in actual: continue
        isread = method == 'GET'
        put(method, path, e('create/query patient_id or task.patient_id', 'manage_care_tasks', 'locked live Connection + consent', 'subject + occurrence + assignee as applicable', 'task row, key and audit transaction', 'task action in transaction', 'not applicable: read' if isread else 'optional key; encrypted snapshot for new keys', 'not applicable: read' if isread else 'current authorization; mismatched payload 409', 'HTTP/JWT/PG: read/revoke, update/assign/complete/cancel retries, audit rollback, deadlock retry'))
put('POST', '/care-tasks/{id}/confirm', e('task.patient_id → actual patient account', 'subject only', 'N/A for patient self', 'patient.user_id equals JWT actor', 'task row+key+audit transaction', 'patient_confirmed/rejected in tx', 'optional key; encrypted response snapshot', 'current patient ownership; 409 changed payload', 'HTTP/JWT/PG: caregiver denied; confirmation replay'))
put('GET PUT DELETE', '/relationship-consents/{id}', e('Connection target → actual patient account', 'subject only', 'relationship-specific policy/version/snapshot', 'Connection, patient and caregiver identities', 'PUT/DELETE transaction; GET separate reads', 'grant/withdraw in transaction', 'state idempotence for same grant/withdraw', 're-add needs new consent', 'HTTP/JWT/PG: scope/version/withdraw/re-add; partial'))
put('DELETE', '/connections/{id}', e('Connection target actor resolved server-side', 'relationship owner/authorized actor', 'withdrawn on revoke', 'Connection ID actor bound', 'lifecycle/projection/audit transaction', 'connection lifecycle audit', 'state semantics; no general key', 'revoked relationship denied', 'HTTP/JWT/PG: revoke, audit/projection failure rollback'))

stubs = {('GET','/medication/stats'), ('GET','/medication/pharmacy/analytics'), ('PATCH','/medication/pharmacy/inventory/{id}')}
rows = []
for key, op, item in sorted(operations, key=lambda value:(value[0][1],value[0][0])):
    method, path = key
    tags = op.get('tags', [])
    within = bool(review_tags.intersection(tags))
    decorators = item['classDecorators'] + item['methodDecorators']
    guards = '; '.join(d for d in decorators if d.startswith(('UseGuards(', 'Roles(', 'Permissions('))) or 'no local guard declaration; investigate global/service'
    actor = 'AuthUser (JWT identity when guard succeeds)' if '@AuthUser(' in item['text'] or '@AuthUser()' in item['text'] else 'not established from controller declaration'
    grants = sorted({m.lower() for m in re.findall(r'CaregiverPermission\.([A-Z_]+)', item['text'])})
    fallback = e('service / requested subject: NOT VERIFIED', ', '.join(grants) if grants else 'service / NOT VERIFIED',
                 'NOT VERIFIED at write/read point', 'service / NOT VERIFIED', 'NOT VERIFIED', 'NOT VERIFIED',
                 'no global guarantee; NOT VERIFIED' if method not in ('GET','HEAD','OPTIONS') else 'N/A read',
                 'NOT VERIFIED' if method not in ('GET','HEAD','OPTIONS') else 'N/A read', 'no route-specific closure evidence')
    info = verified.get(key, fallback).copy()
    if key in stubs:
        info.update(subject='N/A: 501 stub', permission='role guard only; no domain execution', consent='N/A: 501 stub',
                    ownership='N/A: 501 stub', transaction='N/A: 501 stub', audit='N/A: 501 stub',
                    idempotency='N/A: 501 stub', replay='N/A: 501 stub', coverage='NOT IMPLEMENTED: controller explicitly throws HTTP 501')
    status = 'OPEN' if within else ''
    rows.append(dict(method=method, path=path, domain=','.join(tags), scope='Care Circle / dependency' if within else 'inventory only; not assessed',
                     actor=actor, guards=guards, subject=info['subject'], permission=info['permission'], consent=info['consent'],
                     ownership=info['ownership'], transaction=info['transaction'], audit=info['audit'],
                     idempotency=info['idempotency'], replay=info['replay'], coverage=info['coverage'], status=status,
                     source=f"{item['source']}::{item['class']}.{item['handler']}", runtime_order=actual[key]))
fields = list(rows[0])
CSV.parent.mkdir(parents=True, exist_ok=True)
with CSV.open('w', newline='', encoding='utf-8') as handle:
    writer = csv.DictWriter(handle, fieldnames=fields)
    writer.writeheader(); writer.writerows(rows)

lines = [
'# ماتریس route و مجوز Care Circle — موجودی اجرایی',
'',
'تاریخ: ۲۰۲۶-۱۱-۰۳. این ماتریس از Nest AppModule آغازشده روی PostgreSQL/Redis آزمایشی، Swagger metadata و AST کنترلر ساخته شده است. تطبیق method/path/handler برای **۳۷۴ عملیات** انجام شد؛ ۳۷۴ ثبت controller در Express با ۳۷۴ عملیات Swagger برابر بودند. الگوهای wildcard میدل‌ور در شمارش حذف شدند. این تطبیق به‌تنهایی اجرای guard، صحت سرویس، نبود route shadowing در همه شرایط یا امنیت تولید را ثابت نمی‌کند.',
'',
'ستون‌های کاملِ actor، guard، subject، permission، consent، ownership، transaction، audit، idempotency، replay، coverage و ترتیب ثبت در [CSV قابل فیلتر](CARE-CIRCLE-ROUTE-INVENTORY.csv) موجودند. متن `NOT VERIFIED` یعنی بررسی/اثبات کامل انجام نشده؛ `OPEN` حتی روی routeهای دارای تست جزئی، به معنی تکمیل‌نشدن همه معیارهاست. سه stub صریح 501 به‌عنوان `NOT IMPLEMENTED` و `OPEN` ثبت شده‌اند، نه به‌عنوان قابلیت موجود. سطرهای بیرون از دامنه صرفاً inventory هستند و وضعیت امنیتی‌شان ارزیابی نشده است.',
'',
'## جدول همه عملیات',
'',
'| روش | مسیر | دامنه | actor/guard اعلام‌شده | subject | permission | consent | ownership | transaction | audit | idempotency / replay | پوشش | وضعیت | منبع |',
'|---|---|---|---|---|---|---|---|---|---|---|---|---|---|'
]
def clean(v):
    return str(v).replace('|','/').replace('\n',' ').replace('`','')
for row in rows:
    values=[row['method'], f"`{row['path']}`", row['domain'], row['actor']+'; '+row['guards'], row['subject'], row['permission'], row['consent'], row['ownership'], row['transaction'], row['audit'], row['idempotency']+' / '+row['replay'], row['coverage'], row['status'] or 'inventory only', f"`{row['source']}`"]
    lines.append('| '+' | '.join(clean(v) if i not in (1,13) else v for i,v in enumerate(values))+' |')
DOC.write_text('\n'.join(lines)+'\n', encoding='utf-8')
print(f'{len(rows)} operations; {sum(1 for r in rows if r["scope"].startswith("Care"))} in dependency scope; CSV and matrix written')
