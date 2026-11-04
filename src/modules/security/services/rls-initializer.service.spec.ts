import { DataSource } from 'typeorm';
import {
  PATIENT_RECORD_PHASE2_POLICY_NAMES,
  PATIENT_RECORD_PHASE2_TABLES,
} from '../../../migrations/1799700000000-PatientRecordRlsPhase2';
import { RLS_MEASUREMENT_SERVICE_POLICY_NAMES } from '../../../migrations/1799800000000-RlsLeastPrivilegeContexts';
import { RlsInitializerService } from './rls-initializer.service';

type QueryResult = unknown;

function fakeDataSource(answers: QueryResult[]): {
  dataSource: DataSource;
  calls: string[];
} {
  const calls: string[] = [];
  let index = 0;
  const query = jest.fn((sql: string) => {
    calls.push(String(sql));
    const answer = answers[index];
    index += 1;
    if (answer === undefined)
      throw new Error(`unexpected query: ${String(sql).slice(0, 60)}`);
    return typeof answer === 'function'
      ? (answer as () => QueryResult)()
      : answer;
  });
  return { dataSource: { query } as unknown as DataSource, calls };
}

const privileged = [{ privileged: true, owns: true, missing: false }];
const restrictedRole = [{ privileged: false, owns: false, missing: false }];
const policyRows = [
  { policyname: 'measurement_patient_all_v3' },
  { policyname: 'measurement_caregiver_read_v3' },
  { policyname: 'measurement_caregiver_insert_v3' },
  { policyname: 'measurement_component_read_v3' },
  { policyname: 'measurement_component_patient_write_v3' },
  { policyname: 'measurement_component_caregiver_insert_v3' },
  { policyname: 'patient_medication_patient_all_v1' },
  { policyname: 'patient_medication_caregiver_read_v1' },
  { policyname: 'patient_medication_caregiver_write_v1' },
  { policyname: 'patient_medication_service_read_v1' },
  ...PATIENT_RECORD_PHASE2_POLICY_NAMES.map((policyname) => ({ policyname })),
  ...RLS_MEASUREMENT_SERVICE_POLICY_NAMES.map((policyname) => ({ policyname })),
];
const bothProtected = [
  {
    relname: 'measurement.records',
    relrowsecurity: true,
    relforcerowsecurity: true,
  },
  {
    relname: 'measurement.record_components',
    relrowsecurity: true,
    relforcerowsecurity: true,
  },
  {
    relname: 'medication.patient_medications',
    relrowsecurity: true,
    relforcerowsecurity: true,
  },
  ...[
    ...PATIENT_RECORD_PHASE2_TABLES,
    'communication.chat_conversations',
    'communication.conversation_participants',
    'communication.chat_messages',
  ].map((relname) => ({
    relname,
    relrowsecurity: true,
    relforcerowsecurity: true,
  })),
];

describe('Measurement RLS policy contract', () => {
  it('installs the canonical policies and states that an owner role bypasses RLS', async () => {
    const { dataSource, calls } = fakeDataSource([privileged, []]);
    const service = new RlsInitializerService(dataSource);

    await service.onModuleInit();
    expect(calls).toHaveLength(2);
    const sql = String(calls[1]);
    expect(sql).toContain('measurement_patient_all_v3');
    expect(sql).toContain('measurement_caregiver_read_v3');
    expect(sql).toContain('public.connections connection');
    expect(sql).toContain('user_profiles.relationship_consents consent');
    expect(sql).toContain("connection.status = 'active'");
    expect(sql).toContain('connection.revoked_at IS NULL');
    expect(sql).toContain('connection.expires_at > now()');
    expect(sql).toContain("consent.status = 'granted'");
    expect(sql).toContain("'view_measurements'");
    expect(sql).toContain("'log_measurements'");
    expect(sql).not.toContain('FROM user_profiles.patient_caregivers');
    expect(sql).toContain(
      'measurement_caregiver_insert_v3 ON measurement.records FOR INSERT',
    );
    expect(sql).not.toContain(
      'measurement_caregiver_write_v3 ON measurement.records FOR ALL',
    );
    expect(sql).toContain('measurement.record_components');
    expect(sql).toContain('record_components.measurement_record_id');
  });

  it('never issues DDL with a least-privilege runtime role and verifies the installed policies', async () => {
    const { dataSource, calls } = fakeDataSource([
      restrictedRole,
      bothProtected,
      policyRows,
      [{ bypasses: false }],
    ]);
    const service = new RlsInitializerService(dataSource);

    await expect(service.onModuleInit()).resolves.toBeUndefined();
    expect(calls).toHaveLength(4);
    for (const sql of calls) {
      expect(sql.toUpperCase()).not.toContain('ALTER TABLE');
      expect(sql.toUpperCase()).not.toContain('DROP POLICY');
      expect(sql.toUpperCase()).not.toContain('CREATE POLICY');
    }
  });

  it('fails closed when the runtime role reaches a database without the canonical policies', async () => {
    const { dataSource } = fakeDataSource([
      restrictedRole,
      bothProtected,
      [{ policyname: 'measurement_patient_all_v3' }],
      [{ bypasses: false }],
    ]);
    const service = new RlsInitializerService(dataSource);
    await expect(service.onModuleInit()).rejects.toThrow(
      /RLS verification failed/,
    );
  });

  it('fails closed when row security is disabled on a protected table', async () => {
    const { dataSource } = fakeDataSource([
      restrictedRole,
      [
        {
          relname: 'measurement.records',
          relrowsecurity: false,
          relforcerowsecurity: false,
        },
        {
          relname: 'measurement.record_components',
          relrowsecurity: true,
          relforcerowsecurity: true,
        },
      ],
      policyRows,
      [{ bypasses: false }],
    ]);
    const service = new RlsInitializerService(dataSource);
    await expect(service.onModuleInit()).rejects.toThrow(/records_rls=false/);
  });

  it('fails closed when the medication record is protected by no policy at all', async () => {
    // The medication table joined the protected set in 1799600000000. A database
    // that ran the measurement policies but not this migration must not boot and
    // serve the most identifying clinical table unfiltered.
    const { dataSource } = fakeDataSource([
      restrictedRole,
      [...bothProtected],
      policyRows.filter(
        (row) => !row.policyname.startsWith('patient_medication_'),
      ),
      [{ bypasses: false }],
    ]);
    const service = new RlsInitializerService(dataSource);
    await expect(service.onModuleInit()).rejects.toThrow(
      /patient_medication_patient_all_v1/,
    );
  });

  it('fails closed when row security is disabled on the medication record', async () => {
    const { dataSource } = fakeDataSource([
      restrictedRole,
      [
        ...bothProtected.map((row) =>
          row.relname === 'medication.patient_medications'
            ? { ...row, relrowsecurity: false, relforcerowsecurity: false }
            : row,
        ),
      ],
      policyRows,
      [{ bypasses: false }],
    ]);
    const service = new RlsInitializerService(dataSource);
    await expect(service.onModuleInit()).rejects.toThrow(
      /medications_rls=false/,
    );
  });

  it('refuses to start on a superuser/BYPASSRLS runtime credential', async () => {
    const { dataSource } = fakeDataSource([
      restrictedRole,
      bothProtected,
      policyRows,
      [{ bypasses: true }],
    ]);
    const service = new RlsInitializerService(dataSource);
    await expect(service.onModuleInit()).rejects.toThrow(/BYPASSRLS/);
  });

  it('skips verification on a database where the measurement schema is not installed yet', async () => {
    const { dataSource, calls } = fakeDataSource([
      [{ privileged: false, owns: false, missing: true }],
    ]);
    const service = new RlsInitializerService(dataSource);
    await expect(service.onModuleInit()).resolves.toBeUndefined();
    expect(calls).toHaveLength(1);
  });
});
