import {
  Body,
  Controller,
  Get,
  GoneException,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { DataSource } from 'typeorm';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ServiceCase } from '../../service-case/entities/service-case.entity';
import { TopUpDto, ViewerGrantDto } from '../dto/commerce.dto';
import { CheckoutService } from '../services/checkout.service';
import { EmergencyNoticeService } from '../services/emergency-notice.service';
import { MedicalFileAccessService } from '../services/medical-file.service';
import { WalletService } from '../services/wallet.service';

@ApiTags('consultation-commerce')
@ApiBearerAuth('bearer')
@Controller('consultation-commerce')
@UseGuards(JwtAccessGuard, PermissionGuard, RolesGuard)
@Roles(UserRole.PATIENT)
export class ConsultationPatientController {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly checkout: CheckoutService,
    private readonly emergency: EmergencyNoticeService,
    private readonly files: MedicalFileAccessService,
    private readonly walletService: WalletService,
  ) {}

  @Get('entitlements')
  async entitlements(@AuthUser() actor: AuthenticatedUser) {
    return this.dataSource.transaction((manager) =>
      this.checkout.entitlements(manager, actor.user_id),
    );
  }

  @Get('wallet')
  async wallet(@AuthUser() actor: AuthenticatedUser) {
    return this.dataSource.transaction((manager) =>
      this.checkout.entitlements(manager, actor.user_id),
    );
  }

  @Get('wallet/transactions')
  async walletTransactions(
    @AuthUser() actor: AuthenticatedUser,
    @Query('limit') limit = 50,
    @Query('offset') offset = 0,
  ) {
    return this.dataSource.transaction((manager) =>
      this.walletService.ledgerHistory(
        manager,
        actor.user_id,
        Number(limit) || 50,
        Number(offset) || 0,
      ),
    );
  }

  @Get('emergency-notice')
  async emergencyNotice() {
    return this.dataSource.transaction((manager) =>
      this.emergency.notice(manager),
    );
  }

  /**
   * DEPRECATED / DISABLED. The old path consumed Trial/Pro/Wallet BEFORE
   * provider acceptance. All active clients must use
   * `POST /consultation-lifecycle/patient/checkout-intents`.
   */
  @Post('checkout-intents')
  async createOrder(): Promise<never> {
    await Promise.resolve();
    throw new GoneException({
      error_code: 'LEGACY_CHECKOUT_DISABLED',
      message: 'Use /consultation-lifecycle/patient/checkout-intents',
    });
  }

  @Post('cash-top-ups')
  async topUp(@AuthUser() actor: AuthenticatedUser, @Body() dto: TopUpDto) {
    return this.dataSource.transaction((manager) =>
      this.checkout.topUpCash(manager, {
        userId: actor.user_id,
        amountMinor:
          dto.amountMinor ?? (dto as any).amount_minor ?? 2500000,
        paymentReference:
          dto.paymentReference ??
          (dto as any).payment_reference ??
          `TOPUP_${Date.now()}`,
        authority: dto.authority ?? null,
        signature: dto.signature ?? null,
        gatewayTimestamp: dto.gatewayTimestamp ?? null,
        idempotencyKey:
          dto.idempotencyKey ??
          (dto as any).idempotency_key ??
          `topup_${Date.now()}`,
      }),
    );
  }

  @Post('wallet/topup')
  async walletTopUp(@AuthUser() actor: AuthenticatedUser, @Body() dto: any) {
    return this.topUp(actor, dto);
  }

  @Post('topup')
  async legacyTopUp(@AuthUser() actor: AuthenticatedUser, @Body() dto: any) {
    return this.topUp(actor, dto);
  }

  @Post('medical-files/viewer-grants')
  async viewerGrant(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: ViewerGrantDto,
  ) {
    return this.dataSource.transaction(async (manager) => {
      const serviceCase = await manager
        .getRepository(ServiceCase)
        .findOne({ where: { case_id: dto.caseId } });
      if (!serviceCase) return { error_code: 'CASE_NOT_FOUND' };
      return this.files.issueViewerGrant(manager, {
        actor,
        serviceCase,
        caseId: dto.caseId,
        attachmentId: dto.attachmentId,
        mimeType: dto.mimeType,
      });
    });
  }
}
