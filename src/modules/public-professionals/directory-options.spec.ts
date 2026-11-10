import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Repository, QueryRunner, QueryFailedError } from 'typeorm';
import { DirectoryOption } from './directory-option.entity';
import { DirectoryOptionsQuery } from './directory-options.dto';
import { DirectoryOptionsService } from './directory-options.service';
import { DirectoryOptionsController } from './directory-options.controller';
import { ProfessionalDirectoryOptions1799900002009 } from '../../migrations/1799900002009-ProfessionalDirectoryOptions';
describe('controlled directory filter options (no database writes)', () => {
  it('serves a bounded, stable, active-only projection', async () => {
    const findAndCount = jest.fn().mockResolvedValue([
      [
        {
          option_key: 'test-city',
          label: 'شهر آزمون',
          value: 'شهر آزمون',
          is_active: true,
          private_note: 'never returned',
        },
      ],
      201,
    ]);
    const service = new DirectoryOptionsService({
      findAndCount,
    } as unknown as Repository<DirectoryOption>);
    const query = plainToInstance(DirectoryOptionsQuery, {
      kind: 'city',
      page: '2',
      limit: '100',
    });
    expect(await validate(query)).toEqual([]);
    expect(await service.list(query)).toEqual({
      items: [{ key: 'test-city', label: 'شهر آزمون', value: 'شهر آزمون' }],
      total: 201,
      page: 2,
      limit: 100,
      hasMore: true,
    });
    expect(findAndCount).toHaveBeenCalledWith({
      where: { kind: 'city', is_active: true },
      select: { option_key: true, label: true, value: true },
      order: { sort_order: 'ASC', option_key: 'ASC' },
      skip: 100,
      take: 100,
    });
  });
  it('returns genuine empty data without inferred profile specialties or seeds', async () => {
    const service = new DirectoryOptionsService({
      findAndCount: jest.fn().mockResolvedValue([[], 0]),
    } as unknown as Repository<DirectoryOption>);
    expect(
      await service.list(
        plainToInstance(DirectoryOptionsQuery, { kind: 'specialty' }),
      ),
    ).toEqual({ items: [], total: 0, page: 1, limit: 100, hasMore: false });
  });
  it.each([
    { kind: 'other' },
    { kind: 'city', limit: 101 },
    { kind: 'city', page: 0 },
    { kind: 'city', page: 1.5 },
    { kind: 'specialty', limit: null },
    {},
  ])('rejects invalid query %j', async (value) => {
    expect(
      (await validate(plainToInstance(DirectoryOptionsQuery, value))).length,
    ).toBeGreaterThan(0);
  });
  it('does not mask missing schema or repository failure as an empty catalog', async () => {
    const service = new DirectoryOptionsService({
      findAndCount: jest
        .fn()
        .mockRejectedValue(new Error('schema not applied')),
    } as unknown as Repository<DirectoryOption>);
    await expect(
      service.list(plainToInstance(DirectoryOptionsQuery, { kind: 'city' })),
    ).rejects.toThrow('schema not applied');
  });
  it('uses a literal static path and forwards the validated query', async () => {
    expect(Reflect.getMetadata('path', DirectoryOptionsController)).toBe(
      'professionals/filter-options',
    );
    const service = { list: jest.fn() };
    const controller = new DirectoryOptionsController(
      service as unknown as DirectoryOptionsService,
    );
    const q = plainToInstance(DirectoryOptionsQuery, { kind: 'city' });
    await controller.list(q);
    expect(service.list).toHaveBeenCalledWith(q);
  });
  it('prepares additive schema only, without importing or executing a database migration', async () => {
    const query = jest
      .fn<Promise<void>, [string]>()
      .mockResolvedValue(undefined);
    await new ProfessionalDirectoryOptions1799900002009().up({
      query,
    } as unknown as QueryRunner);
    const sql = query.mock.calls.map((call) => call[0]).join('\n');
    expect(sql).toContain(
      'CREATE TABLE user_profiles.professional_directory_options',
    );
    expect(sql).toContain('PK_professional_directory_options');
    expect(sql).not.toMatch(/INSERT|DELETE|DROP TABLE/i);
    expect(sql).toContain('length(value) <= 80');
  });
  it('returns explicit unavailable when the prepared schema is not yet applied', async () => {
    const failure = new QueryFailedError(
      'SELECT',
      [],
      Object.assign(new Error('not applied'), { code: '42P01' }),
    );
    const service = new DirectoryOptionsService({
      findAndCount: jest.fn().mockRejectedValue(failure),
    } as unknown as Repository<DirectoryOption>);
    await expect(
      service.list(plainToInstance(DirectoryOptionsQuery, { kind: 'city' })),
    ).rejects.toMatchObject({ status: 503 });
  });
});
