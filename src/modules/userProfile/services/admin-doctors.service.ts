import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Doctor } from '../../../entities/user-profiles/doctor.entity';
import { User } from '../../../entities/auth/user.entity';

/**
 * OPS-034 — admin doctors roster (orgs.read). Professional/work data only:
 * name, license, verification state and the linked account status. No email,
 * no phone, no clinical fields — the roster is NOT a user search (that is
 * /admin/users under users.read with its own PII gating).
 */
export interface AdminDoctorsQuery {
  page?: number;
  limit?: number;
  q?: string;
  verification_status?: string;
}

const ACCOUNT_STATUSES = new Set(['active', 'suspended']);

@Injectable()
export class AdminDoctorsService {
  constructor(
    @InjectRepository(Doctor)
    private readonly doctors: Repository<Doctor>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
  ) {}

  async list(dto: AdminDoctorsQuery): Promise<Record<string, unknown>> {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    const qb = this.doctors
      .createQueryBuilder('d')
      .orderBy('d.last_name', 'ASC')
      .addOrderBy('d.first_name', 'ASC')
      .addOrderBy('d.user_id', 'ASC')
      .take(limit)
      .skip((page - 1) * limit);

    if (dto.verification_status) {
      qb.andWhere('d.verification_status = :status', {
        status: dto.verification_status,
      });
    }

    const q = dto.q?.trim();
    if (q) {
      const escaped = q.replace(/[\\%_]/g, (c) => `\\${c}`);
      qb.andWhere(
        `(d.first_name ILIKE :pattern ESCAPE '\\' OR d.last_name ILIKE :pattern ESCAPE '\\')`,
        { pattern: `%${escaped}%` },
      );
    }

    const [rows, total] = await qb.getManyAndCount();

    // Account status via one bounded lookup for the page (no N+1, no join on
    // the auth schema from the roster query itself).
    const userIds = rows.map((row) => row.user_id);
    const accountRows = userIds.length
      ? await this.users.find({
          select: ['user_id', 'status'],
          where: userIds.map((user_id) => ({ user_id })),
        })
      : [];
    const statusByUser = new Map(
      accountRows
        .filter((row) => ACCOUNT_STATUSES.has(row.status))
        .map((row) => [row.user_id, row.status]),
    );

    return {
      total,
      page,
      limit,
      doctors: rows.map((row) => ({
        doctor_id: row.user_id,
        first_name: row.first_name,
        last_name: row.last_name,
        license_number: row.license_number,
        verification_status: row.verification_status,
        verified_at: row.verified_at,
        account_status: statusByUser.get(row.user_id) ?? null,
      })),
    };
  }
}
