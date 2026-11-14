import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { AuthUser } from '../auth/decorators/user.decorator';
import { JwtAccessGuard } from '../auth/guards/jwt-access.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Permissions } from '../auth/decorators/permissions.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../auth/enums/user-role.enum';

import {
  BOOKING_OPERATIONS_MANAGE,
  BOOKING_OPERATIONS_READ,
  FINANCE_PERMISSION,
} from './booking.constants';
import { BookingService } from './booking.service';
import { BookingPaymentService } from './payment.service';
import { FinanceService } from './finance.service';
import { SchedulingService } from './scheduling.service';
import { PolicyService, type PolicyKind } from './policy.service';
import {
  ActivatePolicyDto,
  RequestRefundDto,
  AvailabilityQueryDto,
  CancelBookingDto,
  ConfirmPayoutDto,
  CreateBookingHoldDto,
  CreatePolicyVersionDto,
  CreatePromotionDto,
  GenerateSlotsDto,
  InitiateBookingPaymentDto,
  OpsListQueryDto,
  RecordAttendanceDto,
  ReleasePayoutHoldDto,
  ReplaceScheduleExceptionsDto,
  RescheduleBookingDto,
  VerifyBookingPaymentDto,
} from './dto/booking.dto';

function idempotencyKey(
  header: string | string[] | undefined,
  body: string | undefined,
): string {
  const fromHeader = Array.isArray(header) ? header[0] : header;
  const key = fromHeader ?? body;
  if (!key || key.length < 8) {
    throw new Error('IDEMPOTENCY_KEY_REQUIRED');
  }
  return key;
}

@ApiTags('Booking')
@ApiBearerAuth()
@Controller('booking')
@UseGuards(JwtAccessGuard, RolesGuard)
export class BookingController {
  constructor(
    private readonly bookings: BookingService,
    private readonly payments: BookingPaymentService,
    private readonly finance: FinanceService,
    private readonly scheduling: SchedulingService,
    private readonly policies: PolicyService,
  ) {}

  // ── Patient: create hold ───────────────────────────────────────────────
  @Post('holds')
  @Roles('patient')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async createHold(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: CreateBookingHoldDto,
    @Headers('idempotency-key') idemHeader?: string | string[],
  ) {
    return this.bookings.createHold({
      patientUserId: user.user_id,
      providerUserId: dto.provider_user_id,
      slotId: dto.slot_id,
      serviceTypeKey: dto.service_type_key ?? 'text_consultation',
      idempotencyKey: idempotencyKey(idemHeader, dto.idempotency_key),
    });
  }

  // ── Patient: my bookings ───────────────────────────────────────────────
  @Get('mine')
  @Roles('patient')
  async myBookings(@AuthUser() user: AuthenticatedUser) {
    return this.bookings.listForPatient(user.user_id);
  }

  // ── Provider: my bookings ──────────────────────────────────────────────
  @Get('provider/mine')
  @Roles('doctor', 'pharmacist')
  async providerBookings(@AuthUser() user: AuthenticatedUser) {
    return this.bookings.listForProvider(user.user_id);
  }

  // ── Availability (public to authenticated users) ───────────────────────
  @Get('providers/:providerUserId/availability')
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'super_admin')
  async availability(
    @Param('providerUserId', ParseUUIDPipe) providerUserId: string,
    @Query() query: AvailabilityQueryDto,
  ) {
    return this.scheduling.listAvailability({
      providerUserId,
      serviceTypeKey: query.service_type_key ?? 'text_consultation',
      from: query.from,
      to: query.to,
      displayTimezone: query.display_timezone,
    });
  }

  // ── Provider: generate slots ───────────────────────────────────────────
  @Post('providers/:providerUserId/slots/generate')
  @Roles('doctor', 'pharmacist')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async generateSlots(
    @AuthUser() user: AuthenticatedUser,
    @Param('providerUserId', ParseUUIDPipe) providerUserId: string,
    @Body() dto: GenerateSlotsDto,
  ) {
    if (user.user_id !== providerUserId) {
      throw new Error('FORBIDDEN: cannot generate slots for another provider');
    }
    return this.scheduling.generateSlots({
      providerUserId,
      serviceTypeKey: dto.service_type_key ?? 'text_consultation',
      fromDate: dto.from_date,
      days: dto.days,
    });
  }

  // ── Provider: schedule exceptions ──────────────────────────────────────
  @Post('providers/:providerUserId/exceptions')
  @Roles('doctor', 'pharmacist')
  async replaceExceptions(
    @AuthUser() user: AuthenticatedUser,
    @Param('providerUserId', ParseUUIDPipe) providerUserId: string,
    @Body() dto: ReplaceScheduleExceptionsDto,
  ) {
    if (user.user_id !== providerUserId) {
      throw new Error('FORBIDDEN: cannot set exceptions for another provider');
    }
    return this.scheduling.replaceExceptions({
      providerUserId,
      exceptions: dto.exceptions,
      actorUserId: user.user_id,
    });
  }

  // ── Booking detail ─────────────────────────────────────────────────────
  @Get(':bookingId')
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'super_admin')
  async getBooking(
    @AuthUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
  ) {
    return this.bookings.findById(bookingId, user.user_id, user.role);
  }

  // ── Cancel ─────────────────────────────────────────────────────────────
  @Post(':bookingId/cancel')
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async cancel(
    @AuthUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() dto: CancelBookingDto,
  ) {
    const actorRole =
      user.role === UserRole.PATIENT
        ? 'patient'
        : user.role === UserRole.ADMIN || user.role === UserRole.SUPER_ADMIN
          ? 'admin'
          : 'provider';
    return this.bookings.cancel({
      bookingId,
      actorUserId: user.user_id,
      actorRole,
      reason: dto.reason,
    });
  }

  // ── Reschedule ─────────────────────────────────────────────────────────
  @Post(':bookingId/reschedule')
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async reschedule(
    @AuthUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() dto: RescheduleBookingDto,
  ) {
    const actorRole =
      user.role === UserRole.PATIENT
        ? 'patient'
        : user.role === UserRole.ADMIN || user.role === UserRole.SUPER_ADMIN
          ? 'admin'
          : 'provider';
    return this.bookings.reschedule({
      bookingId,
      newSlotId: dto.new_slot_id,
      actorUserId: user.user_id,
      actorRole,
      reason: dto.reason,
    });
  }

  // ── Attendance ─────────────────────────────────────────────────────────
  @Post(':bookingId/attendance')
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'super_admin')
  async recordAttendance(
    @AuthUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() dto: RecordAttendanceDto,
  ) {
    return this.bookings.recordAttendance({
      bookingId,
      eventType: dto.event_type,
      actorUserId: user.user_id,
      actorRole: user.role,
      note: dto.note,
    });
  }

  // ── Payment: initiate ──────────────────────────────────────────────────
  @Post(':bookingId/payment/initiate')
  @Roles('patient')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async initiatePayment(
    @AuthUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() dto: InitiateBookingPaymentDto,
    @Headers('idempotency-key') idemHeader?: string | string[],
  ) {
    return this.payments.initiatePayment({
      bookingId,
      patientUserId: user.user_id,
      idempotencyKey: idempotencyKey(idemHeader, dto.idempotency_key),
    });
  }

  // ── Payment: verify (server-side; redirect is never proof) ─────────────
  @Post(':bookingId/payment/verify')
  @Roles('patient')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async verifyPayment(
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() dto: VerifyBookingPaymentDto,
  ) {
    return this.payments.verifyPayment({
      paymentReference: dto.paymentReference,
      authority: dto.authority ?? null,
      signature: dto.signature ?? null,
      gatewayTimestamp: dto.gatewayTimestamp ?? null,
    });
  }

  // ── Payment: intents + refunds for a booking ───────────────────────────
  @Get(':bookingId/payment')
  @Roles('patient', 'admin', 'super_admin')
  async paymentForBooking(
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
  ) {
    const intents = await this.payments.listIntentsForBooking(bookingId);
    const refunds = await this.payments.listRefundsForBooking(bookingId);
    return { intents, refunds };
  }

  // ── Refund: request ────────────────────────────────────────────────────
  @Post(':bookingId/refund')
  @Roles('patient', 'admin', 'super_admin')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async requestRefund(
    @AuthUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() dto: RequestRefundDto,
    @Headers('idempotency-key') idemHeader?: string | string[],
  ) {
    const actorRole = user.role === UserRole.PATIENT ? 'patient' : 'admin';
    return this.payments.requestRefund({
      bookingId,
      actorUserId: user.user_id,
      actorRole,
      amountMinor: dto.amount_minor,
      reason: dto.reason,
      idempotencyKey: idempotencyKey(idemHeader, dto.idempotency_key),
    });
  }
}

@ApiTags('Booking Operations')
@ApiBearerAuth()
@Controller('booking/ops')
@UseGuards(JwtAccessGuard, RolesGuard, PermissionGuard)
export class BookingOpsController {
  constructor(
    private readonly bookings: BookingService,
    private readonly finance: FinanceService,
    private readonly payments: BookingPaymentService,
    private readonly policies: PolicyService,
  ) {}

  @Get('bookings')
  @Roles('admin', 'super_admin')
  @Permissions(BOOKING_OPERATIONS_READ)
  async listBookings(@Query() query: OpsListQueryDto) {
    return this.bookings.listOps({
      status: query.status,
      providerUserId: query.provider_user_id,
      patientUserId: query.patient_user_id,
      limit: query.limit ?? 50,
      offset: query.offset ?? 0,
    });
  }

  @Get('payouts')
  @Roles('admin', 'super_admin')
  @Permissions(BOOKING_OPERATIONS_READ)
  async listPayouts(@Query() query: OpsListQueryDto) {
    return this.finance.listPayouts({
      status: query.status,
      providerUserId: query.provider_user_id,
      limit: query.limit ?? 50,
      offset: query.offset ?? 0,
    });
  }

  @Post('payouts/:payoutId/process')
  @Roles('admin', 'super_admin')
  @Permissions(BOOKING_OPERATIONS_MANAGE)
  async processPayout(
    @AuthUser() user: AuthenticatedUser,
    @Param('payoutId', ParseUUIDPipe) payoutId: string,
  ) {
    return this.finance.processPayout({ payoutId, actorUserId: user.user_id });
  }

  @Post('payouts/:payoutId/confirm')
  @Roles('admin', 'super_admin')
  @Permissions(BOOKING_OPERATIONS_MANAGE)
  async confirmPayout(
    @AuthUser() user: AuthenticatedUser,
    @Param('payoutId', ParseUUIDPipe) payoutId: string,
    @Body() dto: ConfirmPayoutDto,
  ) {
    return this.finance.confirmPayout({
      payoutId,
      actorUserId: user.user_id,
      paymentReference: dto.payment_reference,
      reason: dto.reason,
    });
  }

  @Post('payouts/:payoutId/release-hold')
  @Roles('admin', 'super_admin')
  @Permissions(BOOKING_OPERATIONS_MANAGE)
  async releasePayoutHold(
    @AuthUser() user: AuthenticatedUser,
    @Param('payoutId', ParseUUIDPipe) payoutId: string,
    @Body() dto: ReleasePayoutHoldDto,
  ) {
    return this.finance.releasePayoutHold({
      payoutId,
      actorUserId: user.user_id,
      reason: dto.reason,
    });
  }

  @Get('commissions')
  @Roles('admin', 'super_admin')
  @Permissions(BOOKING_OPERATIONS_READ)
  async listCommissions(@Query() query: OpsListQueryDto) {
    return this.finance.listCommissions({
      providerUserId: query.provider_user_id,
      limit: query.limit ?? 50,
      offset: query.offset ?? 0,
    });
  }

  @Get('policies/:kind')
  @Roles('admin', 'super_admin')
  @Permissions(BOOKING_OPERATIONS_READ)
  async listPolicies(@Param('kind') kind: string) {
    return this.policies.list(kind as PolicyKind);
  }

  @Post('policies/:kind')
  @Roles('admin', 'super_admin')
  @Permissions(BOOKING_OPERATIONS_MANAGE)
  async createPolicyVersion(
    @AuthUser() user: AuthenticatedUser,
    @Param('kind') kind: string,
    @Body() dto: CreatePolicyVersionDto,
  ) {
    const { version, active, change_reason, config, ...fields } = dto;
    return this.policies.createVersion({
      kind: kind as PolicyKind,
      version,
      active,
      changeReason: change_reason,
      config,
      actorUserId: user.user_id,
      fields,
    });
  }

  @Post('policies/:kind/:version/activate')
  @Roles('admin', 'super_admin')
  @Permissions(BOOKING_OPERATIONS_MANAGE)
  async activatePolicy(
    @AuthUser() user: AuthenticatedUser,
    @Param('kind') kind: string,
    @Param('version') version: string,
    @Body() dto: ActivatePolicyDto,
  ) {
    return this.policies.activate({
      kind: kind as PolicyKind,
      version: Number(version),
      actorUserId: user.user_id,
      reason: dto.reason,
    });
  }

  @Post('promotions')
  @Roles('admin', 'super_admin')
  @Permissions(BOOKING_OPERATIONS_MANAGE)
  async createPromotion(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: CreatePromotionDto,
  ) {
    return this.policies.createPromotion({
      code: dto.code,
      promotionType: dto.promotion_type,
      valueBps: dto.value_bps,
      amountMinor: dto.amount_minor,
      maxUses: dto.max_uses,
      startsAt: dto.starts_at,
      endsAt: dto.ends_at,
      actorUserId: user.user_id,
    });
  }

  @Post('bookings/:bookingId/ensure-payout')
  @Roles('admin', 'super_admin')
  @Permissions(BOOKING_OPERATIONS_MANAGE)
  async ensurePayout(@Param('bookingId', ParseUUIDPipe) bookingId: string) {
    return this.finance.ensurePayout({ bookingId });
  }

  @Post('bookings/:bookingId/ensure-commission')
  @Roles('admin', 'super_admin')
  @Permissions(BOOKING_OPERATIONS_MANAGE)
  async ensureCommission(
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() body: { intent_id: string },
  ) {
    return this.finance.ensureCommission({
      bookingId,
      intentId: body.intent_id,
    });
  }

  @Post('bookings/expire-holds')
  @Roles('admin', 'super_admin')
  @Permissions(BOOKING_OPERATIONS_MANAGE)
  async expireHolds() {
    return this.bookings.expireHolds(100);
  }

  @Post('payments/expire-stale')
  @Roles('admin', 'super_admin')
  @Permissions(BOOKING_OPERATIONS_MANAGE)
  async expireStalePayments() {
    return this.payments.expireStaleIntents(100);
  }
}

export { FINANCE_PERMISSION };
