import {
  Controller,
  Post,
  Get,
  Body,
  Headers,
  Param,
  Query,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { SymptomLogService } from '../services/symptomLog.service';
import { SymptomPlanService } from '../services/symptomPlan.service';
import { CreateSymptomLogDto } from '../dto/createSymptomLog.dto';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { UserRole } from '../../auth/enums/user-role.enum';
import { Roles } from '../../auth/decorators/roles.decorator';
import { NotFoundException } from '@nestjs/common';

@ApiTags('symptom-logs')
@ApiBearerAuth()
@Controller('symptom-logs')
@UseGuards(JwtAccessGuard, RolesGuard)
export class SymptomLogController {
  constructor(
    private readonly logService: SymptomLogService,
    private readonly planService: SymptomPlanService,
    private readonly patientAccess: PatientAccessService,
  ) {}

  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary: 'Create a mood and symptom entry',
    description:
      'Creates a manual entry when plan_id is omitted, or an entry linked to an existing symptom reminder plan when plan_id is supplied.',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Stable key for one user-confirmed save attempt. Reusing it with the same payload returns the original entry; reusing it with a different payload returns 409.',
  })
  @Post()
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER, UserRole.ADMIN)
  async createLog(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateSymptomLogDto,
    @Headers('Idempotency-Key') idempotencyKey?: string,
  ) {
    let requestedPatientId = dto.patient_id;

    if (dto.plan_id) {
      const plan = await this.planService.findById(dto.plan_id);
      if (!plan) throw new NotFoundException('Symptom plan not found');
      requestedPatientId = plan.patient_id;
    }

    // Q18: Mood and Symptoms are independently permissioned. A mood-only
    // entry (no symptom items) resolves against LOG_MOOD alone; an entry
    // with symptom items resolves against LOG_SYMPTOMS, and a mood score
    // attached to it additionally requires LOG_MOOD. Neither permission
    // silently substitutes for the other.
    const hasMood = dto.mood_score !== undefined && dto.mood_score !== null;
    const hasSymptoms = (dto.items?.length ?? 0) > 0;
    const patient = await this.patientAccess.resolvePatientForActor(
      actor,
      requestedPatientId,
      hasSymptoms || !hasMood
        ? CaregiverPermission.LOG_SYMPTOMS
        : CaregiverPermission.LOG_MOOD,
    );
    if (hasMood && hasSymptoms) {
      await this.patientAccess.resolvePatientForActor(
        actor,
        patient.patient_id,
        CaregiverPermission.LOG_MOOD,
      );
    }
    return this.logService.createLog(actor, patient, dto, idempotencyKey);
  }

  @Get('recent')
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER, UserRole.ADMIN)
  async getRecent(
    @AuthUser() actor: AuthenticatedUser,
    @Query('limit') limit = '10',
    @Query('patient_id') patientId?: string,
  ) {
    const patient = await this.patientAccess.resolvePatientForActor(
      actor,
      patientId,
      CaregiverPermission.VIEW_SYMPTOMS,
    );
    // These records may contain both mood and symptoms (including free text).
    // Until a separated projection exists, require both permissions.
    await this.patientAccess.resolvePatientForActor(
      actor,
      patient.patient_id,
      CaregiverPermission.VIEW_MOOD,
    );
    const parsedLimit = Number(limit);
    return this.logService.getRecentLogs(
      patient.patient_id,
      Number.isFinite(parsedLimit) ? parsedLimit : 10,
    );
  }

  @Get(':id')
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER, UserRole.ADMIN)
  async getById(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const log = await this.logService.findById(id);
    if (!log) throw new NotFoundException('Symptom log not found');
    await this.patientAccess.resolvePatientForActor(
      actor,
      log.patient_id,
      CaregiverPermission.VIEW_SYMPTOMS,
    );
    await this.patientAccess.resolvePatientForActor(
      actor,
      log.patient_id,
      CaregiverPermission.VIEW_MOOD,
    );
    return log;
  }
}
