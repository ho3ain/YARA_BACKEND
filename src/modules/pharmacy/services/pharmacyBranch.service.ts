import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { PharmacyBranch } from '../../../entities/pharmacy/pharmacy-branch.entity';
import { CreatePharmacyBranchDto } from '../dto/create-branch.dto';
import { PharmacyManagementService } from './pharmacyManagement.service';

@Injectable()
export class PharmacyBranchService {
  constructor(
    @InjectRepository(PharmacyBranch)
    private readonly branchRepo: Repository<PharmacyBranch>,

    private readonly pharmacyService: PharmacyManagementService,
  ) {}

  async createBranch(dto: CreatePharmacyBranchDto) {
    await this.pharmacyService.getPharmacyOrFail(dto.pharmacy_id);

    const branch = this.branchRepo.create(dto);

    return this.branchRepo.save(branch);
  }

  async listBranchesByPharmacy(pharmacy_id: string) {
    return this.branchRepo.find({
      where: { pharmacy_id },
      order: { created_at: 'DESC' },
    });
  }
}
