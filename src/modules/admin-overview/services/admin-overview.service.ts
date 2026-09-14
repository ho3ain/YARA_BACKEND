import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { User } from '../../../entities/auth/user.entity';
import { Pharmacy } from '../../../entities/pharmacy/pharmacy.entity';
import { Doctor } from '../../../entities/user-profiles/doctor.entity';
import { RefillRequest } from '../../../entities/medication/refill-request.entity';
import { ContentArticle } from '../../content/entities/content-article.entity';
import { ContentArticleStatus } from '../../content/enums/content-status.enum';
import { AdminOverviewQueryDto } from '../dtos/admin-overview.dto';

export interface AdminOverviewResponse {
  users: {
    total: number;
    active: number;
    /** Accounts created inside [from, to] (inclusive; default last 30 days). */
    new_in_range: number;
    range: { from: string; to: string };
  };
  content: { published: number; scheduled: number };
  refills: { pending: number };
  pharmacies: { active: number };
  /**
   * OPS-013 foundation EXISTS (user_profiles.doctors), so this KPI is real:
   * a doctor counts as active when the doctor profile has APPROVED
   * verification (OPS-014 workflow) AND the linked account is active.
   */
  doctors: { active: number };
  /**
   * Operational alert surface, defined from REAL rows only: the number of
   * verification cases (doctors + pharmacies) sitting in PENDING — the same
   * queue the admin verification workflow (OPS-014) serves. No other
   * "alert" source exists yet, so none is fabricated.
   */
  alerts: { pending_verifications: number };
}

const DEFAULT_RANGE_DAYS = 30;

/**
 * OPS-030 — data-backed admin overview.
 *
 * Every number is one aggregate `COUNT` over the real table (or a grouped
 * join for doctors); no entity row is ever loaded into memory to be counted.
 * The fixed set of independent counts runs CONCURRENTLY (Promise.all) — this
 * is a bounded fan-out of 8 statements, not an N+1 (no per-row queries).
 *
 * CACHE: deliberately none (v1). The roadmap allows a short-lived cache but
 * prefers correct uncached queries when cache infrastructure would add
 * complexity: each query is an indexed/plain aggregate over small tables, a
 * cached response would make the e2e "KPI == SQL count" contract racy, and a
 * `stale` path that can serve old numbers is exactly the kind of silent
 * fallback this phase forbids. Revisit with a real need.
 *
 * AUDIT: no audit event is written for this read — it is read-only,
 * fully aggregate, contains no PII and no individual health record; there is
 * nothing to account for per-subject. (OPS-030 report documents this.)
 */
@Injectable()
export class AdminOverviewService {
  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,
    @InjectRepository(ContentArticle)
    private readonly articles: Repository<ContentArticle>,
    @InjectRepository(RefillRequest)
    private readonly refills: Repository<RefillRequest>,
    @InjectRepository(Pharmacy)
    private readonly pharmacies: Repository<Pharmacy>,
    @InjectRepository(Doctor)
    private readonly doctors: Repository<Doctor>,
  ) {}

  async overview(dto: AdminOverviewQueryDto): Promise<AdminOverviewResponse> {
    const to = dto.to ? new Date(dto.to) : new Date();
    const from = dto.from
      ? new Date(dto.from)
      : new Date(to.getTime() - DEFAULT_RANGE_DAYS * 24 * 60 * 60 * 1000);

    if (
      Number.isNaN(from.getTime()) ||
      Number.isNaN(to.getTime()) ||
      from > to
    ) {
      throw new BadRequestException(
        'from must be an ISO-8601 timestamp not after to',
      );
    }

    const [
      usersTotal,
      usersActive,
      usersNewInRange,
      contentPublished,
      contentScheduled,
      refillsPending,
      pharmaciesActive,
      doctorsActive,
      verificationsPendingDoctors,
      verificationsPendingPharmacies,
    ] = await Promise.all([
      this.users.count(),
      this.users.count({ where: { status: 'active' } }),
      this.users
        .createQueryBuilder('u')
        .where('u.created_at >= :from', { from })
        .andWhere('u.created_at <= :to', { to })
        .getCount(),
      this.articles.count({
        where: { status: ContentArticleStatus.PUBLISHED },
      }),
      this.articles.count({
        where: { status: ContentArticleStatus.SCHEDULED },
      }),
      this.refills.count({ where: { status: 'PENDING' } }),
      this.pharmacies.count({ where: { is_active: true } }),
      this.doctors
        .createQueryBuilder('d')
        .innerJoin(User, 'u', 'u.user_id = d.user_id')
        .where('d.verification_status = :verified', { verified: 'APPROVED' })
        .andWhere('u.status = :active', { active: 'active' })
        .getCount(),
      this.doctors.count({ where: { verification_status: 'PENDING' } }),
      this.pharmacies.count({ where: { verification_status: 'PENDING' } }),
    ]);

    return {
      users: {
        total: usersTotal,
        active: usersActive,
        new_in_range: usersNewInRange,
        range: { from: from.toISOString(), to: to.toISOString() },
      },
      content: { published: contentPublished, scheduled: contentScheduled },
      refills: { pending: refillsPending },
      pharmacies: { active: pharmaciesActive },
      doctors: { active: doctorsActive },
      alerts: {
        pending_verifications:
          verificationsPendingDoctors + verificationsPendingPharmacies,
      },
    };
  }
}
