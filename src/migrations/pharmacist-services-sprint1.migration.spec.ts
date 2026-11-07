import { readFileSync } from 'fs';
import { join } from 'path';

import { MIGRATION_FILES } from '../data-source';
import { RLS_SERVICE_CONTEXTS } from '../modules/security/services/rls-context.service';

const first = readFileSync(
  join(__dirname, '1799900002000-PharmacistServicesSprint1.ts'),
  'utf8',
);
const hardening = readFileSync(
  join(__dirname, '1799900002001-PharmacistServicesHardening.ts'),
  'utf8',
);
const independent = readFileSync(
  join(__dirname, '1799900002002-PharmacistIndependentHardening.ts'),
  'utf8',
);
const independentUp = independent.slice(
  0,
  independent.indexOf('public async down'),
);
const firstUp = first.slice(0, first.indexOf('public async down'));
const hardeningUp = hardening.slice(0, hardening.indexOf('public async down'));

describe('Pharmacist Services migrations (static + runtime-backed contract)', () => {
  it('registers both migrations in order after the previous one', () => {
    const names = MIGRATION_FILES.map(
      (file) => file.split('/').pop() as string,
    );
    const prev = names.findIndex((name) => name.startsWith('1799900001000'));
    const a = names.findIndex((name) => name.startsWith('1799900002000'));
    const b = names.findIndex((name) => name.startsWith('1799900002001'));
    const c = names.findIndex((name) => name.startsWith('1799900002002'));
    expect(prev).toBeGreaterThanOrEqual(0);
    expect(a).toBeGreaterThan(prev);
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
    expect(names[c - 1] < names[c]).toBe(true);
  });

  it('keeps the original migration additive', () => {
    expect(firstUp).toContain('CREATE SCHEMA IF NOT EXISTS service_case');
    expect(firstUp).toContain(
      'CREATE SCHEMA IF NOT EXISTS pharmacist_services',
    );
    expect(firstUp).not.toMatch(/DROP TABLE/i);
    expect(firstUp).not.toMatch(/DELETE FROM/i);
    expect(firstUp).not.toMatch(/TRUNCATE/i);
    expect(firstUp).toContain('INSERT INTO service_case.service_types');
    expect(firstUp).not.toMatch(/INSERT INTO service_case\.pricing_configs/i);
    expect(firstUp).not.toMatch(/INSERT INTO service_case\.service_policies/i);
  });

  it('keeps the hardening migration additive in up()', () => {
    expect(hardeningUp).not.toMatch(/DROP TABLE/i);
    expect(hardeningUp).not.toMatch(/DELETE FROM/i);
    expect(hardeningUp).not.toMatch(/TRUNCATE/i);
    expect(hardeningUp).toContain('ALTER TABLE service_case.service_policies');
    expect(hardeningUp).toContain('CREATE TABLE service_case.financial_events');
    expect(hardeningUp).toContain(
      'CREATE TABLE service_case.gateway_callbacks',
    );
    expect(hardeningUp).toContain(
      'CREATE TABLE service_case.attachment_scan_jobs',
    );
    expect(hardeningUp).toContain(
      'CREATE TABLE service_case.case_consent_events',
    );
    expect(hardeningUp).toContain(
      'CREATE TABLE service_case.operational_metric_counters',
    );
    expect(hardeningUp).not.toMatch(
      /INSERT INTO service_case\.service_policies/i,
    );
    expect(hardeningUp).not.toMatch(
      /INSERT INTO service_case\.pricing_configs/i,
    );
  });

  it('declares integrity, lifecycle and RLS v2 contracts', () => {
    for (const token of [
      'CHK_payments_status',
      'CHK_payments_refunded',
      'CHK_refunds_status',
      'CHK_attachments_scan_state',
      'UQ_gateway_callback_payload',
      'UQ_financial_events_seq',
      'UQ_attachment_scan_jobs_active',
      'IX_outbox_events_case_order',
      'service_cases_actor_v2',
      'app.rls_actor_role',
      'app.rls_permissions',
      'pharmacist-ops',
      'FORCE ROW LEVEL SECURITY',
      'provider_v2',
    ]) {
      expect(hardeningUp).toContain(token);
    }
    expect(RLS_SERVICE_CONTEXTS).toContain('pharmacist-ops');
  });

  it('keeps the independent hardening migration additive and reversible', () => {
    expect(independentUp).toContain('ADD COLUMN IF NOT EXISTS approval_status');
    expect(independentUp).toContain(
      'CREATE TABLE service_case.capability_denials',
    );
    expect(independentUp).toContain('FORCE ROW LEVEL SECURITY');
    expect(independentUp).not.toMatch(
      /INSERT INTO service_case\.pricing_configs/i,
    );
    expect(independentUp).not.toMatch(
      /INSERT INTO service_case\.service_policies/i,
    );
    expect(independent).toContain('public async down');
    expect(independent).toContain(
      'DROP TABLE IF EXISTS service_case.capability_denials',
    );
  });

  it('has explicit reversibility for the hardening migration only', () => {
    expect(hardening).toContain('public async down');
    expect(hardening).toContain(
      'DROP TABLE IF EXISTS service_case.financial_events',
    );
    expect(hardening).toContain(
      'DROP TABLE IF EXISTS service_case.attachment_scan_jobs',
    );
    expect(hardening).toContain('DROP POLICY IF EXISTS');
    expect(hardening).toContain('DISABLE ROW LEVEL SECURITY');
    expect(hardening).toContain('service_cases_actor_v1');
  });

  it('contains no secret and no fake product value', () => {
    const all = first + hardening;
    expect(all).not.toMatch(
      /ghp_|github_pat_|BEGIN PRIVATE KEY|password\s*[:=]/i,
    );
    expect(all).not.toContain('250000');
    expect(all).not.toContain('Asia/Tehran');
    expect(all).not.toContain('متن تاییدشده');
  });

  it('ships the real PostgreSQL runtime evidence artifact', () => {
    const evidence = readFileSync(
      join(
        __dirname,
        '..',
        '..',
        'qa',
        'pharmacist-services-runtime-evidence.json',
      ),
      'utf8',
    );
    expect(evidence).toContain('PostgreSQL 17.11');
    expect(evidence).toContain('"forced_rls_tables": 35');
    expect(evidence).toContain('"migrations": 73');
    expect(evidence).toContain('"capability_denials_forced_rls": true');
    expect(evidence).not.toContain('"error":');
  });
});
