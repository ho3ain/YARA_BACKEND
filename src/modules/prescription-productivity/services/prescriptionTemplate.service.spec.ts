import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';

import {
  PrescriptionTemplateService,
  TEMPLATE_ERRORS,
} from './prescriptionTemplate.service';
import { PrescriptionTemplate } from '../../../entities/prescription/prescription-template.entity';

/**
 * QUICK PRESCRIPTION — unit gate of the prescription-template surface.
 *
 * What is pinned here (task §62 "Template"):
 *   create / update / archive / duplicate / apply-usage / favorite, plus the
 *   two rules that make the feature safe rather than merely convenient:
 *     - OWNERSHIP: every lookup filters (template_id AND pharmacist_id), so
 *       another pharmacist's template is indistinguishable from a missing one
 *       (404 — no IDOR, no existence leak).
 *     - INDEPENDENCE: duplicating deep-copies the lines and nothing in this
 *       service ever writes to a prescription, so templates can never mutate
 *       submitted history (§12, §17, §53).
 *   Also pinned: catalog validation (no invented medication data), the
 *   duplicate-medication rule mirrored from the prescription flow, the
 *   live-name uniqueness conflict, count-only audit payloads, and ONE catalog
 *   query for display resolution (no N+1).
 */
describe('PrescriptionTemplateService (quick prescription)', () => {
  const PHARMACIST_ID = 'ph-1';
  const OTHER_PHARMACIST = 'ph-2';
  const PHARMACY_ID = 'phar-1';
  const ACTOR = 'user-1';

  const MED_A = 'med-a';
  const MED_B = 'med-b';

  const CATALOG: Record<
    string,
    { name: string; strength: string | null; dosage_form: string | null }
  > = {
    [MED_A]: {
      name: 'Amoxicillin',
      strength: '500 mg',
      dosage_form: 'capsule',
    },
    [MED_B]: { name: 'Cetirizine', strength: '10 mg', dosage_form: 'tablet' },
  };

  /** Repository mock: records the WHERE clauses so ownership can be asserted. */
  function mkTemplateRepo(existing: Partial<PrescriptionTemplate>[] = []) {
    const state: {
      findOneWhere: unknown[];
      saved: unknown[];
      builderCalls: Record<string, unknown[]>;
    } = {
      findOneWhere: [],
      saved: [],
      builderCalls: {},
    };

    const builder: Record<string, jest.Mock> = {
      where: jest.fn().mockImplementation((...args) => {
        state.builderCalls.where = args;
        return builder;
      }),
      andWhere: jest.fn().mockImplementation((...args) => {
        state.builderCalls.andWhere = [
          ...(state.builderCalls.andWhere ?? []),
          args,
        ];
        return builder;
      }),
      orderBy: jest.fn().mockImplementation((...args) => {
        state.builderCalls.orderBy = args;
        return builder;
      }),
      addOrderBy: jest.fn().mockImplementation((...args) => {
        state.builderCalls.addOrderBy = [
          ...(state.builderCalls.addOrderBy ?? []),
          args,
        ];
        return builder;
      }),
      take: jest.fn().mockImplementation(() => builder),
      getMany: jest.fn().mockResolvedValue(existing),
    };

    const repo = {
      createQueryBuilder: jest.fn().mockReturnValue(builder),
      create: jest.fn().mockImplementation((partial) => partial),
      findOne: jest.fn().mockImplementation(async ({ where }) => {
        state.findOneWhere.push(where);
        return (
          existing.find((row) =>
            Object.entries(where).every((entry) => {
              const [key, value] = entry;
              return (row as Record<string, unknown>)[key] === value;
            }),
          ) ?? null
        );
      }),
      save: jest.fn().mockImplementation(async (entity) => {
        state.saved.push(entity);
        return {
          ...(entity as object),
          template_id:
            (entity as PrescriptionTemplate).template_id ?? 'tpl-new',
          use_count: (entity as PrescriptionTemplate).use_count ?? 0,
          is_favorite: Boolean((entity as PrescriptionTemplate).is_favorite),
          archived_at: (entity as PrescriptionTemplate).archived_at ?? null,
          last_used_at: (entity as PrescriptionTemplate).last_used_at ?? null,
          created_at:
            (entity as PrescriptionTemplate).created_at ??
            new Date('2026-09-27T08:00:00Z'),
          updated_at:
            (entity as PrescriptionTemplate).updated_at ??
            new Date('2026-09-27T08:00:00Z'),
        } as PrescriptionTemplate;
      }),
      __state: state,
      __builder: builder,
    };
    return repo;
  }

  function mkMedicationRepo() {
    return {
      find: jest.fn().mockImplementation(async ({ where }) => {
        const ids = (where?.medication_id?._value ?? []) as string[];
        return ids
          .filter((id) => CATALOG[id])
          .map((id) => ({ medication_id: id, ...CATALOG[id] }));
      }),
      findOne: jest.fn().mockImplementation(async ({ where }) => {
        const id = where?.medication_id as string;
        return CATALOG[id]
          ? ({ medication_id: id, ...CATALOG[id] } as never)
          : null;
      }),
    };
  }

  const mkContext = (pharmacistId = PHARMACIST_ID) => ({
    getPharmacistByUserId: jest
      .fn()
      .mockResolvedValue({ pharmacist_id: pharmacistId }),
    getPharmacistWithPharmacy: jest.fn().mockResolvedValue({
      pharmacist: { pharmacist_id: pharmacistId },
      pharmacyId: PHARMACY_ID,
    }),
  });

  const mkAudit = () => ({ log: jest.fn().mockResolvedValue(undefined) });

  function build(
    opts: {
      existing?: Partial<PrescriptionTemplate>[];
      context?: ReturnType<typeof mkContext>;
      audit?: ReturnType<typeof mkAudit>;
      meds?: ReturnType<typeof mkMedicationRepo>;
      saveImpl?: jest.Mock;
    } = {},
  ) {
    const templates = mkTemplateRepo(opts.existing ?? []);
    if (opts.saveImpl) templates.save = opts.saveImpl;
    const meds = opts.meds ?? mkMedicationRepo();
    const audit = opts.audit ?? mkAudit();
    const service = new PrescriptionTemplateService(
      templates as never,
      meds as never,
      (opts.context ?? mkContext()) as never,
      audit as never,
    );
    return { service, templates, meds, audit };
  }

  const templateRow = (
    overrides: Partial<PrescriptionTemplate> = {},
  ): Partial<PrescriptionTemplate> => ({
    template_id: 'tpl-1',
    pharmacist_id: PHARMACIST_ID,
    pharmacy_id: PHARMACY_ID,
    name: 'Cold / Adult',
    items: [
      {
        medication_id: MED_A,
        quantity: 20,
        dosage: '500 mg',
        duration: '7 days',
        instructions: 'Twice daily',
      },
    ],
    is_favorite: false,
    archived_at: null,
    last_used_at: null,
    use_count: 0,
    created_at: new Date('2026-09-20T08:00:00Z'),
    updated_at: new Date('2026-09-21T08:00:00Z'),
    ...overrides,
  });

  /* ───────────────────────── create ───────────────────────── */

  it('creates an owner-scoped template and resolves catalog display fields', async () => {
    const { service, templates } = build();

    const row = await service.create(ACTOR, {
      name: '  Cold /   Adult ',
      items: [
        {
          medication_id: MED_A,
          quantity: 20,
          dosage: '500 mg',
          duration: '7 days',
          instructions: 'Twice daily',
        },
        { medication_id: MED_B, quantity: 10, dosage: '10 mg' },
      ],
    });

    // Owner + scope are stamped from the verified pharmacist context, never
    // from the request body (a caller cannot claim another owner/pharmacy).
    expect(templates.__state.saved[0]).toMatchObject({
      pharmacist_id: PHARMACIST_ID,
      pharmacy_id: PHARMACY_ID,
      is_favorite: false,
    });
    // The name is normalized (trimmed, inner whitespace collapsed).
    expect(row.name).toBe('Cold / Adult');
    // Optional item fields are stored as explicit nulls, not undefined.
    expect(row.items[1]).toMatchObject({
      medication_id: MED_B,
      duration: null,
      instructions: null,
    });
    // Catalog display fields are resolved for the UI preview.
    expect(row.items[0]).toMatchObject({
      medication_name: 'Amoxicillin',
      strength: '500 mg',
      dosage_form: 'capsule',
    });
    // No patient identity anywhere in the row.
    expect(JSON.stringify(row)).not.toMatch(/patient/i);
  });

  it('writes a count-only audit row (no medication or dosage detail)', async () => {
    const audit = mkAudit();
    const { service } = build({ audit });

    await service.create(ACTOR, {
      name: 'Monthly BP',
      items: [{ medication_id: MED_A, quantity: 30, dosage: '5 mg' }],
    });

    expect(audit.log).toHaveBeenCalledTimes(1);
    const payload = audit.log.mock.calls[0][0];
    expect(payload).toMatchObject({
      entityType: 'prescription_template',
      action: 'pharmacy.prescription_template.create',
      userId: ACTOR,
      result: 'success',
    });
    expect(payload.payload).toEqual({
      pharmacy_id: PHARMACY_ID,
      item_count: 1,
      archived: false,
    });
    // Dosage / medication ids never reach the audit payload.
    expect(JSON.stringify(payload.payload)).not.toMatch(/5 mg|med-a/);
  });

  it('honours an explicit favorite on creation', async () => {
    const { service, templates } = build();
    await service.create(ACTOR, {
      name: 'Child prescription',
      items: [{ medication_id: MED_A, quantity: 10, dosage: '250 mg' }],
      is_favorite: true,
    });
    expect(templates.__state.saved[0]).toMatchObject({ is_favorite: true });
  });

  it('rejects a blank name (400 NAME_BLANK)', async () => {
    const { service } = build();
    await expect(
      service.create(ACTOR, {
        name: '   ',
        items: [{ medication_id: MED_A, quantity: 1, dosage: 'x' }],
      }),
    ).rejects.toMatchObject({
      response: { code: TEMPLATE_ERRORS.NAME_BLANK },
    });
    await expect(
      service.create(ACTOR, {
        name: '   ',
        items: [{ medication_id: MED_A, quantity: 1, dosage: 'x' }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects the same medication twice in one template (mirrors the prescription rule)', async () => {
    const { service } = build();
    await expect(
      service.create(ACTOR, {
        name: 'Dup',
        items: [
          { medication_id: MED_A, quantity: 1, dosage: 'a' },
          { medication_id: MED_A, quantity: 2, dosage: 'b' },
        ],
      }),
    ).rejects.toMatchObject({
      response: { code: TEMPLATE_ERRORS.DUPLICATE_MEDICATION },
    });
  });

  it('rejects medication ids that are not in the real catalog', async () => {
    const { service } = build();
    await expect(
      service.create(ACTOR, {
        name: 'Ghost',
        items: [
          { medication_id: 'med-does-not-exist', quantity: 1, dosage: 'x' },
        ],
      }),
    ).rejects.toThrow(new BadRequestException('Invalid medication_id(s)'));
  });

  it('rejects a non-positive or non-integer quantity', async () => {
    const { service } = build();
    for (const quantity of [0, -3, 1.5]) {
      await expect(
        service.create(ACTOR, {
          name: 'Bad qty',
          items: [{ medication_id: MED_A, quantity, dosage: 'x' }],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('maps a live-name unique violation to 409 NAME_TAKEN', async () => {
    const uniqueViolation = Object.assign(new Error('duplicate key value'), {
      code: '23505',
      constraint: 'UQ_prescription_template_owner_live_name',
    });
    const { service } = build({
      saveImpl: jest.fn().mockRejectedValue(uniqueViolation),
    });

    await expect(
      service.create(ACTOR, {
        name: 'Cold / Adult',
        items: [{ medication_id: MED_A, quantity: 1, dosage: 'x' }],
      }),
    ).rejects.toMatchObject({
      response: { code: TEMPLATE_ERRORS.NAME_TAKEN },
    });
    await expect(
      service.create(ACTOR, {
        name: 'Cold / Adult',
        items: [{ medication_id: MED_A, quantity: 1, dosage: 'x' }],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rethrows an unrelated persistence failure instead of masking it', async () => {
    const boom = Object.assign(new Error('connection terminated'), {
      code: '08006',
    });
    const { service } = build({ saveImpl: jest.fn().mockRejectedValue(boom) });

    await expect(
      service.create(ACTOR, {
        name: 'X',
        items: [{ medication_id: MED_A, quantity: 1, dosage: 'x' }],
      }),
    ).rejects.toBe(boom);
  });

  /* ───────────────────────── list ───────────────────────── */

  it("lists ONLY the acting pharmacist's templates and excludes archived by default", async () => {
    const { service, templates } = build({
      existing: [templateRow()],
    });

    const rows = await service.list(ACTOR, {});

    expect(rows).toHaveLength(1);
    // Owner scope is in the WHERE clause (defense in depth, not just UI).
    expect(templates.__builder.where).toHaveBeenCalledWith(
      't.pharmacist_id = :pharmacistId',
      { pharmacistId: PHARMACIST_ID },
    );
    expect(templates.__builder.andWhere).toHaveBeenCalledWith(
      't.archived_at IS NULL',
    );
    // Favorites first, then recently used, then recently edited — filing order.
    expect(templates.__builder.orderBy).toHaveBeenCalledWith(
      't.is_favorite',
      'DESC',
    );
    expect(templates.__builder.addOrderBy).toHaveBeenCalledWith(
      't.last_used_at',
      'DESC',
      'NULLS LAST',
    );
    // The row never echoes the pharmacy scope or any patient data.
    expect(rows[0]).not.toHaveProperty('pharmacy_id');
    expect(rows[0]).not.toHaveProperty('pharmacist_id');
  });

  it('includes archived rows only when explicitly asked, and searches by name server-side', async () => {
    const { service, templates } = build();

    await service.list(ACTOR, {
      include_archived: true,
      search: ' cold ',
      limit: 10,
    });

    const andWhereCalls = templates.__builder.andWhere.mock.calls.map(
      (call: unknown[]) => call[0],
    );
    expect(andWhereCalls).not.toContain('t.archived_at IS NULL');
    expect(templates.__builder.andWhere).toHaveBeenCalledWith(
      't.name ILIKE :search',
      {
        search: '%cold%',
      },
    );
    expect(templates.__builder.take).toHaveBeenCalledWith(10);
  });

  it('caps the page size at 100 and resolves every medication in ONE catalog query', async () => {
    const { service, meds } = build({
      existing: [
        templateRow({ template_id: 'tpl-1' }),
        templateRow({
          template_id: 'tpl-2',
          name: 'Second',
          items: [
            {
              medication_id: MED_A,
              quantity: 5,
              dosage: '250 mg',
              duration: null,
              instructions: null,
            },
            {
              medication_id: MED_B,
              quantity: 7,
              dosage: '10 mg',
              duration: null,
              instructions: null,
            },
          ],
        }),
      ],
    });

    const rows = await service.list(ACTOR, { limit: 999 });

    expect(meds.find).toHaveBeenCalledTimes(1); // no N+1 across templates/items
    expect(rows).toHaveLength(2);
    expect(rows[1].items[1].medication_name).toBe('Cetirizine');
  });

  it('shows an honest null name when a catalog row no longer exists', async () => {
    const { service } = build({
      existing: [
        templateRow({
          items: [
            {
              medication_id: 'med-gone',
              quantity: 3,
              dosage: '10 mg',
              duration: null,
              instructions: null,
            },
          ],
        }),
      ],
    });

    const rows = await service.list(ACTOR, {});
    expect(rows[0].items[0]).toMatchObject({
      medication_id: 'med-gone',
      medication_name: null,
      strength: null,
    });
  });

  /* ───────────────────── ownership / security ───────────────────── */

  it("answers 404 for another pharmacist's template (no IDOR, no existence leak)", async () => {
    const { service, templates } = build({
      existing: [
        templateRow({
          pharmacist_id: OTHER_PHARMACIST,
        }),
      ],
    });

    await expect(
      service.update(ACTOR, 'tpl-1', { name: 'Hijacked' }),
    ).rejects.toMatchObject({
      response: { code: TEMPLATE_ERRORS.NOT_FOUND },
    });
    await expect(
      service.update(ACTOR, 'tpl-1', { name: 'Hijacked' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    // BOTH columns are in the lookup: id alone is never enough.
    expect(templates.__state.findOneWhere[0]).toEqual({
      template_id: 'tpl-1',
      pharmacist_id: PHARMACIST_ID,
    });
    expect(templates.save).not.toHaveBeenCalled();
  });

  it('never persists a template for an actor without a pharmacist profile', async () => {
    const context = {
      getPharmacistByUserId: jest
        .fn()
        .mockRejectedValue(new NotFoundException('no profile')),
      getPharmacistWithPharmacy: jest
        .fn()
        .mockRejectedValue(new NotFoundException('no profile')),
    };
    const { service, templates } = build({ context: context });

    await expect(service.list(ACTOR, {})).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(templates.save).not.toHaveBeenCalled();
  });

  /* ───────────────────────── update ───────────────────────── */

  it('updates only the fields provided and leaves the rest untouched', async () => {
    const existing = templateRow();
    const { service, templates } = build({
      existing: [existing],
    });

    const row = await service.update(ACTOR, 'tpl-1', { name: 'Renamed' });

    expect(row.name).toBe('Renamed');
    // Items were not sent, so the stored lines are byte-identical.
    expect(templates.__state.saved[0]).toMatchObject({ items: existing.items });
    expect(row.items[0]).toMatchObject({
      medication_name: 'Amoxicillin',
      dosage: '500 mg',
    });
  });

  it('validates replacement items against the catalog before saving', async () => {
    const { service, templates } = build({
      existing: [templateRow()],
    });

    await expect(
      service.update(ACTOR, 'tpl-1', {
        items: [{ medication_id: 'med-ghost', quantity: 1, dosage: 'x' }],
      }),
    ).rejects.toThrow(new BadRequestException('Invalid medication_id(s)'));
    expect(templates.save).not.toHaveBeenCalled();
  });

  it('writes an update audit row', async () => {
    const audit = mkAudit();
    const { service } = build({
      existing: [templateRow()],
      audit,
    });

    await service.update(ACTOR, 'tpl-1', { name: 'Renamed' });
    expect(audit.log.mock.calls[0][0]).toMatchObject({
      action: 'pharmacy.prescription_template.update',
    });
  });

  /* ───────────────────────── duplicate ───────────────────────── */

  it('duplicates into an INDEPENDENT deep copy that inherits the source pharmacy scope', async () => {
    const source = templateRow();
    const { service, templates } = build({
      existing: [source],
    });

    const copy = await service.duplicate(ACTOR, 'tpl-1', 'کپی Cold / Adult');

    expect(templates.__state.saved[0]).toMatchObject({
      name: 'کپی Cold / Adult',
      pharmacy_id: PHARMACY_ID,
      pharmacist_id: PHARMACIST_ID,
      is_favorite: false, // a copy never inherits the star
    });
    // Deep copy: mutating the copy's line must not reach the source template.
    const savedItems = (templates.__state.saved[0] as PrescriptionTemplate)
      .items;
    savedItems[0].dosage = 'MUTATED';
    expect((source as PrescriptionTemplate).items[0].dosage).toBe('500 mg');
    expect(copy.items[0]).toMatchObject({ medication_name: 'Amoxicillin' });
  });

  it('falls back to a neutral copy suffix when no name is supplied', async () => {
    const { service, templates } = build({
      existing: [templateRow()],
    });

    await service.duplicate(ACTOR, 'tpl-1');
    expect((templates.__state.saved[0] as PrescriptionTemplate).name).toBe(
      'Cold / Adult (copy)',
    );
  });

  it('records the source template in the duplicate audit row (count-only payload)', async () => {
    const audit = mkAudit();
    const { service } = build({
      existing: [templateRow()],
      audit,
    });

    await service.duplicate(ACTOR, 'tpl-1', 'Copy');
    expect(audit.log.mock.calls[0][0]).toMatchObject({
      action: 'pharmacy.prescription_template.duplicate',
    });
    expect(audit.log.mock.calls[0][0].payload).toEqual({
      pharmacy_id: PHARMACY_ID,
      item_count: 1,
      archived: false,
      source_template_id: 'tpl-1',
    });
  });

  /* ───────────────────────── archive ───────────────────────── */

  it('archives instead of deleting and keeps the row readable by its owner', async () => {
    const { service, templates } = build({
      existing: [templateRow()],
    });

    const row = await service.archive(ACTOR, 'tpl-1');

    expect(templates.save).toHaveBeenCalledTimes(1);
    expect(
      (templates.__state.saved[0] as PrescriptionTemplate).archived_at,
    ).toBeInstanceOf(Date);
    expect(row.archived_at).toBeInstanceOf(Date);
    expect(row.template_id).toBe('tpl-1'); // not destroyed
  });

  it('is idempotent: archiving twice does not rewrite the row', async () => {
    const archivedAt = new Date('2026-09-25T10:00:00Z');
    const { service, templates } = build({
      existing: [templateRow({ archived_at: archivedAt })],
    });

    const row = await service.archive(ACTOR, 'tpl-1');

    expect(templates.save).not.toHaveBeenCalled();
    expect(row.archived_at).toEqual(archivedAt); // original timestamp preserved
  });

  /* ───────────────────────── favorite ───────────────────────── */

  it('sets the favorite state explicitly (setter, not toggle)', async () => {
    const { service } = build({
      existing: [templateRow({ is_favorite: true })],
    });

    // Setting true on an already-favorite template stays true (no flip).
    const stillFavorite = await service.setFavorite(ACTOR, 'tpl-1', true);
    expect(stillFavorite.is_favorite).toBe(true);

    const unstarred = await service.setFavorite(ACTOR, 'tpl-1', false);
    expect(unstarred.is_favorite).toBe(false);
  });

  /* ───────────────────────── usage metadata ───────────────────────── */

  it('records usage when a template is applied to a draft', async () => {
    const { service, templates } = build({
      existing: [templateRow({ use_count: 4 })],
    });

    const row = await service.markUsed(ACTOR, 'tpl-1');

    expect(row.use_count).toBe(5);
    expect(
      (templates.__state.saved[0] as PrescriptionTemplate).last_used_at,
    ).toBeInstanceOf(Date);
    expect(row.last_used_at).toBeInstanceOf(Date);
  });

  it('refuses to apply an archived template (404 ARCHIVED)', async () => {
    const { service, templates } = build({
      existing: [
        templateRow({
          archived_at: new Date('2026-09-25T10:00:00Z'),
        }),
      ],
    });

    await expect(service.markUsed(ACTOR, 'tpl-1')).rejects.toMatchObject({
      response: { code: TEMPLATE_ERRORS.ARCHIVED_NOT_USABLE },
    });
    expect(templates.save).not.toHaveBeenCalled();
  });

  /* ─────────────────── product-boundary guarantees ─────────────────── */

  it('exposes no recommendation semantics and never writes to a prescription', async () => {
    const { service } = build({
      existing: [templateRow()],
    });

    const rows = await service.list(ACTOR, {});
    const serialized = JSON.stringify(rows).toLowerCase();
    for (const forbidden of [
      'recommend',
      'suggest',
      'appropriate',
      'clinical',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
    // The service has no prescription repository at all: it cannot mutate one.
    expect(
      (service as unknown as Record<string, unknown>).prescriptionRepo,
    ).toBeUndefined();
  });

  it('keeps working when an audit write fails (productivity rows are not clinical mutations)', async () => {
    const audit = { log: jest.fn().mockRejectedValue(new Error('audit down')) };
    const { service } = build({ audit: audit });

    const row = await service.create(ACTOR, {
      name: 'Resilient',
      items: [{ medication_id: MED_A, quantity: 1, dosage: 'x' }],
    });
    expect(row.name).toBe('Resilient');
  });
});
