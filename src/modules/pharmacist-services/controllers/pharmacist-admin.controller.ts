import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { PaginationDto } from '../../service-case/dto/pagination.dto';
import {
  CreateFormSchemaDto,
  RejectCredentialDto,
  SetActiveDto,
  UpsertIntentDto,
  UpsertPolicyDto,
  UpsertPricingDto,
  UpsertServiceTypeDto,
  UpsertSlaDto,
  UpsertTopicDto,
} from '../../service-case/dto/catalog.dto';
import { AdminOverrideDto, RefundDto } from '../../service-case/dto/case.dto';
import {
  CreateCredentialDto,
  CreateProviderDto,
  ManualAssignDto,
  SetAvailabilityDto,
  SetCapabilityDto,
  SetProviderStatusDto,
} from '../dto/provider.dto';
import { CatalogAdminService } from '../../service-case/services/catalog-admin.service';
import { PharmacistAdminService } from '../services/pharmacist-admin.service';

/** Management APIs. Every route is permission + role gated and audited. */
@ApiTags('pharmacist-services-admin')
@ApiBearerAuth('bearer')
@Controller('pharmacist-services/admin')
@UseGuards(JwtAccessGuard, PermissionGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
@Permissions('service_case.admin.manage')
export class PharmacistAdminController {
  constructor(
    private readonly catalog: CatalogAdminService,
    private readonly admin: PharmacistAdminService,
  ) {}

  // ------------------------------------------------------------- catalog
  @Get('service-types')
  @Permissions('service_case.catalog.manage')
  serviceTypes() {
    return this.catalog.listServiceTypes();
  }

  @Post('service-types')
  @Permissions('service_case.catalog.manage')
  upsertServiceType(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: UpsertServiceTypeDto,
  ) {
    return this.catalog.upsertServiceType(actor, dto);
  }

  @Patch('service-types/:id')
  @Permissions('service_case.catalog.manage')
  setServiceTypeActive(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetActiveDto,
  ) {
    return this.catalog.setTaxonomyActive(
      actor,
      'service-types',
      id,
      dto.active,
    );
  }

  @Get('topics')
  @Permissions('service_case.catalog.manage')
  topics() {
    return this.catalog.listTopics();
  }

  @Post('topics')
  @Permissions('service_case.catalog.manage')
  upsertTopic(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: UpsertTopicDto,
  ) {
    return this.catalog.upsertTopic(actor, dto);
  }

  @Patch('topics/:id')
  @Permissions('service_case.catalog.manage')
  setTopicActive(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetActiveDto,
  ) {
    return this.catalog.setTaxonomyActive(actor, 'topics', id, dto.active);
  }

  @Get('intents')
  @Permissions('service_case.catalog.manage')
  intents() {
    return this.catalog.listIntents();
  }

  @Post('intents')
  @Permissions('service_case.catalog.manage')
  upsertIntent(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: UpsertIntentDto,
  ) {
    return this.catalog.upsertIntent(actor, dto);
  }

  @Patch('intents/:id')
  @Permissions('service_case.catalog.manage')
  setIntentActive(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetActiveDto,
  ) {
    return this.catalog.setTaxonomyActive(actor, 'intents', id, dto.active);
  }

  @Get('forms')
  @Permissions('service_case.catalog.manage')
  forms() {
    return this.catalog.listForms();
  }

  @Post('forms')
  @Permissions('service_case.catalog.manage')
  createForm(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateFormSchemaDto,
  ) {
    return this.catalog.createFormSchema(actor, dto);
  }

  @Get('pricing')
  @Permissions('service_case.catalog.manage')
  pricing() {
    return this.catalog.listPricing();
  }

  @Post('pricing')
  @Permissions('service_case.catalog.manage')
  upsertPricing(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: UpsertPricingDto,
  ) {
    return this.catalog.upsertPricing(actor, dto);
  }

  @Get('sla-policies')
  @Permissions('service_case.catalog.manage')
  sla() {
    return this.catalog.listSla();
  }

  @Post('sla-policies')
  @Permissions('service_case.catalog.manage')
  upsertSla(@AuthUser() actor: AuthenticatedUser, @Body() dto: UpsertSlaDto) {
    return this.catalog.upsertSla(actor, dto);
  }

  @Get('policies')
  @Permissions('service_case.catalog.manage')
  policies() {
    return this.catalog.listPolicies();
  }

  @Post('policies')
  @Permissions('service_case.catalog.manage')
  upsertPolicy(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: UpsertPolicyDto,
  ) {
    return this.catalog.upsertPolicy(actor, dto);
  }

  // ------------------------------------------------------------ providers
  @Get('pharmacists')
  providers(@AuthUser() actor: AuthenticatedUser) {
    return this.admin.listProviders(actor);
  }

  @Post('pharmacists')
  createProvider(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateProviderDto,
  ) {
    return this.admin.createProvider(actor, dto);
  }

  @Patch('pharmacists/:id')
  setProviderStatus(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetProviderStatusDto,
  ) {
    return this.admin.setProviderStatus(actor, id, dto);
  }

  @Post('pharmacists/:id/credentials')
  addCredential(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateCredentialDto,
  ) {
    return this.admin.addCredential(actor, id, dto);
  }

  @Post('pharmacists/:id/credentials/:credentialId/verify')
  @HttpCode(200)
  verifyCredential(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('credentialId', ParseUUIDPipe) credentialId: string,
  ) {
    return this.admin.verifyCredential(actor, id, credentialId, true);
  }

  @Post('pharmacists/:id/credentials/:credentialId/reject')
  @HttpCode(200)
  rejectCredential(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('credentialId', ParseUUIDPipe) credentialId: string,
    @Body() dto: RejectCredentialDto,
  ) {
    return this.admin.verifyCredential(
      actor,
      id,
      credentialId,
      false,
      dto.reason,
    );
  }

  @Post('pharmacists/:id/capabilities')
  setCapability(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetCapabilityDto,
  ) {
    return this.admin.setCapability(actor, id, dto);
  }

  @Post('pharmacists/:id/availability')
  setAvailability(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetAvailabilityDto,
  ) {
    return this.admin.setAvailability(actor, id, dto);
  }

  // ------------------------------------------------------------ operations
  @Get('assignment-queue')
  queue(@AuthUser() actor: AuthenticatedUser, @Query() query: PaginationDto) {
    return this.admin.problemCases(actor, query.page, query.limit);
  }

  @Get('cases')
  cases(@AuthUser() actor: AuthenticatedUser, @Query() query: PaginationDto) {
    return this.admin.problemCases(actor, query.page, query.limit);
  }

  @Post('cases/:id/assign')
  @HttpCode(200)
  manualAssign(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ManualAssignDto,
  ) {
    return this.admin.manualAssign(actor, id, dto);
  }

  @Post('cases/:id/cancel')
  @HttpCode(200)
  cancel(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminOverrideDto,
  ) {
    return this.admin.cancelCase(id, actor, dto.reason);
  }

  @Post('cases/:id/refunds')
  @Permissions('service_case.finance.manage')
  @HttpCode(200)
  refund(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RefundDto,
  ) {
    return this.admin.requestRefund(id, actor, {
      amountMinor: dto.amountMinor,
      reason: dto.reason,
      idempotencyKey: dto.idempotencyKey,
    });
  }

  @Post('cases/:id/reconcile')
  @Permissions('service_case.finance.manage')
  @HttpCode(200)
  reconcile(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.admin.reconcile(id, actor);
  }

  @Get('reports/performance')
  performance(@AuthUser() actor: AuthenticatedUser) {
    return this.admin.performanceReport(actor);
  }

  @Get('reports/financial')
  @Permissions('service_case.finance.manage')
  financial(@AuthUser() actor: AuthenticatedUser) {
    return this.admin.financialReport(actor);
  }

  @Get('audit')
  audit(@AuthUser() actor: AuthenticatedUser, @Query() query: PaginationDto) {
    return this.admin.auditReport(actor, query.page, query.limit);
  }

  @Get('outbox')
  outbox(@AuthUser() actor: AuthenticatedUser) {
    return this.admin.outboxReport(actor);
  }
}
