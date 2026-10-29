import { readFileSync } from 'fs';
import { join } from 'path';

import type { Repository } from 'typeorm';

import { ActivityTemplate } from '../../../entities/activity/activity-template.entity';
import { ActivityMetricType } from '../enums/activity-metric-type.enum';
import {
  activityCatalogSeedId,
  applyActivityCatalogSeed,
  buildActivityCatalogSeedData,
  type ActivityCatalogSeedEntry,
} from './activity-catalog-seed';

const sourceCatalog = JSON.parse(
  readFileSync(join(__dirname, 'data/activity-catalog.json'), 'utf8'),
) as unknown;

type SourceActivity = {
  key: string;
  name: string;
  category: string;
  metric_type: string;
  default_unit: string | null;
};

function sourceActivity(
  overrides: Partial<SourceActivity> = {},
): SourceActivity {
  return {
    key: 'daily_walk',
    name: 'پیاده‌روی روزانه',
    category: 'فعالیت بدنی',
    metric_type: 'duration',
    default_unit: 'دقیقه',
    ...overrides,
  };
}

function smallSource(): { activities: SourceActivity[] } {
  return {
    activities: [
      sourceActivity({
        key: 'water_intake',
        name: 'نوشیدن آب',
        category: 'تغذیه و نوشیدنی',
        metric_type: 'quantity',
        default_unit: ' میلی‌لیتر ',
      }),
      sourceActivity(),
      sourceActivity({
        key: 'meditation_done',
        name: 'انجام مدیتیشن',
        category: 'آرام‌سازی',
        metric_type: 'completion',
        default_unit: null,
      }),
    ],
  };
}

interface FakeRepository {
  find: jest.Mock<Promise<ActivityTemplate[]>, []>;
  save: jest.Mock<Promise<ActivityTemplate[]>, [ActivityTemplate[]]>;
}

function fakeRepository(
  existing: ActivityTemplate[],
): FakeRepository & Pick<Repository<ActivityTemplate>, 'find' | 'save'> {
  const repository: FakeRepository = {
    find: jest.fn(() => Promise.resolve(existing)),
    save: jest.fn((rows: ActivityTemplate[]) => Promise.resolve(rows)),
  };
  return repository as FakeRepository &
    Pick<Repository<ActivityTemplate>, 'find' | 'save'>;
}

describe('buildActivityCatalogSeedData', () => {
  it('validates and canonicalizes the reviewed 182-activity source', () => {
    const seed = buildActivityCatalogSeedData(sourceCatalog);

    expect(seed.stats).toEqual({
      sourceRows: 182,
      canonicalEntries: 182,
      categoryCount: 11,
      metricCounts: {
        completion: 75,
        duration: 103,
        quantity: 4,
      },
      maximumLengths: {
        key: 34,
        name: 40,
        category: 15,
        default_unit: 9,
      },
    });
    expect(new Set(seed.entries.map((entry) => entry.id)).size).toBe(182);
    expect(new Set(seed.entries.map((entry) => entry.key)).size).toBe(182);
    expect(seed.entries.every((entry) => entry.is_system)).toBe(true);
    expect(
      seed.entries.filter(
        (entry) => entry.metric_type === ActivityMetricType.QUANTITY,
      ),
    ).toEqual([
      expect.objectContaining({
        key: 'alcohol_tracking',
        default_unit: 'واحد',
      }),
      expect.objectContaining({
        key: 'caffeine_intake',
        default_unit: 'فنجان',
      }),
      expect.objectContaining({
        key: 'calorie_tracking',
        default_unit: 'کیلوکالری',
      }),
      expect.objectContaining({
        key: 'water_intake',
        default_unit: 'میلی‌لیتر',
      }),
    ]);
    expect(
      seed.entries.filter(
        (entry) =>
          entry.metric_type === ActivityMetricType.DURATION &&
          entry.default_unit === 'ساعت',
      ),
    ).toEqual([
      expect.objectContaining({ key: 'bipap_use' }),
      expect.objectContaining({ key: 'cpap_use' }),
      expect.objectContaining({ key: 'oxygen_therapy' }),
    ]);
  });

  it('normalizes whitespace, sorts by key and uses deterministic UUIDv5 ids', () => {
    const seed = buildActivityCatalogSeedData(smallSource());

    expect(seed.entries.map((entry) => entry.key)).toEqual([
      'daily_walk',
      'meditation_done',
      'water_intake',
    ]);
    expect(seed.entries.find((entry) => entry.key === 'water_intake')).toEqual(
      expect.objectContaining({
        metric_type: 'quantity',
        default_unit: 'میلی‌لیتر',
        is_system: true,
      }),
    );
    expect(activityCatalogSeedId('water_intake')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(activityCatalogSeedId('water_intake')).toBe(
      activityCatalogSeedId('water_intake'),
    );
    expect(activityCatalogSeedId('water_intake')).not.toBe(
      activityCatalogSeedId('caffeine_intake'),
    );
  });

  it('rejects malformed roots, rows and unit combinations', () => {
    expect(() => buildActivityCatalogSeedData([])).toThrow(
      'exactly one field: activities',
    );
    expect(() =>
      buildActivityCatalogSeedData({
        activities: [sourceActivity()],
        version: 1,
      }),
    ).toThrow('exactly one field: activities');
    expect(() => buildActivityCatalogSeedData({ activities: [] })).toThrow(
      'must not be empty',
    );
    expect(() =>
      buildActivityCatalogSeedData({
        activities: [{ ...sourceActivity(), icon: 'walk' }],
      }),
    ).toThrow('exactly these fields');
    expect(() =>
      buildActivityCatalogSeedData({
        activities: [sourceActivity({ key: ' Daily Walk ' })],
      }),
    ).toThrow('stable lower snake_case key');
    expect(() =>
      buildActivityCatalogSeedData({
        activities: [sourceActivity({ metric_type: 'QUANTITY' })],
      }),
    ).toThrow('unsupported metric_type');
    expect(() =>
      buildActivityCatalogSeedData({
        activities: [
          sourceActivity({ metric_type: 'completion', default_unit: 'دقیقه' }),
        ],
      }),
    ).toThrow('completion activities must use default_unit: null');
    expect(() =>
      buildActivityCatalogSeedData({
        activities: [
          sourceActivity({ metric_type: 'quantity', default_unit: null }),
        ],
      }),
    ).toThrow('requires a non-empty default_unit');
    expect(() =>
      buildActivityCatalogSeedData({
        activities: [sourceActivity({ default_unit: 'روز' })],
      }),
    ).toThrow('unsupported duration default_unit');
    expect(() =>
      buildActivityCatalogSeedData({
        activities: [sourceActivity({ name: 'x'.repeat(151) })],
      }),
    ).toThrow('150-character limit');
  });

  it('rejects duplicate stable keys instead of silently overwriting one row', () => {
    expect(() =>
      buildActivityCatalogSeedData({
        activities: [
          sourceActivity(),
          sourceActivity({ name: 'پیاده‌روی دیگر' }),
        ],
      }),
    ).toThrow('duplicate activity key daily_walk');
  });
});

describe('applyActivityCatalogSeed', () => {
  let entries: ActivityCatalogSeedEntry[];

  beforeEach(() => {
    entries = buildActivityCatalogSeedData(smallSource()).entries;
  });

  it('inserts missing entries', async () => {
    const repository = fakeRepository([]);

    const result = await applyActivityCatalogSeed(repository, entries);

    expect(result).toEqual({
      checked: 3,
      inserted: 3,
      updated: 0,
      unchanged: 0,
      skippedExistingKey: 0,
      conflicts: 0,
    });
    expect(repository.save).toHaveBeenCalledTimes(1);
    expect(repository.save.mock.calls[0][0]).toHaveLength(3);
  });

  it('honours dry-run', async () => {
    const repository = fakeRepository([]);

    const result = await applyActivityCatalogSeed(repository, entries, {
      dryRun: true,
    });

    expect(result.inserted).toBe(3);
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('does not overwrite a manually-created row occupying a seed key', async () => {
    const manual = {
      ...entries[0],
      id: '11111111-1111-4111-8111-111111111111',
      name: 'نام دستی موجود',
    };
    const repository = fakeRepository([manual]);

    const result = await applyActivityCatalogSeed(repository, entries);

    expect(result).toMatchObject({
      inserted: 2,
      skippedExistingKey: 1,
      conflicts: 0,
    });
    expect(manual.name).toBe('نام دستی موجود');
  });

  it('refreshes a row carrying the deterministic seed UUID', async () => {
    const entry = entries[0];
    const existing = {
      ...entry,
      name: 'نام قبلی Seed',
      is_system: false,
    };
    const repository = fakeRepository([existing]);

    const result = await applyActivityCatalogSeed(repository, [entry]);

    expect(result).toMatchObject({ updated: 1, unchanged: 0 });
    expect(existing).toMatchObject({
      name: entry.name,
      is_system: true,
    });
    expect(repository.save).toHaveBeenCalledWith([existing]);
  });

  it('reports unchanged seed rows without saving', async () => {
    const repository = fakeRepository(entries.map((entry) => ({ ...entry })));

    const result = await applyActivityCatalogSeed(repository, entries);

    expect(result).toMatchObject({ unchanged: 3, inserted: 0, updated: 0 });
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('reports a deterministic seed UUID used by another key as a conflict', async () => {
    const entry = entries[0];
    const repository = fakeRepository([
      {
        ...entry,
        key: 'unrelated_activity',
      },
    ]);

    const result = await applyActivityCatalogSeed(repository, [entry]);

    expect(result).toMatchObject({ conflicts: 1, inserted: 0, updated: 0 });
    expect(repository.save).not.toHaveBeenCalled();
  });
});
