import type { Repository } from 'typeorm';

import { MeasurementDefinition } from '../../../entities/measurement/measurement-definition.entity';
import { MeasurementCatalogService } from './measurementCatalog.service';

describe('MeasurementCatalogService.search', () => {
  it('searches active display names, slugs and stored search keywords', async () => {
    const expected = [
      {
        id: 'definition-weight',
        slug: 'weight',
        display_name: 'وزن بدن',
        search_keywords: ['ترازو'],
      },
    ] as MeasurementDefinition[];
    interface FakeQueryBuilder {
      where: jest.Mock<FakeQueryBuilder, [string, { isActive: boolean }]>;
      andWhere: jest.Mock<FakeQueryBuilder, [string, { term: string }]>;
      orderBy: jest.Mock<FakeQueryBuilder, [string, string]>;
      take: jest.Mock<FakeQueryBuilder, [number]>;
      getMany: jest.Mock<Promise<MeasurementDefinition[]>, []>;
    }
    const queryBuilder: FakeQueryBuilder = {
      where: jest.fn(
        (_sql: string, _params: { isActive: boolean }) => queryBuilder,
      ),
      andWhere: jest.fn(
        (_sql: string, _params: { term: string }) => queryBuilder,
      ),
      orderBy: jest.fn((_column: string, _order: string) => queryBuilder),
      take: jest.fn((_limit: number) => queryBuilder),
      getMany: jest.fn(() => Promise.resolve(expected)),
    };
    const createQueryBuilder = jest.fn(() => queryBuilder);
    const repository = {
      createQueryBuilder,
    } as unknown as Repository<MeasurementDefinition>;

    const service = new MeasurementCatalogService(repository);
    await expect(service.search('ترازو')).resolves.toBe(expected);

    expect(createQueryBuilder).toHaveBeenCalledWith('definition');
    expect(queryBuilder.where).toHaveBeenCalledWith(
      'definition.is_active = :isActive',
      { isActive: true },
    );
    const searchCondition = queryBuilder.andWhere.mock.calls[0][0];
    expect(searchCondition).toContain('definition.display_name ILIKE :term');
    expect(searchCondition).toContain('definition.slug ILIKE :term');
    expect(searchCondition).toContain('definition.search_keywords');
    expect(queryBuilder.andWhere).toHaveBeenCalledWith(expect.any(String), {
      term: '%ترازو%',
    });
    expect(queryBuilder.orderBy).toHaveBeenCalledWith(
      'definition.display_name',
      'ASC',
    );
    expect(queryBuilder.take).toHaveBeenCalledWith(20);
  });
});
