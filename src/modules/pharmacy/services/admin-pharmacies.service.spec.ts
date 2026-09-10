import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';

import { Pharmacy } from '../../../entities/pharmacy/pharmacy.entity';
import { PharmacyBranch } from '../../../entities/pharmacy/pharmacy-branch.entity';
import { RefillRequest } from '../../../entities/medication/refill-request.entity';
import { AdminPharmaciesService } from './admin-pharmacies.service';

const mainQb = (rows: Pharmacy[]) => {
  const qb: Record<string, jest.Mock> = {};
  for (const m of ['andWhere', 'orderBy', 'addOrderBy', 'take', 'skip']) {
    qb[m] = jest.fn().mockReturnThis();
  }
  qb.getManyAndCount = jest.fn().mockResolvedValue([rows, rows.length]);
  return qb;
};

const branchQb = (raw: Array<Record<string, unknown>>) => {
  const qb: Record<string, jest.Mock> = {};
  for (const m of ['select', 'addSelect', 'where', 'andWhere', 'groupBy']) {
    qb[m] = jest.fn().mockReturnThis();
  }
  qb.getRawMany = jest.fn().mockResolvedValue(raw);
  qb.getSql = jest.fn().mockReturnValue('EXISTS_SQL');
  return qb;
};

describe('AdminPharmaciesService (OPS-034 — real aggregates)', () => {
  let service: AdminPharmaciesService;
  let pharmaciesQb: Record<string, jest.Mock>;
  let branchAggQb: Record<string, jest.Mock>;
  let refillAggQb: Record<string, jest.Mock>;
  const pharmaciesRepo = { createQueryBuilder: jest.fn(() => pharmaciesQb) };
  const branchesRepo = { createQueryBuilder: jest.fn(() => branchAggQb) };
  const refillsRepo = { createQueryBuilder: jest.fn(() => refillAggQb) };

  beforeEach(async () => {
    jest.clearAllMocks();
    pharmaciesQb = mainQb([]);
    branchAggQb = branchQb([]);
    refillAggQb = branchQb([]);
    const moduleRef = await Test.createTestingModule({
      providers: [
        AdminPharmaciesService,
        { provide: getRepositoryToken(Pharmacy), useValue: pharmaciesRepo },
        { provide: getRepositoryToken(PharmacyBranch), useValue: branchesRepo },
        { provide: getRepositoryToken(RefillRequest), useValue: refillsRepo },
      ],
    }).compile();
    service = moduleRef.get(AdminPharmaciesService);
  });

  it('projects rows with REAL branch/PENDING-refill counts and echoes 1-based pagination', async () => {
    const row = {
      pharmacy_id: 'p-1',
      name: 'PH',
      license_number: 'LIC',
      is_active: true,
      verification_status: 'PENDING',
      created_at: new Date('2026-09-01'),
    } as unknown as Pharmacy;
    pharmaciesQb.getManyAndCount.mockResolvedValue([[row], 1]);
    branchAggQb.getRawMany.mockResolvedValue([
      { pharmacy_id: 'p-1', count: '3' },
    ]);
    refillAggQb.getRawMany.mockResolvedValue([
      { pharmacy_id: 'p-1', count: '2' },
    ]);

    const res = await service.list({ page: 3, limit: 10 });

    expect(res).toMatchObject({ total: 1, page: 3, limit: 10 });
    expect(pharmaciesQb.take).toHaveBeenCalledWith(10);
    expect(pharmaciesQb.skip).toHaveBeenCalledWith(20); // (3-1)*10
    expect(refillAggQb.andWhere).toHaveBeenCalledWith('r.status = :status', {
      status: 'PENDING',
    });
    expect(res.pharmacies).toEqual([
      {
        pharmacy_id: 'p-1',
        name: 'PH',
        license_number: 'LIC',
        is_active: true,
        verification_status: 'PENDING',
        branch_count: 3,
        active_refill_count: 2,
        created_at: new Date('2026-09-01'),
      },
    ]);
  });

  it('pharmacies with no aggregated rows count 0 — never invented numbers', async () => {
    const row = {
      pharmacy_id: 'p-2',
      name: 'PH2',
      license_number: 'L2',
      is_active: true,
      verification_status: 'APPROVED',
    } as unknown as Pharmacy;
    pharmaciesQb.getManyAndCount.mockResolvedValue([[row], 1]);

    const res = (await service.list({})) as {
      pharmacies: Record<string, unknown>[];
    };
    expect(res.pharmacies[0].branch_count).toBe(0);
    expect(res.pharmacies[0].active_refill_count).toBe(0);
  });

  it('applies exact filters: escaped q, verification_status, active, has_branch EXISTS/NOT EXISTS', async () => {
    pharmaciesQb.getManyAndCount.mockResolvedValue([[], 0]);

    await service.list({
      q: 'A%B_',
      verification_status: 'APPROVED',
      active: 'false',
      has_branch: 'true',
    });

    expect(pharmaciesQb.andWhere).toHaveBeenCalledWith(
      expect.stringContaining("ESCAPE '\\'"),
      { pattern: '%A\\%B\\_%' },
    );
    expect(pharmaciesQb.andWhere).toHaveBeenCalledWith(
      'p.verification_status = :status',
      { status: 'APPROVED' },
    );
    expect(pharmaciesQb.andWhere).toHaveBeenCalledWith(
      'p.is_active = :active',
      { active: false },
    );
    expect(pharmaciesQb.andWhere).toHaveBeenCalledWith('EXISTS (EXISTS_SQL)');
  });
});
