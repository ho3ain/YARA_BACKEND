import {
  BadRequestException,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import { ServiceCaseService } from '../services/case.service';

/** Patient-facing, active-only service catalog (no admin/inactive rows). */
@ApiTags('service-catalog')
@ApiBearerAuth('bearer')
@Controller('service-catalog')
@UseGuards(JwtAccessGuard, PermissionGuard, RolesGuard)
@Roles(
  UserRole.PATIENT,
  UserRole.PHARMACIST,
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
)
export class ServiceCatalogController {
  constructor(private readonly cases: ServiceCaseService) {}

  @Get('service-info')
  async serviceInfo() {
    return this.cases.publicCatalog();
  }

  @Get('service-types')
  async serviceTypes() {
    return (await this.cases.publicCatalog()).service_type;
  }

  @Get('topics')
  async topics() {
    return (await this.cases.publicCatalog()).topics;
  }

  @Get('topics/:id/subtopics')
  async subtopics(@Param('id', ParseUUIDPipe) id: string) {
    const topics = (await this.cases.publicCatalog()).topics;
    return topics.filter((topic) => topic.parent_topic_id === id);
  }

  @Get('intents')
  async intents() {
    return (await this.cases.publicCatalog()).intents;
  }

  @Get('forms')
  async forms() {
    const catalog = await this.cases.publicCatalog();
    return {
      service_type_form: catalog.service_type.form_schema_id ?? null,
      topic_forms: catalog.topics.map((topic) => ({
        topic_id: topic.id,
        form_schema_id: topic.form_schema_id,
      })),
      intent_forms: catalog.intents.map((intent) => ({
        intent_id: intent.id,
        form_schema_id: intent.form_schema_id,
      })),
    };
  }

  @Get('pricing')
  async pricing() {
    return (await this.cases.publicCatalog()).pricing;
  }

  @Get('sla')
  async sla() {
    return (await this.cases.publicCatalog()).sla;
  }

  @Get('policies')
  async policies() {
    return (await this.cases.publicCatalog()).safety;
  }

  @Get(':id')
  async byId(@Param('id', ParseUUIDPipe) id: string) {
    // A catalog item id is not a general lookup endpoint; keep it explicit.
    const catalog = await this.cases.publicCatalog();
    const match =
      catalog.topics.find((topic) => topic.id === id) ??
      catalog.intents.find((intent) => intent.id === id) ??
      (catalog.service_type.id === id ? catalog.service_type : null);
    if (!match) throw new BadRequestException('CATALOG_ITEM_NOT_FOUND');
    return match;
  }
}
