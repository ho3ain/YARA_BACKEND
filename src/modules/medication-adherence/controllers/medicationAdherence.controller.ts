import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { AdherenceQueryDto } from '../dto/adherence-query.dto';
import { MedicationAdherenceAccessService } from '../services/medicationAdherenceAccess.service';
import { MedicationAdherenceAnalyticsService } from '../services/medicationAdherenceAnalytics.service';
import { MedicationAdherenceQueryService } from '../services/medicationAdherenceQuery.service';

@Controller('medication-adherence')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles('patient', 'caregiver', 'pharmacist')
export class MedicationAdherenceController {
  constructor(
    private readonly analyticsService: MedicationAdherenceAnalyticsService,
    private readonly queryService: MedicationAdherenceQueryService,
    private readonly accessService: MedicationAdherenceAccessService,
  ) {}

  @Get(':patientMedicationId/summary')
  async getSummary(
    @AuthUser() actor: AuthenticatedUser,
    @Param('patientMedicationId', ParseUUIDPipe) patientMedicationId: string,
  ) {
    await this.accessService.ensureReadAccess(actor, patientMedicationId);
    return this.analyticsService.getAdherenceSummary(patientMedicationId);
  }

  @Get(':patientMedicationId/timeline')
  async getTimeline(
    @AuthUser() actor: AuthenticatedUser,
    @Param('patientMedicationId', ParseUUIDPipe) patientMedicationId: string,
    @Query() query: AdherenceQueryDto,
  ) {
    await this.accessService.ensureReadAccess(actor, patientMedicationId);
    return this.queryService.getPatientAdherence(patientMedicationId, query);
  }

  @Get(':patientMedicationId/weekly-report')
  async getWeeklyReport(
    @AuthUser() actor: AuthenticatedUser,
    @Param('patientMedicationId', ParseUUIDPipe) patientMedicationId: string,
  ) {
    await this.accessService.ensureReadAccess(actor, patientMedicationId);
    return this.analyticsService.getWeeklyReport(patientMedicationId);
  }

  @Get(':patientMedicationId/monthly-report')
  async getMonthlyReport(
    @AuthUser() actor: AuthenticatedUser,
    @Param('patientMedicationId', ParseUUIDPipe) patientMedicationId: string,
  ) {
    await this.accessService.ensureReadAccess(actor, patientMedicationId);
    return this.analyticsService.getMonthlyReport(patientMedicationId);
  }

  @Get(':patientMedicationId/status-counts')
  async getStatusCounts(
    @AuthUser() actor: AuthenticatedUser,
    @Param('patientMedicationId', ParseUUIDPipe) patientMedicationId: string,
    @Query() query: AdherenceQueryDto,
  ) {
    await this.accessService.ensureReadAccess(actor, patientMedicationId);
    return this.queryService.getStatusCounts(
      patientMedicationId,
      query.from ? new Date(query.from) : undefined,
      query.to ? new Date(query.to) : undefined,
    );
  }
}
