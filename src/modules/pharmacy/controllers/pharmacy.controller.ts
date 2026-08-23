import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';

import { PharmacyManagementService } from '../services/pharmacyManagement.service';

import { CreatePharmacyDto } from '../dto/create-pharmacy.dto';
import { UpdatePharmacyDto } from '../dto/update-pharmacy.dto';
import { ListPharmaciesQueryDto } from '../dto/list-pharmacies-query.dto';

import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

@Controller('pharmacy')
export class PharmacyController {
  constructor(private readonly pharmacyService: PharmacyManagementService) {}

  @Post()
  async createPharmacy(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: CreatePharmacyDto,
  ) {
    return this.pharmacyService.createPharmacy(user.user_id, dto);
  }

  @Patch(':pharmacy_id')
  async updatePharmacy(
    @Param('pharmacy_id') pharmacy_id: string,
    @Body() dto: UpdatePharmacyDto,
  ) {
    return this.pharmacyService.updatePharmacy(pharmacy_id, dto);
  }

  @Get()
  async listPharmacies(@Query() query: ListPharmaciesQueryDto) {
    return this.pharmacyService.listPharmacies(
      query.search,
      query.is_active,
      query.page ?? 1,
      query.limit ?? 20,
    );
  }
}
