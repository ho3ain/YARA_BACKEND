import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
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
import { ApplyMedicationInventoryEventDto } from '../dto/apply-medication-inventory-event.dto';
import { UpdateMedicationInventorySettingsDto } from '../dto/update-medication-inventory-settings.dto';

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
    return this.service.upsertInventory(patientId, dto, actor.user_id);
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

  @Patch(':patientMedicationId/settings')
  @Roles('patient', 'caregiver', 'pharmacist')
  async updateSettings(
    @AuthUser() actor: AuthenticatedUser,
    @Query() context: PatientContextQueryDto,
    @Param('patientMedicationId', ParseUUIDPipe) id: string,
    @Body() dto: UpdateMedicationInventorySettingsDto,
  ) {
    const patientId = await this.patientAccess.resolvePatientIdForActor(
      actor,
      context.patient_id,
      CaregiverPermission.EDIT_MEDICATIONS,
    );
    return this.service.updateInventorySettings(patientId, id, dto);
  }

  @Post(':patientMedicationId/events')
  @Roles('patient', 'caregiver', 'pharmacist')
  async applyEvent(
    @AuthUser() actor: AuthenticatedUser,
    @Query() context: PatientContextQueryDto,
    @Param('patientMedicationId', ParseUUIDPipe) id: string,
    @Body() dto: ApplyMedicationInventoryEventDto,
  ) {
    const patientId = await this.patientAccess.resolvePatientIdForActor(
      actor,
      context.patient_id,
      CaregiverPermission.EDIT_MEDICATIONS,
    );
    return this.service.applyInventoryEvent(patientId, id, dto, actor.user_id);
  }

  @Get(':patientMedicationId/events')
  @Roles('patient', 'caregiver', 'pharmacist')
  async listEvents(
    @AuthUser() actor: AuthenticatedUser,
    @Query() context: PatientContextQueryDto,
    @Param('patientMedicationId', ParseUUIDPipe) id: string,
    @Query('limit') limit?: string,
  ) {
    const patientId = await this.patientAccess.resolvePatientIdForActor(
      actor,
      context.patient_id,
      CaregiverPermission.VIEW_MEDICATIONS,
    );
    return this.service.listInventoryEvents(
      patientId,
      id,
      limit ? Number(limit) : 20,
    );
  }
}
