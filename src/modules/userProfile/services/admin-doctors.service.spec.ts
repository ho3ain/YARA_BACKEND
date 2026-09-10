import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';

import { Doctor } from '../../../entities/user-profiles/doctor.entity';
import { User } from '../../../entities/auth/user.entity';
import { AdminDoctorsService } from './admin-doctors.service';

const qbStub = (rows: Doctor[]) => {
  const qb: Record<string, jest.Mock> = {};
  for (const m of ['andWhere', 'orderBy', 'addOrderBy', 'take', 'skip']) {
    qb[m] = jest.fn().mockReturnThis();
  }
  qb.getManyAndCount = jest.fn().mockResolvedValue([rows, rows.length]);
  return qb;
};

describe('AdminDoctorsService (OPS-034 — work data only)', () => {
  let service: AdminDoctorsService;
  const doctorsQb = qbStub([]);
  const doctorsRepo = { createQueryBuilder: jest.fn(() => doctorsQb) };
  const usersRepo = { find: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      providers: [
        AdminDoctorsService,
        { provide: getRepositoryToken(Doctor), useValue: doctorsRepo },
        { provide: getRepositoryToken(User), useValue: usersRepo },
      ],
    }).compile();
    service = moduleRef.get(AdminDoctorsService);
  });

  it('projects WORK DATA ONLY — no email/phone/clinical keys even when the row has them', async () => {
    const row = {
      user_id: 'd-1',
      first_name: 'Sara',
      last_name: 'Ahmadi',
      license_number: 'LIC-1',
      verification_status: 'APPROVED',
      verified_at: new Date('2026-09-01'),
      verified_note: 'internal note',
      profile_picture_url: 'http://x',
    } as unknown as Doctor;
    doctorsQb.getManyAndCount.mockResolvedValue([[row], 1]);
    usersRepo.find.mockResolvedValue([
      { user_id: 'd-1', status: 'active', email: 'sara@x.invalid' },
    ]);

    const res = (await service.list({ page: 1, limit: 20 })) as {
      total: number;
      page: number;
      limit: number;
      doctors: Record<string, unknown>[];
    };

    expect(res.total).toBe(1);
    expect(res.page).toBe(1);
    expect(res.limit).toBe(20);
    expect(res.doctors[0]).toEqual({
      doctor_id: 'd-1',
      first_name: 'Sara',
      last_name: 'Ahmadi',
      license_number: 'LIC-1',
      verification_status: 'APPROVED',
      verified_at: new Date('2026-09-01'),
      account_status: 'active',
    });
    const serialized = JSON.stringify(res.doctors);
    expect(serialized).not.toContain('email');
    expect(serialized).not.toContain('sara@x.invalid');
    expect(serialized).not.toContain('verified_note');
    expect(serialized).not.toContain('profile_picture_url');
  });

  it('passes the verification_status filter and the ESCAPED name search to the query', async () => {
    doctorsQb.getManyAndCount.mockResolvedValue([[], 0]);
    usersRepo.find.mockResolvedValue([]);

    await service.list({
      page: 2,
      limit: 50,
      q: 'Da%vid_',
      verification_status: 'REJECTED',
    });

    expect(doctorsQb.andWhere).toHaveBeenCalledWith(
      'd.verification_status = :status',
      {
        status: 'REJECTED',
      },
    );
    expect(doctorsQb.andWhere).toHaveBeenCalledWith(
      expect.stringContaining("ESCAPE '\\'"),
      { pattern: '%Da\\%vid\\_%' },
    );
    expect(doctorsQb.take).toHaveBeenCalledWith(50);
    expect(doctorsQb.skip).toHaveBeenCalledWith(50); // (page 2 - 1) * 50
  });

  it('unknown account ids map to account_status null (no invention)', async () => {
    const row = {
      user_id: 'd-404',
      first_name: 'N',
      last_name: 'L',
      license_number: 'LIC-2',
      verification_status: 'PENDING',
    } as unknown as Doctor;
    doctorsQb.getManyAndCount.mockResolvedValue([[row], 1]);
    usersRepo.find.mockResolvedValue([]); // account row missing (e.g. erased)

    const res = (await service.list({})) as {
      doctors: { account_status: unknown }[];
    };
    expect(res.doctors[0].account_status).toBeNull();
  });
});
