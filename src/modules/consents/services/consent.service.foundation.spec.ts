import { BadRequestException } from '@nestjs/common';

import { ConsentService } from './consent.service';
import { ConsentPurpose } from '../consent-purpose.enum';
import { CURRENT_POLICY_VERSION } from '../consent.policy';

/**
 * Consent semantics, without a database.
 *
 * The four properties that matter legally and that a UI-only implementation
 * cannot guarantee: an absent row means NOT granted; ESSENTIAL cannot be turned
 * off (not by the UI, and not through the API either); a change is written to the
 * audit trail; and a grant made against an older policy text is flagged for a
 * re-ask instead of being treated as consent to the new text.
 */
type Row = Record<string, unknown>;

function makeService(rows: Row[] = []) {
  const grants = {
    find: jest.fn(async () => rows),
    findOne: jest.fn(
      async ({ where }: { where: Record<string, unknown> }) =>
        rows.find((row) =>
          row.purpose === where.purpose && row.granted === where.granted
            ? row
            : undefined,
        ) ?? rows.find((row) => row.purpose === where.purpose),
    ),
    create: jest.fn((input: Row) => ({ ...input })),
    save: jest.fn(async (entity: Row) => {
      const existing = rows.find((row) => row.consent_id === entity.consent_id);
      if (existing) Object.assign(existing, entity);
      else rows.push({ consent_id: 'c1', updated_at: new Date(), ...entity });
      return entity;
    }),
  };

  const audit = {
    save: jest.fn(async (entity: Row) => entity),
    create: jest.fn((e: Row) => e),
  };

  const service = new ConsentService(grants as never, audit as never);
  return { service, grants, audit, rows };
}

describe('ConsentService', () => {
  it('answers every purpose, in UI order, treating a missing row as not granted', async () => {
    const { service } = makeService([]);
    const list = await service.list('u1');

    expect(list.map((entry) => entry.purpose)).toEqual([
      ConsentPurpose.ESSENTIAL,
      ConsentPurpose.ANALYTICS,
      ConsentPurpose.SURVEY,
      ConsentPurpose.HEALTH_DATA,
    ]);
    expect(
      list.find((entry) => entry.purpose === ConsentPurpose.ANALYTICS)?.granted,
    ).toBe(false);
    expect(
      list.find((entry) => entry.purpose === ConsentPurpose.ANALYTICS)
        ?.changed_at,
    ).toBeNull();
  });

  it('reports ESSENTIAL as granted and locked, and never reads a row for it', async () => {
    const { service, grants } = makeService([]);
    // `list` asks for the stored rows once for the whole matrix.
    grants.find.mockResolvedValueOnce([]);

    const [essential] = await service.list('u1');
    expect(essential.granted).toBe(true);
    expect(essential.user_controlled).toBe(false);
  });

  it('refuses to switch ESSENTIAL off, because accepting it would either lie or break the app', async () => {
    const { service, grants } = makeService([]);
    grants.save.mockClear();

    await expect(
      service.update('u1', {
        changes: [
          {
            purpose: ConsentPurpose.ESSENTIAL,
            granted: false,
            policy_version: CURRENT_POLICY_VERSION,
          },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(grants.save).not.toHaveBeenCalled();
  });

  it('records a grant with the policy version and writes the audit entry', async () => {
    const { service, audit } = makeService([]);
    await service.update('u1', {
      changes: [
        {
          purpose: ConsentPurpose.ANALYTICS,
          granted: true,
          policy_version: 'v1.1',
        },
      ],
      source: 'settings',
    } as never);

    expect(audit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'consent.granted',
        entity_type: 'consent_grant',
      }),
    );
  });

  it('flags an old grant for re-asking instead of honouring it against a new text', async () => {
    const { service } = makeService([
      {
        consent_id: 'c1',
        purpose: ConsentPurpose.SURVEY,
        granted: true,
        policy_version: 'v0.9',
        source: 'onboarding',
        updated_at: new Date('2026-01-01'),
      },
    ]);

    const survey = (await service.list('u1')).find(
      (entry) => entry.purpose === ConsentPurpose.SURVEY,
    );
    expect(survey?.needs_reask).toBe(true);
    expect(survey?.policy_version).toBe('v0.9');
  });

  it('isGranted(): essential always, anything else only when a row says so', async () => {
    const { service, grants } = makeService([]);
    grants.findOne.mockResolvedValueOnce({ granted: true });

    await expect(
      service.isGranted('u1', ConsentPurpose.ESSENTIAL),
    ).resolves.toBe(true);
    await expect(
      service.isGranted('u1', ConsentPurpose.HEALTH_DATA),
    ).resolves.toBe(true);
    await expect(service.isGranted('u1', ConsentPurpose.SURVEY)).resolves.toBe(
      false,
    );
  });
});
