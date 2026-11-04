import {
  Body,
  Controller,
  Get,
  Headers,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiHeader } from '@nestjs/swagger';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { PatientContextQueryDto } from '../../userProfile/dto/patient-context-query.dto';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { CreateMeasurementPlanDto } from '../dto/create-plan.dto';
import { MeasurementPlanService } from '../services/measurementPlan.service';

@ApiTags('measurement')
@Controller('measurement/plans')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles('patient', 'caregiver')
@ApiBearerAuth('bearer')
export class MeasurementPlanController {
  constructor(
    private readonly service: MeasurementPlanService,
    private readonly patientAccess: PatientAccessService,
  ) {}

  @ApiBearerAuth('bearer')
  @Post()
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Optional authenticated retry key, maximum 255 characters; changing the request with the same key returns 409. Replays require current authorization.',
  })
  async create(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateMeasurementPlanDto,
    @Headers('Idempotency-Key') idempotencyKey?: string,
  ) {
    const patient = await this.patientAccess.resolvePatientForActor(
      actor,
      dto.patient_id,
      CaregiverPermission.EDIT_MEASUREMENTS,
    );
    return this.service.create(actor.user_id, patient, dto, idempotencyKey);
  }

  @Get()
  async list(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: PatientContextQueryDto,
  ) {
    const patient = await this.patientAccess.resolvePatientForActor(
      actor,
      query.patient_id,
      CaregiverPermission.VIEW_MEASUREMENTS,
    );
    return this.service.list(patient.patient_id);
  }
}
