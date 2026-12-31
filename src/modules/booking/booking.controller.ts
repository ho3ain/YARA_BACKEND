import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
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
  CreateScheduleDiscountRuleDto,
  GenerateSlotsDto,
  InitiateBookingPaymentDto,
  OpsListQueryDto,
  RecordAttendanceDto,
  ReleasePayoutHoldDto,
  ReplaceScheduleExceptionsDto,
  RescheduleBookingDto,
  VerifyBookingPaymentDto,
  UpdateWeeklyScheduleDto,
  DailyScheduleOverrideDto,
  ScheduleConflictPreviewDto,
  CreateDirectBookingDto,
  JoinWaitlistDto,
  ClaimWaitlistSlotDto,
  DelegateStaffAccessDto,
  AnalyticsQueryDto,
} from './dto/booking.dto';

function bookingActorRole(
  user: AuthenticatedUser,
): 'patient' | 'provider' | 'admin' {
  if (user.role === UserRole.PATIENT || user.role === UserRole.CAREGIVER) {
    return 'patient';
  }
  if (user.role === UserRole.ADMIN || user.role === UserRole.SUPER_ADMIN) {
    return 'admin';
  }
  return 'provider';
}

function isAdminActor(user: AuthenticatedUser): boolean {
  return user.role === UserRole.ADMIN || user.role === UserRole.SUPER_ADMIN;
}

function assertProviderOwner(
  user: AuthenticatedUser,
  providerUserId?: string | null,
): void {
  if (!isAdminActor(user) && user.user_id !== providerUserId) {
    throw new ForbiddenException('PROVIDER_NOT_OWNED');
  }
}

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
  @Roles('patient', 'caregiver', 'doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async createHold(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: CreateBookingHoldDto,
    @Headers('idempotency-key') idemHeader?: string | string[],
  ) {
    const actorUserId = user.user_id;
    const subjectMode = dto.subject_mode ?? 'self';
    if (subjectMode === 'circle' && !dto.patient_user_id) {
      throw new BadRequestException('CARE_CIRCLE_PATIENT_REQUIRED');
    }
    if (subjectMode === 'circle' && !dto.care_circle_connection_id) {
      throw new BadRequestException('CARE_CIRCLE_CONNECTION_REQUIRED');
    }
    const subjectPatientUserId =
      subjectMode === 'circle' ? dto.patient_user_id! : actorUserId;

    return this.bookings.createHold({
      actorUserId,
      patientUserId: subjectPatientUserId,
      providerUserId: dto.provider_user_id,
      slotId: dto.slot_id,
      serviceTypeKey: dto.service_type_key,
      idempotencyKey: idempotencyKey(idemHeader, dto.idempotency_key),
      subjectMode,
      careCircleConnectionId: dto.care_circle_connection_id,
      newPatientDetails:
        subjectMode === 'new' ? dto.new_patient_details : undefined,
    });
  }

  // ── Patient: my bookings ───────────────────────────────────────────────
  @Get('mine')
  @Roles('patient', 'caregiver', 'doctor', 'pharmacist', 'admin', 'super_admin')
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
      serviceTypeKey: query.service_type_key?.trim() || undefined,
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
      serviceTypeKey: dto.service_type_key,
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
  @Roles('patient', 'caregiver', 'doctor', 'pharmacist', 'admin', 'super_admin')
  async getBooking(
    @AuthUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
  ) {
    return this.bookings.findById(bookingId, user.user_id, user.role);
  }

  // ── Apply / Remove promotion on held booking ───────────────────────────
  @Post(':bookingId/promotions/apply')
  @Roles('patient', 'caregiver', 'doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async applyPromotion(
    @AuthUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() body: { code: string },
  ) {
    return this.bookings.applyPromotion({
      bookingId,
      promotionCode: body.code,
      patientUserId: user.user_id,
      actorUserId: user.user_id,
    });
  }

  @Post(':bookingId/promotions/remove')
  @Roles('patient', 'caregiver', 'doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async removePromotion(
    @AuthUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
  ) {
    return this.bookings.removePromotion({
      bookingId,
      patientUserId: user.user_id,
      actorUserId: user.user_id,
    });
  }

  // ── Cancel ─────────────────────────────────────────────────────────────
  @Post(':bookingId/cancel')
  @Roles('patient', 'caregiver', 'doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async cancel(
    @AuthUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() dto: CancelBookingDto,
  ) {
    const actorRole = bookingActorRole(user);
    return this.bookings.cancel({
      bookingId,
      actorUserId: user.user_id,
      actorRole,
      reason: dto.reason,
    });
  }

  // ── Reschedule ─────────────────────────────────────────────────────────
  @Post(':bookingId/reschedule')
  @Roles('patient', 'caregiver', 'doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async reschedule(
    @AuthUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() dto: RescheduleBookingDto,
  ) {
    const actorRole = bookingActorRole(user);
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

  // ── Confirm booking ───────────────────────────────────────────────────
  @Post(':bookingId/confirm')
  @Roles('patient', 'caregiver', 'doctor', 'pharmacist', 'admin', 'super_admin')
  async confirm(
    @AuthUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
  ) {
    const actorRole = bookingActorRole(user);
    return this.bookings.confirm({
      bookingId,
      actorUserId: user.user_id,
      actorRole,
    });
  }

  // ── Reject pending booking ─────────────────────────────────────────────
  @Post(':bookingId/reject')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  async reject(
    @AuthUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() body: { reason?: string },
  ) {
    const actorRole =
      user.role === UserRole.ADMIN || user.role === UserRole.SUPER_ADMIN
        ? 'admin'
        : 'provider';
    return this.bookings.reject({
      bookingId,
      actorUserId: user.user_id,
      actorRole,
      reason: body?.reason,
    });
  }

  // ── Locations Management ──────────────────────────────────────────────
  @Get('providers/:providerUserId/locations')
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'super_admin')
  async listLocations(
    @Param('providerUserId', ParseUUIDPipe) providerUserId: string,
  ) {
    return this.scheduling.listLocations(providerUserId);
  }

  @Post('providers/:providerUserId/locations')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  async createLocation(
    @Param('providerUserId', ParseUUIDPipe) providerUserId: string,
    @Body()
    body: {
      title: string;
      address: string;
      city?: string;
      phone?: string;
      timezone?: string;
      instructions?: string;
    },
  ) {
    return this.scheduling.createLocation({
      providerUserId,
      ...body,
    });
  }

  @Delete('providers/:providerUserId/locations/:locationId')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  async deleteLocation(
    @Param('providerUserId', ParseUUIDPipe) providerUserId: string,
    @Param('locationId', ParseUUIDPipe) locationId: string,
  ) {
    return this.scheduling.deleteLocation({
      providerUserId,
      locationId,
    });
  }

  // ── Provider Services (authoritative duration, price, policy) ─────────
  @Get('providers/:providerUserId/services')
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'super_admin')
  async getProviderServices(
    @Param('providerUserId', ParseUUIDPipe) providerUserId: string,
  ) {
    return this.scheduling.getServiceCatalogForProvider(providerUserId);
  }

  // ── Direct booking / Overbooking (secretary / provider / admin) ────────
  @Post('direct')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  async directBooking(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: CreateDirectBookingDto,
    @Headers('idempotency-key') idemHeader?: string | string[],
  ) {
    const actorRole =
      user.role === UserRole.ADMIN || user.role === UserRole.SUPER_ADMIN
        ? 'admin'
        : 'provider';
    return this.bookings.createDirectBooking({
      patientUserId: dto.patient_user_id,
      providerUserId: dto.provider_user_id,
      slotId: dto.slot_id,
      serviceTypeKey: dto.service_type_key,
      overbooking: dto.overbooking,
      overbookingReason: dto.overbooking_reason,
      idempotencyKey: idempotencyKey(idemHeader, dto.idempotency_key),
      actorUserId: user.user_id,
      actorRole,
    });
  }

  // ── Schedule: Weekly Schedule ──────────────────────────────────────────
  @Get('providers/:providerUserId/schedule/weekly')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  async getWeeklySchedule(
    @Param('providerUserId', ParseUUIDPipe) providerUserId: string,
  ) {
    return this.scheduling.getWeeklySchedule(providerUserId);
  }

  @Put('providers/:providerUserId/schedule/weekly')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  async updateWeeklySchedule(
    @AuthUser() user: AuthenticatedUser,
    @Param('providerUserId', ParseUUIDPipe) providerUserId: string,
    @Body() dto: UpdateWeeklyScheduleDto,
  ) {
    return this.scheduling.updateWeeklySchedule({
      providerUserId,
      windows: dto.windows,
      copyToWeekdays: dto.copy_to_weekdays,
      actorUserId: user.user_id,
    });
  }

  // ── Schedule: Daily Schedule Override ──────────────────────────────────
  @Post('providers/:providerUserId/schedule/daily')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  async setDailyOverride(
    @AuthUser() user: AuthenticatedUser,
    @Param('providerUserId', ParseUUIDPipe) providerUserId: string,
    @Body() dto: DailyScheduleOverrideDto,
  ) {
    return this.scheduling.setDailyOverride({
      providerUserId,
      overrideDate: dto.override_date,
      shifts: dto.shifts,
      isClosed: dto.is_closed,
      reason: dto.reason,
      actorUserId: user.user_id,
    });
  }

  // ── Schedule: Preview Conflicts ────────────────────────────────────────
  @Post('providers/:providerUserId/schedule/preview-conflicts')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  async previewConflicts(
    @Param('providerUserId', ParseUUIDPipe) providerUserId: string,
    @Body() dto: ScheduleConflictPreviewDto,
  ) {
    return this.scheduling.previewScheduleConflicts({
      providerUserId,
      fromDate: dto.from_date,
      toDate: dto.to_date,
      proposedWindows: dto.proposed_windows,
      proposedDailyOverride: dto.proposed_daily_override,
      proposedException: dto.proposed_exception,
    });
  }

  // ── Waitlist ───────────────────────────────────────────────────────────
  @Post('waitlist')
  @Roles('patient')
  async joinWaitlist(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: JoinWaitlistDto,
  ) {
    return this.bookings.joinWaitlist({
      patientUserId: user.user_id,
      providerUserId: dto.provider_user_id,
      serviceTypeKey: dto.service_type_key,
      locationId: dto.location_id,
      preferredDateFrom: dto.preferred_date_from,
      preferredDateTo: dto.preferred_date_to,
      preferredTimeOfDay: dto.preferred_time_of_day,
      notes: dto.notes,
    });
  }

  @Get('waitlist/mine')
  @Roles('patient')
  async myWaitlist(@AuthUser() user: AuthenticatedUser) {
    return this.bookings.listWaitlistForPatient(user.user_id);
  }

  @Get('waitlist')
  @Roles('patient')
  async patientWaitlist(@AuthUser() user: AuthenticatedUser) {
    return this.bookings.listWaitlistForPatient(user.user_id);
  }

  @Get('providers/:providerUserId/waitlist')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  async providerWaitlist(
    @Param('providerUserId', ParseUUIDPipe) providerUserId: string,
  ) {
    return this.bookings.listWaitlistForProvider(providerUserId);
  }

  @Post('waitlist/:waitlistId/claim')
  @Roles('patient')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async claimWaitlistSlot(
    @AuthUser() user: AuthenticatedUser,
    @Param('waitlistId', ParseUUIDPipe) waitlistId: string,
    @Body() dto: ClaimWaitlistSlotDto,
    @Headers('idempotency-key') idemHeader?: string | string[],
  ) {
    const headerKey = Array.isArray(idemHeader) ? idemHeader[0] : idemHeader;
    return this.bookings.claimWaitlistSlot({
      waitlistId,
      patientUserId: user.user_id,
      slotId: dto.slot_id,
      idempotencyKey: headerKey ?? dto.idempotency_key,
    });
  }

  @Delete('waitlist/:waitlistId')
  @Roles('patient')
  async leaveWaitlist(
    @AuthUser() user: AuthenticatedUser,
    @Param('waitlistId', ParseUUIDPipe) waitlistId: string,
  ) {
    return this.bookings.leaveWaitlist(waitlistId, user.user_id);
  }

  @Post('waitlist/process-released')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  async processWaitlistRelease(
    @Body() body: { provider_user_id: string; slot_id: string },
  ) {
    return this.bookings.processWaitlistRelease(
      body.provider_user_id,
      body.slot_id,
    );
  }

  // ── Staff Delegation ───────────────────────────────────────────────────
  @Post('providers/:providerUserId/staff')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  async delegateStaff(
    @AuthUser() user: AuthenticatedUser,
    @Param('providerUserId', ParseUUIDPipe) providerUserId: string,
    @Body() dto: DelegateStaffAccessDto,
  ) {
    return this.bookings.delegateStaff({
      providerUserId,
      staffUserId: dto.staff_user_id,
      role: dto.role,
      permissions: dto.permissions,
      actorUserId: user.user_id,
    });
  }

  @Get('providers/:providerUserId/staff')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  async listDelegatedStaff(
    @Param('providerUserId', ParseUUIDPipe) providerUserId: string,
  ) {
    return this.bookings.listDelegatedStaff(providerUserId);
  }

  @Get('staff/accessible-providers')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  async listAccessibleProviders(@AuthUser() user: AuthenticatedUser) {
    return this.bookings.listAccessibleProviders(user.user_id);
  }

  // ── Provider Analytics ─────────────────────────────────────────────────
  @Get('providers/:providerUserId/analytics')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  async providerAnalytics(
    @Param('providerUserId', ParseUUIDPipe) providerUserId: string,
    @Query() query: AnalyticsQueryDto,
  ) {
    return this.bookings.getAnalytics({
      providerUserId,
      fromDate: query.from_date,
      toDate: query.to_date,
    });
  }

  // ── Promotions: Validate Promo Code ────────────────────────────────────
  @Post('promotions/validate')
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async validatePromotion(
    @Body()
    body: {
      code: string;
      provider_user_id?: string;
      base_amount_minor: number;
    },
  ) {
    return this.policies.validatePromotionCode({
      code: body.code,
      providerUserId: body.provider_user_id,
      baseAmountMinor: Number(body.base_amount_minor || 0),
    });
  }

  // ── Promotions: Create (Doctor / Admin) ────────────────────────────────
  @Post('promotions')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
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

  // ── Promotions: List (Doctor / Admin) ──────────────────────────────────
  @Get('promotions')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  async listPromotions(
    @AuthUser() user: AuthenticatedUser,
    @Query('active_only') activeOnly?: string,
    @Query('limit') limit = 50,
    @Query('offset') offset = 0,
  ) {
    return this.policies.listPromotions({
      actorUserId: user.user_id,
      activeOnly:
        activeOnly === 'true'
          ? true
          : activeOnly === 'false'
            ? false
            : undefined,
      limit: Number(limit),
      offset: Number(offset),
    });
  }

  // ── Promotions: Toggle Active (Doctor / Admin) ─────────────────────────
  @Post('promotions/:promotionId/toggle')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  async togglePromotion(
    @AuthUser() user: AuthenticatedUser,
    @Param('promotionId', ParseUUIDPipe) promotionId: string,
    @Body() body: { active: boolean },
  ) {
    return this.policies.togglePromotion({
      promotionId,
      active: Boolean(body.active),
      actorUserId: user.user_id,
    });
  }

  // ── Promotions: Redemption History & Tracking ─────────────────────────
  @Get('promotions/redemptions/all')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  async listAllPromotionRedemptions(
    @Query('code') code?: string,
    @Query('provider_user_id') providerUserId?: string,
    @Query('limit') limit = 50,
    @Query('offset') offset = 0,
  ) {
    return this.policies.listPromotionRedemptions({
      code,
      providerUserId,
      limit: Number(limit),
      offset: Number(offset),
    });
  }

  @Get('promotions/:promotionId/redemptions')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  async listPromotionRedemptions(
    @Param('promotionId', ParseUUIDPipe) promotionId: string,
    @Query('provider_user_id') providerUserId?: string,
    @Query('limit') limit = 50,
    @Query('offset') offset = 0,
  ) {
    return this.policies.listPromotionRedemptions({
      promotionId,
      providerUserId,
      limit: Number(limit),
      offset: Number(offset),
    });
  }

  // ── Schedule Discounts & Happy Hours (Doctor / Admin) ──────────────────
  @Get('schedule/discount-rules')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  async listScheduleDiscountRules(
    @AuthUser() user: AuthenticatedUser,
    @Query('provider_user_id') providerUserId?: string,
    @Query('active_only') activeOnly?: string,
    @Query('limit') limit = 50,
    @Query('offset') offset = 0,
  ) {
    assertProviderOwner(user, providerUserId ?? (isAdminActor(user) ? null : user.user_id));
    return this.policies.listScheduleDiscountRules({
      providerUserId: providerUserId ?? (isAdminActor(user) ? undefined : user.user_id),
      activeOnly:
        activeOnly === 'true'
          ? true
          : activeOnly === 'false'
            ? false
            : undefined,
      limit: Number(limit),
      offset: Number(offset),
      actorUserId: user.user_id,
      actorRole: user.role,
    });
  }

  @Post('schedule/discount-rules')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  async createScheduleDiscountRule(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: CreateScheduleDiscountRuleDto,
  ) {
    const providerUserId = dto.provider_user_id ?? user.user_id;
    assertProviderOwner(user, providerUserId);
    return this.policies.createScheduleDiscountRule({
      providerUserId,
      ruleName: dto.rule_name,
      discountType: dto.discount_type,
      valueBps: dto.value_bps,
      amountMinor: dto.amount_minor,
      badgeLabel: dto.badge_label,
      daysOfWeek: dto.days_of_week,
      startTime: dto.start_time,
      endTime: dto.end_time,
      startsAt: dto.starts_at,
      endsAt: dto.ends_at,
      actorUserId: user.user_id,
      actorRole: user.role,
    });
  }

  @Post('schedule/discount-rules/:ruleId/toggle')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  async toggleScheduleDiscountRule(
    @AuthUser() user: AuthenticatedUser,
    @Param('ruleId', ParseUUIDPipe) ruleId: string,
    @Body() body: { active: boolean },
  ) {
    return this.policies.toggleScheduleDiscountRule({
      ruleId,
      active: Boolean(body.active),
      actorUserId: user.user_id,
      actorRole: user.role,
    });
  }

  @Delete('schedule/discount-rules/:ruleId')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  async deleteScheduleDiscountRule(
    @AuthUser() user: AuthenticatedUser,
    @Param('ruleId', ParseUUIDPipe) ruleId: string,
  ) {
    return this.policies.deleteScheduleDiscountRule({
      ruleId,
      actorUserId: user.user_id,
      actorRole: user.role,
    });
  }

  // ── Payment: pay with YARA Wallet ──────────────────────────────────────
  @Post(':bookingId/payment/wallet')
  @Roles('patient', 'caregiver', 'doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async payWithWallet(
    @AuthUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() dto: { idempotency_key?: string },
    @Headers('idempotency-key') idemHeader?: string | string[],
  ) {
    return this.payments.payWithWallet({
      bookingId,
      patientUserId: user.user_id,
      idempotencyKey: idempotencyKey(idemHeader, dto?.idempotency_key),
    });
  }

  // ── Payment: initiate ──────────────────────────────────────────────────
  @Post(':bookingId/payment/initiate')
  @Roles('patient', 'caregiver', 'doctor', 'pharmacist', 'admin', 'super_admin')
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
  @Roles('patient', 'caregiver', 'doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async verifyPayment(
    @AuthUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() dto: VerifyBookingPaymentDto,
  ) {
    return this.payments.verifyPayment({
      bookingId,
      actorUserId: user.user_id,
      paymentReference: dto.paymentReference,
      authority: dto.authority ?? null,
      signature: dto.signature ?? null,
      gatewayTimestamp: dto.gatewayTimestamp ?? null,
    });
  }

  // ── Payment: intents + refunds for a booking ───────────────────────────
  @Get(':bookingId/payment')
  @Roles('patient', 'caregiver', 'admin', 'super_admin')
  async paymentForBooking(
    @AuthUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
  ) {
    // Authorization and payer scoping happen on the server; predictable booking
    // ids must not expose another payer's wallet or refund metadata.
    return this.payments.listPaymentDetailsForBooking({
      bookingId,
      actorUserId: user.user_id,
      actorRole: user.role,
    });
  }

  // ── Refund: request ────────────────────────────────────────────────────
  @Post(':bookingId/refund')
  @Roles('patient', 'caregiver', 'admin', 'super_admin')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async requestRefund(
    @AuthUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() dto: RequestRefundDto,
    @Headers('idempotency-key') idemHeader?: string | string[],
  ) {
    const actorRole = bookingActorRole(user) === 'admin' ? 'admin' : 'patient';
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

  @Get('transactions')
  @Roles('admin', 'super_admin')
  @Permissions(BOOKING_OPERATIONS_READ)
  async listTransactions(
    @Query('status') status?: string,
    @Query('gateway') gateway?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.payments.listOpsTransactions({
      status: status || undefined,
      gateway: gateway || undefined,
      search: search || undefined,
      limit: limit ? Number(limit) : 50,
      offset: offset ? Number(offset) : 0,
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

  @Get('analytics')
  @Roles('admin', 'super_admin')
  @Permissions(BOOKING_OPERATIONS_READ)
  async getAnalytics(@Query() query: AnalyticsQueryDto) {
    return this.bookings.getAnalytics({
      providerUserId: query.provider_user_id,
      fromDate: query.from_date,
      toDate: query.to_date,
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
