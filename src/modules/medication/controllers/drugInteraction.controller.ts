import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { DrugInteractionService } from '../services/drugInteraction.service';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { PatientContextQueryDto } from '../../userProfile/dto/patient-context-query.dto';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { Roles } from '../../auth/decorators/roles.decorator';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';

@ApiTags('medication')
@Controller('medication/my/interactions')
@UseGuards(JwtAccessGuard, RolesGuard)
export class DrugInteractionController {
  constructor(
    private readonly service: DrugInteractionService,
    private readonly patientAccess: PatientAccessService,
  ) {}

  @ApiBearerAuth('bearer')
  @Get(':medicationId')
  @Roles('patient', 'caregiver', 'pharmacist')
  async check(
    @AuthUser() actor: AuthenticatedUser,
    @Query() context: PatientContextQueryDto,
    @Param('medicationId', ParseUUIDPipe) id: string,
  ) {
    const patientId = await this.patientAccess.resolvePatientIdForActor(
      actor,
      context.patient_id,
      CaregiverPermission.VIEW_MEDICATIONS,
    );
    return this.service.checkInteractionsForNewMedication(patientId, id);
  }
}
