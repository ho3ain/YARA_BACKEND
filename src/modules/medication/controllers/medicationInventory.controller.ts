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
import {ApiTags, ApiBearerAuth} from '@nestjs/swagger';
import { MedicationInventoryService } from '../services/medicationInventory.service';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { PatientContextQueryDto } from '../../userProfile/dto/patient-context-query.dto';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { Roles } from '../../auth/decorators/roles.decorator';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { CreateMedicationInventoryDto } from '../dto/create-medication-inventory.dto';

@ApiTags('medication')
@Controller('medication/my/inventory')
@UseGuards(JwtAccessGuard, RolesGuard)
@ApiBearerAuth('bearer')
export class MedicationInventoryController {
  constructor(
    private readonly service: MedicationInventoryService,
    private readonly patientAccess: PatientAccessService,
  ) {}

  @ApiBearerAuth('bearer')
  @Post()
  @Roles('patient', 'caregiver', 'pharmacist')
  async upsert(
    @AuthUser() actor: AuthenticatedUser,
    @Query() context: PatientContextQueryDto,
    @Body() dto: CreateMedicationInventoryDto,
  ) {
    const patientId = await this.patientAccess.resolvePatientIdForActor(
      actor,
      context.patient_id,
      CaregiverPermission.EDIT_MEDICATIONS,
    );
    return this.service.upsertInventory(patientId, dto);
  }

  @Get(':patientMedicationId')
  @Roles('patient', 'caregiver', 'pharmacist')
  async get(
    @AuthUser() actor: AuthenticatedUser,
    @Query() context: PatientContextQueryDto,
    @Param('patientMedicationId', ParseUUIDPipe) id: string,
  ) {
    const patientId = await this.patientAccess.resolvePatientIdForActor(
      actor,
      context.patient_id,
      CaregiverPermission.VIEW_MEDICATIONS,
    );
    return this.service.getInventory(patientId, id);
  }
}
