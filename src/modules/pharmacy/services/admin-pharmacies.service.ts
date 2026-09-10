import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Pharmacy } from '../../../entities/pharmacy/pharmacy.entity';
import { PharmacyBranch } from '../../../entities/pharmacy/pharmacy-branch.entity';
import { RefillRequest } from '../../../entities/medication/refill-request.entity';
import type { RefillRequestStatus } from '../../../entities/medication/refill-request.entity';

/**
 * OPS-034 — admin pharmacies roster (orgs.read). Real rows only; branch and
 * active-refill counts are aggregated for the page in TWO grouped queries
 * (no N+1). "Active refill" = refill_requests with status PENDING assigned to
 * the pharmacy — the source table and status vocabulary already exist
 * (refill_requests.pharmacy_id + RefillRequestStatus.PENDING), nothing is
 * invented.
 */
export interface AdminPharmaciesQuery {
  page?: number;
  limit?: number;
  q?: string;
  verification_status?: string;
  active?: 'true' | 'false';
  has_branch?: 'true' | 'false';
}

@Injectable()
export class AdminPharmaciesService {
  constructor(
    @InjectRepository(Pharmacy)
    private readonly pharmacies: Repository<Pharmacy>,
    @InjectRepository(PharmacyBranch)
    private readonly branches: Repository<PharmacyBranch>,
    @InjectRepository(RefillRequest)
    private readonly refills: Repository<RefillRequest>,
  ) {}

  async list(dto: AdminPharmaciesQuery): Promise<Record<string, unknown>> {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    const qb = this.pharmacies
      .createQueryBuilder('p')
      .orderBy('p.created_at', 'DESC')
      .addOrderBy('p.pharmacy_id', 'ASC')
      .take(limit)
      .skip((page - 1) * limit);

    const q = dto.q?.trim();
    if (q) {
      const escaped = q.replace(/[\\%_]/g, (c) => `\\${c}`);
      qb.andWhere(`p.name ILIKE :pattern ESCAPE '\\'`, {
        pattern: `%${escaped}%`,
      });
    }

    if (dto.verification_status) {
      qb.andWhere('p.verification_status = :status', {
        status: dto.verification_status,
      });
    }

    if (dto.active) {
      qb.andWhere('p.is_active = :active', { active: dto.active === 'true' });
    }

    if (dto.has_branch) {
      const sub = this.branches
        .createQueryBuilder('b')
        .select('1')
        .where('b.pharmacy_id = p.pharmacy_id')
        .getSql();
      qb.andWhere(
        dto.has_branch === 'true' ? `EXISTS (${sub})` : `NOT EXISTS (${sub})`,
      );
    }

    const [rows, total] = await qb.getManyAndCount();
    const ids = rows.map((row) => row.pharmacy_id);

    // Two grouped aggregates for exactly the page's ids.
    const branchCounts = new Map<string, number>();
    const refillCounts = new Map<string, number>();
    if (ids.length) {
      const branchRows = await this.branches
        .createQueryBuilder('b')
        .select('b.pharmacy_id', 'pharmacy_id')
        .addSelect('COUNT(*)', 'count')
        .where('b.pharmacy_id IN (:...ids)', { ids })
        .groupBy('b.pharmacy_id')
        .getRawMany<{ pharmacy_id: string; count: string }>();
      for (const row of branchRows)
        branchCounts.set(row.pharmacy_id, Number(row.count));

      const refillRows = await this.refills
        .createQueryBuilder('r')
        .select('r.pharmacy_id', 'pharmacy_id')
        .addSelect('COUNT(*)', 'count')
        .where('r.pharmacy_id IN (:...ids)', { ids })
        .andWhere('r.status = :status', {
          status: 'PENDING' as RefillRequestStatus,
        })
        .groupBy('r.pharmacy_id')
        .getRawMany<{ pharmacy_id: string; count: string }>();
      for (const row of refillRows)
        refillCounts.set(row.pharmacy_id, Number(row.count));
    }

    return {
      total,
      page,
      limit,
      pharmacies: rows.map((row) => ({
        pharmacy_id: row.pharmacy_id,
        name: row.name,
        license_number: row.license_number,
        is_active: row.is_active,
        verification_status: row.verification_status,
        branch_count: branchCounts.get(row.pharmacy_id) ?? 0,
        active_refill_count: refillCounts.get(row.pharmacy_id) ?? 0,
        created_at: row.created_at,
      })),
    };
  }
}
