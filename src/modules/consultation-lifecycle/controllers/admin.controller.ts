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
import { COMMERCE_ADMIN_PERMISSION } from '../../consultation-commerce/constants';
import {
  ApproveCatalogItemDto,
  ApproveTemplateDto,
  ConfirmSettlementLaunchDto,
  CreateNotificationTemplateDto,
  RecordBackupDrillDto,
  ResolveReportLaunchDto,
  ReviewAppealLaunchDto,
} from '../dto/lifecycle.dto';
import { ConsultationLifecycleService } from '../services/lifecycle.service';

@ApiTags('consultation-lifecycle-admin')
@ApiBearerAuth('bearer')
@Controller('consultation-lifecycle/admin')
@UseGuards(JwtAccessGuard, PermissionGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
@Permissions(COMMERCE_ADMIN_PERMISSION)
export class ConsultationLifecycleAdminController {
  constructor(private readonly lifecycle: ConsultationLifecycleService) {}

  @Get('policy')
  async policy() {
    return this.lifecycle.publicPolicy();
  }

  @Get('health')
  async health() {
    return this.lifecycle.healthSnapshot();
  }

  @Get('integrations')
  async integrations() {
    return this.lifecycle.listIntegrations();
  }

  @Get('catalog')
  async catalog() {
    return this.lifecycle.listCatalog();
  }

  /** Exists for the future owner decision; currently fails closed (K04). */
  @Post('catalog/approve')
  async approveCatalog(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: ApproveCatalogItemDto,
  ) {
    return this.lifecycle.approveCatalogItem(actor, dto);
  }

  @Get('pending-notices')
  async pendingNotices() {
    return this.lifecycle.listPendingNotices();
  }

  @Get('notification-templates')
  async notificationTemplates() {
    return this.lifecycle.listNotificationTemplates();
  }

  @Post('notification-templates')
  async createNotificationTemplate(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateNotificationTemplateDto,
  ) {
    return this.lifecycle.createNotificationTemplate(actor, dto);
  }

  @Post('notification-templates/:templateId/approve')
  async approveNotificationTemplate(
    @AuthUser() actor: AuthenticatedUser,
    @Param('templateId', new ParseUUIDPipe()) templateId: string,
    @Body() dto: ApproveTemplateDto,
  ) {
    return this.lifecycle.approveNotificationTemplate(actor, templateId, dto);
  }

  @Post('notifications/dispatch')
  async dispatchNotifications() {
    return this.lifecycle.dispatchPendingNotices(new Date());
  }

  @Get('backup-drills')
  async backupDrills() {
    return this.lifecycle.listBackupDrills();
  }

  @Post('backup-drills')
  async recordBackupDrill(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: RecordBackupDrillDto,
  ) {
    return this.lifecycle.recordBackupDrill(actor, dto);
  }

  @Get('wallet-holds')
  async walletHolds() {
    return this.lifecycle.listWalletHolds();
  }

  @Post('subscriptions/expire')
  async expireSubscriptions(@AuthUser() actor: AuthenticatedUser) {
    void actor;
    return this.lifecycle.expireSubscriptions(new Date());
  }

  @Get('end-requests')
  async endRequests(@AuthUser() actor: AuthenticatedUser) {
    return this.lifecycle.listEndRequests(actor);
  }

  @Get('reports/end-reasons')
  async endReasonReport(
    @AuthUser() actor: AuthenticatedUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('reasonCode') reasonCode?: string,
  ) {
    return this.lifecycle.endReasonReport(actor, from, to, reasonCode);
  }

  @Get('appeals')
  async appeals(@AuthUser() actor: AuthenticatedUser) {
    return this.lifecycle.listAppeals(actor);
  }

  @Patch('appeals/:appealId')
  async reviewAppeal(
    @AuthUser() actor: AuthenticatedUser,
    @Param('appealId', new ParseUUIDPipe()) appealId: string,
    @Body() dto: ReviewAppealLaunchDto,
  ) {
    return this.lifecycle.reviewAppeal(actor, appealId, dto);
  }

  @Get('surveys')
  async surveys(@AuthUser() actor: AuthenticatedUser) {
    return this.lifecycle.listSurveys(actor);
  }

  @Get('reports')
  async reports(@AuthUser() actor: AuthenticatedUser) {
    return this.lifecycle.listReports(actor);
  }

  @Patch('reports/:reportId')
  async resolveReport(
    @AuthUser() actor: AuthenticatedUser,
    @Param('reportId', new ParseUUIDPipe()) reportId: string,
    @Body() dto: ResolveReportLaunchDto,
  ) {
    return this.lifecycle.resolveReport(actor, reportId, dto);
  }

  @Get('reports/financial')
  async financialReport(@AuthUser() actor: AuthenticatedUser) {
    return this.lifecycle.financialReport(actor);
  }

  @Get('settlements')
  async settlements(@AuthUser() actor: AuthenticatedUser) {
    return this.lifecycle.listSettlements(actor);
  }

  @Post('settlements/confirm')
  async confirmSettlement(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: ConfirmSettlementLaunchDto,
  ) {
    return this.lifecycle.confirmSettlement(actor, dto);
  }

  @Post('sweep')
  async sweep(@AuthUser() actor: AuthenticatedUser) {
    void actor;
    return this.lifecycle.sweep(new Date());
  }
}
