import { Body, Controller, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { RefillRequestService } from '../services/refillRequest.service';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { PatientContextQueryDto } from '../../userProfile/dto/patient-context-query.dto';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { Roles } from '../../auth/decorators/roles.decorator';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { CreateRefillRequestDto } from '../dto/create-refill-request.dto';

@ApiTags('medication')
@Controller('medication/my/refill-requests')
@UseGuards(JwtAccessGuard, RolesGuard)
export class RefillRequestController {
  constructor(
    private readonly service: RefillRequestService,
    private readonly patientAccess: PatientAccessService,
  ) {}

  @ApiBearerAuth('bearer')
  @Post()
  @Roles('patient', 'caregiver')
  async create(
    @AuthUser() actor: AuthenticatedUser,
    @Query() context: PatientContextQueryDto,
    @Body() dto: CreateRefillRequestDto,
  ) {
    const patientId = await this.patientAccess.resolvePatientIdForActor(
      actor,
      context.patient_id,
      CaregiverPermission.EDIT_MEDICATIONS,
    );
    return this.service.createRefillRequest(patientId, dto);
  }
}
