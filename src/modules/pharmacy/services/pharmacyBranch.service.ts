import { Injectable, ForbiddenException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { PharmacyBranch } from '../../../entities/pharmacy/pharmacy-branch.entity';
import { CreatePharmacyBranchDto } from '../dto/create-branch.dto';
import { PharmacyManagementService } from './pharmacyManagement.service';

/**
 * PharmacyBranch Service (PHA-003).
 *
 * Cross-pharmacy branch creation is rejected by the parent service.
 * Branches are owned by exactly one Pharmacy; the parent_id FK
 * is required.
 */
@Injectable()
export class PharmacyBranchService {
  constructor(
    @InjectRepository(PharmacyBranch)
    private readonly branchRepo: Repository<PharmacyBranch>,
    private readonly pharmacyService: PharmacyManagementService,
  ) {}

  async createBranch(actorUserId: string, dto: CreatePharmacyBranchDto) {
    const pharmacy = await this.pharmacyService.getPharmacyOrFail(
      dto.pharmacy_id,
    );
    // PHA-003: only the owning pharmacist may create branches.
    await this.pharmacyService.assertOwnedByUser(actorUserId, pharmacy);

    const branch = this.branchRepo.create({
      pharmacy_id: dto.pharmacy_id,
      branch_name: dto.branch_name,
      address: dto.address ?? null,
      phone_number: dto.phone_number ?? null,
      latitude: dto.latitude ? String(dto.latitude) : null,
      longitude: dto.longitude ? String(dto.longitude) : null,
    });
    return this.branchRepo.save(branch);
  }

  async listBranchesByPharmacy(pharmacy_id: string) {
    return this.branchRepo.find({
      where: { pharmacy_id },
      order: { created_at: 'DESC' },
    });
  }
}
