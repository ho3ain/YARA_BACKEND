import { Body, Controller, Headers, Post, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiHeader } from '@nestjs/swagger';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { LogActivityDto } from '../dto/logActivity.dto';
import { ActivityLogService } from '../services/activityLog.service';

@ApiTags('activity')
@Controller('activities/logs')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles('patient', 'caregiver')
export class ActivityLogController {
  constructor(
    private readonly logs: ActivityLogService,
    private readonly access: PatientAccessService,
  ) {}

  @ApiBearerAuth('bearer')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Optional stable key for one save attempt. Same actor and payload replay the original record; a different payload conflicts. Current authorization is rechecked.',
  })
  @Post()
  async log(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: LogActivityDto,
    @Headers('Idempotency-Key') idempotencyKey?: string,
  ) {
    const patient = await this.access.resolvePatientForActor(
      actor,
      dto.patient_id,
      CaregiverPermission.LOG_ACTIVITIES,
    );
    return this.logs.logActivity(actor, patient, dto, idempotencyKey);
  }
}
