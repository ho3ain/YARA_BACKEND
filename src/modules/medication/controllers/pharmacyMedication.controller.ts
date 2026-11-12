import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotImplementedException,
  Param,
  ParseUUIDPipe,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';

import { Roles } from '../../auth/decorators/roles.decorator';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';

@ApiTags('medication')
@Controller('medication')
@UseGuards(JwtAccessGuard, ProfessionalAuthorityGuard, RolesGuard)
@ApiBearerAuth('bearer')
export class PharmacyMedicationController {
  /**
   * Stub: pharmacy dashboard stats — temporarily disabled after refactor.
   * Returns 501 Not Implemented so callers receive a clear signal
   * instead of a misleading 200 with a placeholder body.
   * Tracked for V1.1 / out-of-scope.
   */
  @ApiBearerAuth('bearer')
  @Get('stats')
  @Roles('pharmacist')
  getDashboardStats(): never {
    throw new NotImplementedException(
      'Pharmacy dashboard stats is not implemented in this release.',
    );
  }

  /**
   * Stub: pharmacy analytics — temporarily disabled after refactor.
   * Returns 501 Not Implemented. Tracked for V1.1.
   */
  @ApiBearerAuth('bearer')
  @Get('pharmacy/analytics')
  @Roles('pharmacist')
  getPharmacyAnalytics(): never {
    throw new NotImplementedException(
      'Pharmacy analytics is not implemented in this release.',
    );
  }

  /**
   * Stub: pharmacy stock update — temporarily disabled after refactor.
   * Returns 501 Not Implemented. The canonical inventory mutation
   * remains in the pharmacy module's own controller.
   * Tracked for V1.1.
   */
  @Patch('pharmacy/inventory/:id')
  @HttpCode(HttpStatus.NOT_IMPLEMENTED)
  @Roles('pharmacist')
  updateStock(@Param('id', ParseUUIDPipe) id: string): never {
    throw new NotImplementedException(
      'Pharmacy stock update via medication controller is not implemented in this release. Use the pharmacy module endpoint instead.',
    );
  }
}
