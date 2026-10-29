import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  Patch,
  Query,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';

import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { SymptomPlanService } from '../services/symptomPlan.service';
import { SymptomCatalogService } from '../services/symptomCatalog.service';
import { CreateSymptomPlanDto } from '../dto/createSymptomPlan.dto';
import { UpdateSymptomPlanDto } from '../dto/updateSymptomPlan.dto';
import { SymptomCatalogQueryDto } from '../dto/symptomCatalogQuery.dto';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { UserRole } from '../../auth/enums/user-role.enum';
import { Roles } from '../../auth/decorators/roles.decorator';

@ApiTags('symptoms')
@ApiBearerAuth()
@Controller('symptoms')
@UseGuards(JwtAccessGuard, RolesGuard)
export class SymptomController {
  constructor(
    private readonly planService: SymptomPlanService,
    private readonly catalogService: SymptomCatalogService,
    private readonly patientAccess: PatientAccessService,
  ) {}

  /**
   * Catalog categories with symptom counts. The App builds its category
   * filter from this response instead of hard-coding Persian category names.
   */
  @ApiBearerAuth('bearer')
  @Get('categories')
  @Roles(UserRole.PATIENT, UserRole.ADMIN, UserRole.CAREGIVER)
  async getCategories() {
    return this.catalogService.findCategories();
  }

  @ApiBearerAuth('bearer')
  @Get('catalog')
  @Roles(UserRole.PATIENT, UserRole.ADMIN, UserRole.CAREGIVER)
  async getCatalog(@Query() query: SymptomCatalogQueryDto) {
    const options = {
      categoryId: query.category_id ?? null,
      limit: query.limit ?? null,
      offset: query.offset ?? null,
    };
    const searchText = query.q?.trim();
    if (searchText) return this.catalogService.search(searchText, options);
    return this.catalogService.findAll(options);
  }

  @ApiBearerAuth('bearer')
  @Get('catalog/search')
  @Roles(UserRole.PATIENT, UserRole.ADMIN, UserRole.CAREGIVER)
  async search(@Query() query: SymptomCatalogQueryDto) {
    return this.catalogService.search(query.q, {
      categoryId: query.category_id ?? null,
      limit: query.limit ?? null,
      offset: query.offset ?? null,
    });
  }

  @ApiBearerAuth('bearer')
  @Post('plans')
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER, UserRole.ADMIN)
  async createPlan(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateSymptomPlanDto,
  ) {
    const patient = await this.patientAccess.resolvePatientForActor(
      actor,
      dto.patient_id,
      CaregiverPermission.EDIT_SYMPTOMS,
    );
    return this.planService.createPlan(actor, patient, dto);
  }

  @Get('plans')
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER, UserRole.ADMIN)
  async listMyPlans(
    @AuthUser() actor: AuthenticatedUser,
    @Query('patient_id') patientId?: string,
  ) {
    const patient = await this.patientAccess.resolvePatientForActor(
      actor,
      patientId,
      CaregiverPermission.VIEW_SYMPTOMS,
    );
    return this.planService.findByPatient(patient.patient_id);
  }

  @Get('plans/:id')
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER, UserRole.ADMIN)
  async getPlan(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const plan = await this.planService.findOne(id);
    await this.patientAccess.resolvePatientForActor(
      actor,
      plan.patient_id,
      CaregiverPermission.VIEW_SYMPTOMS,
    );
    return plan;
  }

  @Patch('plans/:id')
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER, UserRole.ADMIN)
  async updatePlan(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateSymptomPlanDto,
  ) {
    const existing = await this.planService.findOne(id);
    const patient = await this.patientAccess.resolvePatientForActor(
      actor,
      existing.patient_id,
      CaregiverPermission.EDIT_SYMPTOMS,
    );
    return this.planService.updatePlan(actor, patient, id, dto);
  }

  @Patch('plans/:id/deactivate')
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER, UserRole.ADMIN)
  async deactivatePlan(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const existing = await this.planService.findOne(id);
    await this.patientAccess.resolvePatientForActor(
      actor,
      existing.patient_id,
      CaregiverPermission.EDIT_SYMPTOMS,
    );
    return this.planService.deactivate(actor, id);
  }
}
