import { SymptomController } from './symptom.controller';

function makeHarness() {
  const catalogService = {
    findAll: jest.fn(async () => [{ id: 's1' }]),
    search: jest.fn(async () => [{ id: 's1' }]),
    findCategories: jest.fn(async () => [{ id: 'c1', symptom_count: 40 }]),
  };
  const controller = new SymptomController(
    {} as any,
    catalogService as any,
    {} as any,
  );
  return { controller, catalogService };
}

describe('SymptomController catalog endpoints', () => {
  it('lists categories with their counts', async () => {
    const { controller, catalogService } = makeHarness();

    await expect(controller.getCategories()).resolves.toEqual([
      { id: 'c1', symptom_count: 40 },
    ]);
    expect(catalogService.findCategories).toHaveBeenCalledTimes(1);
  });

  it('serves the full catalog when no narrowing is requested', async () => {
    const { controller, catalogService } = makeHarness();

    await controller.getCatalog({});

    expect(catalogService.findAll).toHaveBeenCalledWith({
      categoryId: null,
      limit: null,
      offset: null,
    });
    expect(catalogService.search).not.toHaveBeenCalled();
  });

  it('routes a trimmed query to the alias-aware search with the same narrowing', async () => {
    const { controller, catalogService } = makeHarness();

    await controller.getCatalog({
      q: '  درد سر  ',
      category_id: 'c1',
      limit: 25,
      offset: 50,
    });

    expect(catalogService.search).toHaveBeenCalledWith('درد سر', {
      categoryId: 'c1',
      limit: 25,
      offset: 50,
    });
    expect(catalogService.findAll).not.toHaveBeenCalled();
  });

  it('keeps whitespace-only queries on the plain list path', async () => {
    const { controller, catalogService } = makeHarness();

    await controller.getCatalog({ q: '   ' });

    expect(catalogService.findAll).toHaveBeenCalledTimes(1);
    expect(catalogService.search).not.toHaveBeenCalled();
  });

  it('forwards narrowing on the legacy search route', async () => {
    const { controller, catalogService } = makeHarness();

    await controller.search({ q: 'سردرد', category_id: 'c2', limit: 10 });

    expect(catalogService.search).toHaveBeenCalledWith('سردرد', {
      categoryId: 'c2',
      limit: 10,
      offset: null,
    });
  });
});
