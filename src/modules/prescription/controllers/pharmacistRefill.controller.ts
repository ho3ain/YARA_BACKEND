import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { RefillManagementService } from '../services/refillManagement.service';
import { RefillDetectionService } from '../services/refillDetection.service';
import { DetectRefillDto } from '../dto/detect-refill.dto';
import { ManageRefillDto } from '../dto/manage-refill.dto';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

@ApiTags('prescription')
@ApiBearerAuth('bearer')
@Controller('pharmacist/refills')
@UseGuards(JwtAuthGuard, ProfessionalAuthorityGuard, RolesGuard)
@Roles('pharmacist')
export class PharmacistRefillController {
  constructor(
    private readonly refillService: RefillManagementService,
    private readonly detectionService: RefillDetectionService,
  ) {}

  @Post('detect')
  detectRefills(
    @Body(new ValidationPipe({ whitelist: true, transform: true }))
    dto: DetectRefillDto,
  ) {
    return this.detectionService.detectRefillNeeds(dto);
  }

  @Get()
  getRefills(
    @AuthUser() actor: AuthenticatedUser,
    @Query('status') status?: string,
  ) {
    return this.refillService.getPharmacistRefillRequests(
      actor.user_id,
      status,
    );
  }

  @Post(':id/approve')
  approveRefill(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ValidationPipe({ whitelist: true, transform: true }))
    dto: ManageRefillDto,
  ) {
    return this.refillService.approveRefill(
      actor.user_id,
      id,
      dto.reason ?? dto.note,
    );
  }

  @Post(':id/reject')
  rejectRefill(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ValidationPipe({ whitelist: true, transform: true }))
    dto: ManageRefillDto,
  ) {
    return this.refillService.rejectRefill(
      actor.user_id,
      id,
      dto.reason ?? dto.note,
    );
  }

  @Post(':id/fulfill')
  fulfillRefill(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ValidationPipe({ whitelist: true, transform: true }))
    dto: ManageRefillDto,
  ) {
    return this.refillService.fulfillRefill(
      actor.user_id,
      id,
      dto.reason ?? dto.note,
    );
  }
}
