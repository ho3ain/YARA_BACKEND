import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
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
  ValidationPipe,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

import {
  PrescriptionTemplateRow,
  PrescriptionTemplateService,
} from '../services/prescriptionTemplate.service';
import { CreatePrescriptionTemplateDto } from '../dto/create-prescription-template.dto';
import { UpdatePrescriptionTemplateDto } from '../dto/update-prescription-template.dto';
import { DuplicatePrescriptionTemplateDto } from '../dto/duplicate-prescription-template.dto';
import { ListPrescriptionTemplatesQueryDto } from '../dto/list-prescription-templates-query.dto';
import { SetTemplateFavoriteDto } from '../dto/set-template-favorite.dto';

const VALIDATION = new ValidationPipe({ whitelist: true, transform: true });

/**
 * Pharmacist prescription templates — QUICK PRESCRIPTION.
 *
 * Authorization is identical in shape to the existing pharmacist prescription
 * surface (JwtAuthGuard + RolesGuard + @Roles('pharmacist')); ownership is
 * enforced inside the service on EVERY query, so a template that belongs to
 * another pharmacist is a 404 — no IDOR and no existence leak (§38, §39).
 *
 * These endpoints are productivity storage. They carry no patient identity,
 * perform no clinical reasoning and never modify a prescription (§2.1, §11).
 */
@ApiTags('prescription')
@ApiBearerAuth('bearer')
@Controller('pharmacist/prescription-templates')
@UseGuards(JwtAuthGuard, ProfessionalAuthorityGuard, RolesGuard)
@Roles('pharmacist')
export class PharmacistPrescriptionTemplateController {
  constructor(private readonly templates: PrescriptionTemplateService) {}

  @Get()
  @ApiOperation({
    summary: "List the acting pharmacist's prescription templates",
  })
  list(
    @AuthUser() actor: AuthenticatedUser,
    @Query(VALIDATION) dto: ListPrescriptionTemplatesQueryDto,
  ): Promise<PrescriptionTemplateRow[]> {
    return this.templates.list(actor.user_id, dto);
  }

  @Post()
  @ApiOperation({ summary: 'Create a prescription template' })
  create(
    @AuthUser() actor: AuthenticatedUser,
    @Body(VALIDATION) dto: CreatePrescriptionTemplateDto,
  ): Promise<PrescriptionTemplateRow> {
    return this.templates.create(actor.user_id, dto);
  }

  @Patch(':templateId')
  @ApiOperation({ summary: 'Update a template (name and/or items)' })
  update(
    @AuthUser() actor: AuthenticatedUser,
    @Param('templateId', ParseUUIDPipe) templateId: string,
    @Body(VALIDATION) dto: UpdatePrescriptionTemplateDto,
  ): Promise<PrescriptionTemplateRow> {
    return this.templates.update(actor.user_id, templateId, dto);
  }

  @Post(':templateId/duplicate')
  @ApiOperation({ summary: 'Duplicate a template' })
  duplicate(
    @AuthUser() actor: AuthenticatedUser,
    @Param('templateId', ParseUUIDPipe) templateId: string,
    @Body(VALIDATION) dto: DuplicatePrescriptionTemplateDto,
  ): Promise<PrescriptionTemplateRow> {
    return this.templates.duplicate(actor.user_id, templateId, dto?.name);
  }

  @Post(':templateId/archive')
  @ApiOperation({ summary: 'Archive a template (soft delete)' })
  archive(
    @AuthUser() actor: AuthenticatedUser,
    @Param('templateId', ParseUUIDPipe) templateId: string,
  ): Promise<PrescriptionTemplateRow> {
    return this.templates.archive(actor.user_id, templateId);
  }

  @Post(':templateId/favorite')
  @ApiOperation({ summary: 'Set the favorite state of a template' })
  setFavorite(
    @AuthUser() actor: AuthenticatedUser,
    @Param('templateId', ParseUUIDPipe) templateId: string,
    @Body(VALIDATION) dto: SetTemplateFavoriteDto,
  ): Promise<PrescriptionTemplateRow> {
    return this.templates.setFavorite(
      actor.user_id,
      templateId,
      dto.is_favorite,
    );
  }

  @Post(':templateId/use')
  @ApiOperation({ summary: 'Record that a template was applied to a draft' })
  markUsed(
    @AuthUser() actor: AuthenticatedUser,
    @Param('templateId', ParseUUIDPipe) templateId: string,
  ): Promise<PrescriptionTemplateRow> {
    return this.templates.markUsed(actor.user_id, templateId);
  }
}
