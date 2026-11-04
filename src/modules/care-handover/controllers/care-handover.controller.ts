import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { AuthUser } from '../../auth/decorators/user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { CreateCareHandoverDto } from '../dto/create-care-handover.dto';
import { CareHandoverService } from '../services/care-handover.service';

@ApiTags('care-handovers')
@Controller('care-handovers')
@UseGuards(JwtAccessGuard, RolesGuard)
@ApiBearerAuth('bearer')
export class CareHandoverController {
  constructor(private readonly service: CareHandoverService) {}

  @Post()
  @Roles('patient', 'caregiver')
  create(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateCareHandoverDto,
  ) {
    return this.service.create(actor, dto);
  }

  @Get('team')
  @Roles('patient', 'caregiver')
  team(
    @AuthUser() actor: AuthenticatedUser,
    @Query('patient_id', ParseUUIDPipe) patientId: string,
  ) {
    return this.service.team(actor, patientId);
  }

  @Get()
  @Roles('patient', 'caregiver')
  list(
    @AuthUser() actor: AuthenticatedUser,
    @Query('patient_id', ParseUUIDPipe) patientId: string,
  ) {
    return this.service.list(actor, patientId);
  }

  @Get(':id')
  @Roles('patient', 'caregiver')
  getById(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.getById(actor, id);
  }

  @Post(':id/acknowledge')
  @Roles('caregiver')
  acknowledge(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.respond(actor, id, true);
  }

  @Post(':id/decline')
  @Roles('caregiver')
  decline(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.respond(actor, id, false);
  }
}
