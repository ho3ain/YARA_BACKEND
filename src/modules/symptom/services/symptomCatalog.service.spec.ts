import { SymptomCatalogService } from './symptomCatalog.service';

function makeHarness() {
  const queryBuilder: any = {
    leftJoinAndSelect: jest.fn(() => queryBuilder),
    setParameters: jest.fn(() => queryBuilder),
    andWhere: jest.fn(() => queryBuilder),
    orderBy: jest.fn(() => queryBuilder),
    getMany: jest.fn(async () => [{ id: 's1', name: 'سردرد' }]),
  };
  const symptomRepo: any = {
    find: jest.fn(async () => [{ id: 's1', name: 'سردرد' }]),
    createQueryBuilder: jest.fn(() => queryBuilder),
  };
  const service = new SymptomCatalogService(symptomRepo, {} as any, {} as any);
  return { service, symptomRepo, queryBuilder };
}

describe('SymptomCatalogService.search', () => {
  it('normalizes Arabic-script keyboard variants and searches name, alias, and code', async () => {
    const { service, queryBuilder } = makeHarness();

    await service.search('سيكلوسپورين');

    expect(queryBuilder.leftJoinAndSelect).toHaveBeenCalledWith(
      'symptom.aliases',
      'symptom_alias',
    );
    expect(queryBuilder.andWhere).toHaveBeenCalledTimes(1);
    const [condition, parameters] = queryBuilder.andWhere.mock.calls[0];
    expect(condition).toContain('symptom.name');
    expect(condition).toContain('symptom_alias.alias');
    expect(condition).toContain('symptom.medical_code');
    expect(parameters).toEqual({
      symptomSearchToken0: '%سیکلوسپورین%',
    });
  });

  it('returns the full sorted catalog for an empty search', async () => {
    const { service, symptomRepo, queryBuilder } = makeHarness();

    await expect(service.search('   ')).resolves.toEqual([
      { id: 's1', name: 'سردرد' },
    ]);
    expect(symptomRepo.find).toHaveBeenCalledWith({
      relations: ['category', 'aliases'],
      order: { name: 'ASC' },
    });
    expect(queryBuilder.getMany).not.toHaveBeenCalled();
  });

  it('escapes LIKE wildcards in user input', async () => {
    const { service, queryBuilder } = makeHarness();

    await service.search('100%_');

    expect(queryBuilder.andWhere.mock.calls[0][1]).toEqual({
      symptomSearchToken0: '%100\\%\\_%',
    });
  });
});

describe('SymptomCatalogService catalog narrowing', () => {
  function makeListHarness() {
    const queryBuilder: any = {
      leftJoinAndSelect: jest.fn(() => queryBuilder),
      setParameters: jest.fn(() => queryBuilder),
      andWhere: jest.fn(() => queryBuilder),
      orderBy: jest.fn(() => queryBuilder),
      take: jest.fn(() => queryBuilder),
      skip: jest.fn(() => queryBuilder),
      getMany: jest.fn(async () => [{ id: 's1', name: 'سردرد' }]),
    };
    const symptomRepo: any = {
      find: jest.fn(async () => [{ id: 's1', name: 'سردرد' }]),
      createQueryBuilder: jest.fn(() => queryBuilder),
    };
    const categoryQueryBuilder: any = {
      leftJoin: jest.fn(() => categoryQueryBuilder),
      select: jest.fn(() => categoryQueryBuilder),
      addSelect: jest.fn(() => categoryQueryBuilder),
      groupBy: jest.fn(() => categoryQueryBuilder),
      addGroupBy: jest.fn(() => categoryQueryBuilder),
      orderBy: jest.fn(() => categoryQueryBuilder),
      getRawMany: jest.fn(async () => [
        { id: 'c1', name: 'عمومی', symptom_count: '40' },
        { id: 'c2', name: 'خواب', symptom_count: '0' },
      ]),
    };
    const categoryRepo: any = {
      createQueryBuilder: jest.fn(() => categoryQueryBuilder),
    };
    const service = new SymptomCatalogService(
      symptomRepo,
      categoryRepo,
      {} as any,
    );
    return {
      service,
      symptomRepo,
      queryBuilder,
      categoryRepo,
      categoryQueryBuilder,
    };
  }

  it('keeps the historical unfiltered list on the plain repository path', async () => {
    const { service, symptomRepo } = makeListHarness();

    await expect(service.findAll()).resolves.toEqual([
      { id: 's1', name: 'سردرد' },
    ]);
    expect(symptomRepo.find).toHaveBeenCalledWith({
      relations: ['category', 'aliases'],
      order: { name: 'ASC' },
    });
    expect(symptomRepo.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('filters the catalog by category and pages with take/skip', async () => {
    const { service, queryBuilder } = makeListHarness();

    await service.findAll({ categoryId: 'c1', limit: 25, offset: 50 });

    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      'category.id = :symptomCategoryId',
      { symptomCategoryId: 'c1' },
    );
    expect(queryBuilder.take).toHaveBeenCalledWith(25);
    expect(queryBuilder.skip).toHaveBeenCalledWith(50);
  });

  it('applies the same narrowing to alias-aware search', async () => {
    const { service, queryBuilder } = makeListHarness();

    await service.search('درد سر', { categoryId: 'c1', limit: 10 });

    expect(queryBuilder.leftJoinAndSelect).toHaveBeenCalledWith(
      'symptom.aliases',
      'symptom_alias',
    );
    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      'category.id = :symptomCategoryId',
      { symptomCategoryId: 'c1' },
    );
    expect(queryBuilder.take).toHaveBeenCalledWith(10);
    expect(queryBuilder.skip).not.toHaveBeenCalled();
  });

  it('returns category ids, names and numeric symptom counts', async () => {
    const { service, categoryQueryBuilder } = makeListHarness();

    await expect(service.findCategories()).resolves.toEqual([
      { id: 'c1', name: 'عمومی', symptom_count: 40 },
      { id: 'c2', name: 'خواب', symptom_count: 0 },
    ]);
    expect(categoryQueryBuilder.leftJoin).toHaveBeenCalledWith(
      'category.symptoms',
      'symptom',
    );
    expect(categoryQueryBuilder.getRawMany).toHaveBeenCalled();
  });
});
