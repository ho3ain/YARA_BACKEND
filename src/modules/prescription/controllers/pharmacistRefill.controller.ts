import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { Request } from 'express';

import { RefillManagementService } from '../services/refillManagement.service';
import { RefillDetectionService } from '../services/refillDetection.service';
import { DetectRefillDto } from '../dto/detect-refill.dto';
import { ManageRefillDto } from '../dto/manage-refill.dto';

import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';

interface JwtRequest extends Request {
  user: {
    user_id: string;
    role: string;
  };
}

@Controller('pharmacist/refills')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('PHARMACIST')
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
  getRefills(@Req() req: JwtRequest, @Query('status') status?: string) {
    return this.refillService.getPharmacistRefillRequests(
      req.user.user_id,
      status,
    );
  }

  @Post(':id/approve')
  approveRefill(
    @Req() req: JwtRequest,
    @Param('id') id: string,
    @Body(new ValidationPipe({ whitelist: true, transform: true }))
    dto: ManageRefillDto,
  ) {
    return this.refillService.approveRefill(req.user.user_id, id, dto.note);
  }

  @Post(':id/reject')
  rejectRefill(
    @Req() req: JwtRequest,
    @Param('id') id: string,
    @Body(new ValidationPipe({ whitelist: true, transform: true }))
    dto: ManageRefillDto,
  ) {
    return this.refillService.rejectRefill(req.user.user_id, id, dto.note);
  }

  @Post(':id/fulfill')
  fulfillRefill(
    @Req() req: JwtRequest,
    @Param('id') id: string,
    @Body(new ValidationPipe({ whitelist: true, transform: true }))
    dto: ManageRefillDto,
  ) {
    return this.refillService.fulfillRefill(req.user.user_id, id, dto.note);
  }
}
