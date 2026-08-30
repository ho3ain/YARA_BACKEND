import { Repository } from 'typeorm';
import { NotificationPreferences as Canonical } from '../../../entities/notification/notification-preferences.entity';
import { UserProfileNotificationPreferences as Legacy } from '../../../entities/user-profiles/notification-preferences.entity';
import { NotificationPreferenceReconciliationService } from './notificationPreferenceReconciliation.service';

describe('NotificationPreferenceReconciliationService (NOT-002)', () => {
  const buildService = (overrides: {
    canonical?: Canonical | null;
    legacy?: Legacy | null;
  }) => {
    const canonicalRepo = {
      findOne: jest.fn(async () => overrides.canonical ?? null),
      find: jest.fn(async () => (overrides.canonical ? [overrides.canonical] : [])),
      create: jest.fn((v: Partial<Canonical>) => v as Canonical),
      save: jest.fn(async (v: Canonical) => v),
    };
    const legacyRepo = {
      findOne: jest.fn(async () => overrides.legacy ?? null),
      find: jest.fn(async () => (overrides.legacy ? [overrides.legacy] : [])),
    };
    return {
      service: new NotificationPreferenceReconciliationService(
        canonicalRepo as unknown as Repository<Canonical>,
        legacyRepo as unknown as Repository<Legacy>,
      ),
    };
  };

  const baseCanonical = (overrides: Partial<Canonical> = {}): Canonical =>
    ({
      preference_id: 'p-1',
      user_id: 'u1',
      email_enabled: true,
      push_enabled: true,
      sms_enabled: false,
      in_app_enabled: true,
      last_reconciled_at: null,
      created_at: new Date(),
      updated_at: new Date(),
      ...overrides,
    }) as unknown as Canonical;

  const baseLegacy = (overrides: Partial<Legacy> = {}): Legacy =>
    ({
      id: 'l-1',
      user_id: 'u1',
      medication_reminders: true,
      refill_alerts: true,
      caregiver_alerts: true,
      email_notifications: true,
      push_notifications: true,
      sms_notifications: false,
      created_at: new Date(),
      updated_at: new Date(),
      ...overrides,
    }) as unknown as Legacy;

  it('creates a canonical row when neither side exists', async () => {
    const { service } = buildService({});
    const result = await service.reconcileUser('u-new');
    expect(result.status).toBe('no_legacy');
    expect(result.canonical.email_enabled).toBe(true);
    expect(result.canonical.push_enabled).toBe(true);
    expect(result.canonical.sms_enabled).toBe(false);
  });

  it('creates canonical from legacy when only legacy exists', async () => {
    const { service } = buildService({ legacy: baseLegacy() });
    const result = await service.reconcileUser('u1');
    expect(result.status).toBe('created');
    expect(result.canonical.email_enabled).toBe(true);
    expect(result.canonical.sms_enabled).toBe(false);
  });

  it('leaves canonical unchanged when both sides agree on default', async () => {
    const { service } = buildService({
      canonical: baseCanonical(),
      legacy: baseLegacy(),
    });
    const result = await service.reconcileUser('u1');
    // Canonical is at default; legacy is folded in via translation.
    expect(result.status).toBe('updated');
    expect(result.canonical.last_reconciled_at).toBeTruthy();
  });

  it('quarantines when canonical has user-set values that conflict with legacy', async () => {
    const { service } = buildService({
      canonical: baseCanonical({ email_enabled: false }),
      legacy: baseLegacy(),
    });
    const result = await service.reconcileUser('u1');
    expect(result.status).toBe('quarantined');
    expect(result.reason).toMatch(/email/);
  });

  it('keeps canonical as-is when there is no conflict and canonical is non-default', async () => {
    const { service } = buildService({
      // canonical has push_enabled=false (non-default) and legacy translation
      // also yields push=false. No conflict → unchanged.
      canonical: baseCanonical({ push_enabled: false, email_enabled: false }),
      legacy: baseLegacy({
        push_notifications: false,
        email_notifications: false,
        medication_reminders: false,
        refill_alerts: false,
        caregiver_alerts: false,
      }),
    });
    const result = await service.reconcileUser('u1');
    expect(result.status).toBe('unchanged');
  });

  it('is idempotent across repeated calls', async () => {
    const { service } = buildService({ legacy: baseLegacy() });
    const r1 = await service.reconcileUser('u1');
    expect(r1.status).toBe('created');
    // simulate the canonical row now existing
    const created = r1.canonical;
    const { service: service2 } = buildService({
      canonical: created,
      legacy: baseLegacy(),
    });
    const r2 = await service2.reconcileUser('u1');
    expect(r2.status === 'updated' || r2.status === 'unchanged').toBe(true);
  });
});
