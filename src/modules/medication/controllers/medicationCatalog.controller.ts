import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';

import { MedicationCatalogService } from '../services/medicationCatalog.service';

import { Roles } from '../../auth/decorators/roles.decorator';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';

import { ListMedicationsQueryDto } from '../dto/list-medications-query.dto';
import { CreateMedicationDto } from '../dto/create-medication.dto';
import { UpdateMedicationDto } from '../dto/update-medication.dto';

@ApiTags('medication')
@Controller('medication/catalog')
@UseGuards(JwtAccessGuard, RolesGuard)
@ApiBearerAuth('bearer')
export class MedicationCatalogController {
  constructor(private readonly catalogService: MedicationCatalogService) {}

  @ApiBearerAuth('bearer')
  @Get()
  @Roles('patient', 'caregiver', 'pharmacist')
  listMedications(@Query() query: ListMedicationsQueryDto) {
    return this.catalogService.listMedications(query);
  }

  @Get(':medicationId/conditions')
  @Roles('patient', 'caregiver', 'pharmacist')
  listIndications(@Param('medicationId', ParseUUIDPipe) medicationId: string) {
    return this.catalogService.listIndications(medicationId);
  }

  @ApiBearerAuth('bearer')
  @Get(':medicationId')
  @Roles('patient', 'caregiver', 'pharmacist')
  getMedication(@Param('medicationId', ParseUUIDPipe) medicationId: string) {
    return this.catalogService.getMedicationById(medicationId);
  }

  @ApiBearerAuth('bearer')
  @Post()
  @UseGuards(ProfessionalAuthorityGuard)
  @Roles('pharmacist')
  createMedication(@Body() dto: CreateMedicationDto) {
    return this.catalogService.createMedication(dto);
  }

  @Patch(':medicationId')
  @UseGuards(ProfessionalAuthorityGuard)
  @Roles('pharmacist')
  updateMedication(
    @Param('medicationId', ParseUUIDPipe) medicationId: string,
    @Body() dto: UpdateMedicationDto,
  ) {
    return this.catalogService.updateMedication(medicationId, dto);
  }

  @Delete(':medicationId')
  @UseGuards(ProfessionalAuthorityGuard)
  @Roles('pharmacist')
  deleteMedication(@Param('medicationId', ParseUUIDPipe) medicationId: string) {
    return this.catalogService.deleteMedication(medicationId);
  }
}
