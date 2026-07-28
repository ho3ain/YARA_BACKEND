import { Body, Controller, Get, Param, Post } from '@nestjs/common';

import { PharmacyBranchService } from '../services/pharmacyBranch.service';
import { CreatePharmacyBranchDto } from '../dto/create-branch.dto';

@Controller('pharmacy/branch')
export class PharmacyBranchController {
  constructor(private readonly branchService: PharmacyBranchService) {}

  @Post()
  async createBranch(@Body() dto: CreatePharmacyBranchDto) {
    return this.branchService.createBranch(dto);
  }

  @Get('by-pharmacy/:pharmacy_id')
  async listBranchesByPharmacy(@Param('pharmacy_id') pharmacy_id: string) {
    return this.branchService.listBranchesByPharmacy(pharmacy_id);
  }
}
