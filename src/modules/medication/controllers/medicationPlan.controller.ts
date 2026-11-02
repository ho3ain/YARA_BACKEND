import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOkResponse } from '@nestjs/swagger';
import { MedicationPlanService } from '../services/medicationPlan.service';
import { MedicationPlanPreviewService } from '../services/medicationPlanPreview.service';
import { PreviewMedicationPlanScheduleDto } from '../dto/preview-medication-plan-schedule.dto';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { PatientContextQueryDto } from '../../userProfile/dto/patient-context-query.dto';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { Roles } from '../../auth/decorators/roles.decorator';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { CreateMedicationPlanDto } from '../dto/create-medication-plan.dto';
import { UpdateMedicationPlanDto } from '../dto/update-medication-plan.dto';

@ApiTags('medication')
@Controller('medication/my/plans')
@UseGuards(JwtAccessGuard, RolesGuard)
@ApiBearerAuth('bearer')
export class MedicationPlanController {
  constructor(
    private readonly service: MedicationPlanService,
    private readonly previewService: MedicationPlanPreviewService,
    private readonly patientAccess: PatientAccessService,
  ) {}

  @ApiBearerAuth('bearer')
  @Post('schedule-preview')
  @HttpCode(200)
  @Roles('patient', 'caregiver', 'pharmacist')
  @ApiOkResponse({
    description:
      'Next scheduled doses computed by the canonical reminder engine (same pipeline as real occurrence generation)',
  })
  async schedulePreview(
    @AuthUser() actor: AuthenticatedUser,
    @Query() context: PatientContextQueryDto,
    @Body() dto: PreviewMedicationPlanScheduleDto,
  ) {
    const patientId = await this.resolvePatientId(
      actor,
      context,
      CaregiverPermission.VIEW_MEDICATIONS,
    );
    return this.previewService.preview(patientId, dto, 5);
  }

  private resolvePatientId(
    actor: AuthenticatedUser,
    context: PatientContextQueryDto,
    permission: CaregiverPermission,
  ) {
    return this.patientAccess.resolvePatientIdForActor(
      actor,
      context.patient_id,
      permission,
    );
  }

  /** Resolve the actual scheduling zone only for actors who may edit this
   * patient's medications. The app uses this before moving a local draft. */
  @Get('effective-timezone')
  @Roles('patient', 'caregiver', 'pharmacist')
  async effectiveTimezone(
    @AuthUser() actor: AuthenticatedUser,
    @Query() context: PatientContextQueryDto,
  ): Promise<{ timezone: string }> {
    const patientId = await this.resolvePatientId(
      actor,
      context,
      CaregiverPermission.MANAGE_MEDICATION_PLAN,
    );
    return { timezone: await this.previewService.resolveTimezone(patientId) };
  }

  @ApiBearerAuth('bearer')
  @Get()
  @Roles('patient', 'caregiver', 'pharmacist')
  async list(
    @AuthUser() actor: AuthenticatedUser,
    @Query() context: PatientContextQueryDto,
  ) {
    return this.service.listMedicationPlans(
      await this.resolvePatientId(
        actor,
        context,
        CaregiverPermission.VIEW_MEDICATIONS,
      ),
    );
  }

  @Post()
  @Roles('patient', 'caregiver', 'pharmacist')
  async create(
    @AuthUser() actor: AuthenticatedUser,
    @Query() context: PatientContextQueryDto,
    @Body() dto: CreateMedicationPlanDto,
  ) {
    return this.service.createMedicationPlan(
      await this.resolvePatientId(
        actor,
        context,
        CaregiverPermission.MANAGE_MEDICATION_PLAN,
      ),
      dto,
    );
  }

  @Patch(':planId')
  @Roles('patient', 'caregiver', 'pharmacist')
  async update(
    @AuthUser() actor: AuthenticatedUser,
    @Query() context: PatientContextQueryDto,
    @Param('planId', ParseUUIDPipe) planId: string,
    @Body() dto: UpdateMedicationPlanDto,
  ) {
    return this.service.updateMedicationPlan(
      await this.resolvePatientId(
        actor,
        context,
        CaregiverPermission.MANAGE_MEDICATION_PLAN,
      ),
      planId,
      dto,
    );
  }

  @Delete(':planId')
  @Roles('patient', 'caregiver', 'pharmacist')
  async delete(
    @AuthUser() actor: AuthenticatedUser,
    @Query() context: PatientContextQueryDto,
    @Param('planId', ParseUUIDPipe) planId: string,
  ) {
    return this.service.deleteMedicationPlan(
      await this.resolvePatientId(
        actor,
        context,
        CaregiverPermission.MANAGE_MEDICATION_PLAN,
      ),
      planId,
    );
  }
}
