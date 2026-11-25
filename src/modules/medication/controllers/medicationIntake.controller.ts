import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiHeader } from '@nestjs/swagger';
import { MedicationIntakeService } from '../services/medicationIntake.service';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { PatientContextQueryDto } from '../../userProfile/dto/patient-context-query.dto';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { Roles } from '../../auth/decorators/roles.decorator';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RecordIntakeDto } from '../dto/record-intake.dto';
import { ListIntakeLogsQueryDto } from '../dto/list-intake-logs-query.dto';

@ApiTags('medication')
@Controller('medication/my')
@UseGuards(JwtAccessGuard, RolesGuard)
@ApiBearerAuth('bearer')
export class MedicationIntakeController {
  constructor(
    private readonly service: MedicationIntakeService,
    private readonly patientAccess: PatientAccessService,
  ) {}

  @ApiBearerAuth('bearer')
  @Get('intake-logs/:patientMedicationId')
  @Roles('patient', 'caregiver', 'pharmacist')
  async listLogs(
    @AuthUser() actor: AuthenticatedUser,
    @Param('patientMedicationId', ParseUUIDPipe) patientMedicationId: string,
    @Query() query: ListIntakeLogsQueryDto,
  ) {
    const { patient_id, ...filters } = query;
    const patientId = await this.patientAccess.resolvePatientIdForActor(
      actor,
      patient_id,
      CaregiverPermission.VIEW_MEDICATIONS,
    );
    return this.service.listIntakeLogs(patientId, patientMedicationId, filters);
  }

  @ApiBearerAuth('bearer')
  @Get('injections')
  @Roles('patient', 'caregiver', 'pharmacist')
  async listInjections(
    @AuthUser() actor: AuthenticatedUser,
    @Query() context: PatientContextQueryDto,
  ) {
    const patientId = await this.patientAccess.resolvePatientIdForActor(
      actor,
      context.patient_id,
      CaregiverPermission.VIEW_ADHERENCE,
    );
    return this.service.getPatientInjectionHistory(patientId, actor.user_id);
  }

  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Optional stable key for one save attempt. Same actor and payload replay the original record; a different payload conflicts. Current authorization is rechecked.',
  })
  @Post('intake')
  @Roles('patient', 'caregiver')
  async record(
    @AuthUser() actor: AuthenticatedUser,
    @Query() context: PatientContextQueryDto,
    @Body() dto: RecordIntakeDto,
    @Headers('Idempotency-Key') idempotencyKey?: string,
  ) {
    const patientId = await this.patientAccess.resolvePatientIdForActor(
      actor,
      context.patient_id,
      CaregiverPermission.LOG_MEDICATIONS,
    );
    return this.service.recordIntake(
      patientId,
      actor.user_id,
      dto,
      idempotencyKey,
    );
  }

  @ApiBearerAuth('bearer')
  @Post('intake/:logId/void')
  @Roles('patient', 'caregiver')
  async voidIntake(
    @AuthUser() actor: AuthenticatedUser,
    @Param('logId', ParseUUIDPipe) logId: string,
    @Query() context: PatientContextQueryDto,
  ) {
    const patientId = await this.patientAccess.resolvePatientIdForActor(
      actor,
      context.patient_id,
      CaregiverPermission.LOG_MEDICATIONS,
    );
    return this.service.voidIntake(patientId, actor.user_id, logId);
  }
}
