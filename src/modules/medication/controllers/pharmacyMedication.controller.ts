import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  UseGuards,
} from '@nestjs/common';

import { Roles } from '../../auth/decorators/roles.decorator';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';

@Controller('medication')
@UseGuards(JwtAccessGuard, RolesGuard)
export class PharmacyMedicationController {
  @Get('stats')
  @Roles('pharmacist')
  getDashboardStats() {
    return { message: 'Dashboard stats temporarily disabled after refactor' };
  }

  @Get('pharmacy/analytics')
  @Roles('pharmacist')
  getPharmacyAnalytics() {
    return {
      message: 'Pharmacy analytics temporarily disabled after refactor',
    };
  }

  @Patch('pharmacy/inventory/:id')
  @Roles('pharmacist')
  updateStock(@Param('id', ParseUUIDPipe) id: string) {
    return {
      message: 'Pharmacy stock update temporarily disabled after refactor',
      id,
    };
  }
}
