import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { SupportTicketsService } from '../services/support-tickets.service';
import { SupportTicketQueriesService } from '../services/support-ticket-queries.service';
import { SupportTicketMutationsService } from '../services/support-ticket-mutations.service';
import {
  ListSupportTicketsQueryDto,
  TicketMessagesQueryDto,
} from '../dto/support-ticket-query.dto';
import { SupportCustomerContextService } from '../services/support-customer-context.service';
import { SupportTicketMessagesService } from '../services/support-ticket-messages.service';
import { IsIn, IsOptional, IsString } from 'class-validator';
import {
  CreateTicketMessageDto,
  EditTicketMessageDto,
} from '../dto/support-ticket-message.dto';

/** OPS-045 — context query contract: access_reason is an EXACT value. */
export class CustomerContextQueryDto {
  @IsIn(['ticket_id'], {
    message: 'access_reason must be exactly "ticket_id"',
  })
  access_reason!: 'ticket_id';

  /** Reserved for future level narrowing — only the exact value is valid. */
  @IsOptional()
  @IsString()
  level?: string;
}
import { DoctorThreadCreateDto } from '../dto/doctor-thread-create.dto';
import {
  CreateTicketDto,
  TicketAssigneeDto,
  TicketCategoryDto,
  TicketPriorityDto,
} from '../dto/support-ticket-mutation.dto';

/**
 * OPS-041/043 — the Support ticket surface. Every id-based route re-enters
 * SupportTicketsService.authorizeTicket (the ONE policy gate — route-policy
 * coverage spec); staff-only routes additionally declare explicit
 * @Permissions. Ticket creation and the message thread are DUAL AUDIENCE
 * (the ticket's own customer by relationship) — a staff-only route gate
 * would block legitimate customers, so the policy decides inside
 * (fail-closed, deny-audited).
 */
@ApiTags('support')
@ApiBearerAuth('bearer')
@Controller('support/tickets')
@UseGuards(JwtAccessGuard, PermissionGuard)
export class SupportTicketsController {
  constructor(
    private readonly supportTickets: SupportTicketsService,
    private readonly queries: SupportTicketQueriesService,
    private readonly mutations: SupportTicketMutationsService,
    private readonly context: SupportCustomerContextService,
    private readonly ticketMessages: SupportTicketMessagesService,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      "DUAL AUDIENCE list — staff inbox (requires support.ticket.read, live-checked, deny-audited) + the actor's own tickets by relationship; server-derived scope, server-side filters, bounded page/limit, stable ordering",
  })
  list(
    @Query() query: ListSupportTicketsQueryDto,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.queries.listTickets(actor, query);
  }

  @Post()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Create a support ticket (self-service) — Idempotency-Key REQUIRED (principal-scoped: same key + same request replays, same key + different request → 409 SUPPORT_IDEMPOTENCY_KEY_CONFLICT); opened_by/organization/customer relationship derived server-side; one active case per (customer, category); throttled 20/min',
  })
  @ApiBadRequestResponse({
    description: 'VALIDATION_FAILED | SUPPORT_IDEMPOTENCY_KEY_REQUIRED',
  })
  @ApiConflictResponse({
    description:
      'SUPPORT_ACTIVE_CASE_EXISTS | SUPPORT_IDEMPOTENCY_KEY_CONFLICT (same key, different request)',
  })
  create(
    @Body() dto: CreateTicketDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.mutations.create(actor, dto, idempotencyKey);
  }

  /**
   * OPS-082 — open (or return) the doctor↔patient care thread with one of
   * the doctor's OWN connected patients. Same ONE conversation/message
   * model + idempotency + audit infrastructure as ticket creation; NO
   * doctor_* model. The actor must be the authenticated doctor with the
   * LIVE `doctor.conversation.send` permission — admins/pharmacists do NOT
   * inherit doctor capabilities. Throttled like ticket creation.
   */
  @Post('doctor-threads')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Open (idempotently) a doctor_patient care thread with one connected patient — Idempotency-Key REQUIRED (principal-scoped); one active thread per (doctor, patient); the patient must be CURRENTLY connected to the requesting doctor (server-derived), otherwise the canonical non-disclosing 403',
  })
  @ApiForbiddenResponse({
    description: 'DOCTOR_CONNECTION_REQUIRED | SUPPORT_PERMISSION_DENIED',
  })
  @ApiBadRequestResponse({
    description: 'VALIDATION_FAILED | SUPPORT_IDEMPOTENCY_KEY_REQUIRED',
  })
  createDoctorThread(
    @Body() dto: DoctorThreadCreateDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.mutations.createDoctorThread(actor, dto, idempotencyKey);
  }

  @Get(':ticket_id/messages')
  @ApiOperation({
    summary:
      'Bounded message thread (cursor before_seq) — visibility enforced at the data-access layer (customers never see INTERNAL)',
  })
  @ApiForbiddenResponse({
    description:
      'SUPPORT_CROSS_ORG | SUPPORT_PERMISSION_DENIED | SUPPORT_FORBIDDEN (non-staff foreign actors receive 404)',
  })
  @ApiNotFoundResponse({ description: 'Unknown ticket (hidden tickets 404)' })
  messages(
    @Param('ticket_id', ParseUUIDPipe) ticketId: string,
    @Query() query: TicketMessagesQueryDto,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.queries.getTicketMessages(actor, ticketId, query);
  }

  @Post(':ticket_id/messages')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Post a ticket message — Idempotency-Key REQUIRED (per-conversation exactly-once; same key + different content/author → 409 SUPPORT_IDEMPOTENCY_KEY_CONFLICT); visibility CUSTOMER|INTERNAL only (SYSTEM is server-only); author_role server-derived (customer→CUSTOMER, staff→AGENT); conversation_seq assigned under a row lock; INTERNAL requires support.ticket.note_internal; CLOSED denies replies; throttled 60/min',
  })
  @ApiForbiddenResponse({
    description:
      'SUPPORT_TICKET_CLOSED | SUPPORT_CROSS_ORG | SUPPORT_PERMISSION_DENIED | SUPPORT_FORBIDDEN (non-staff foreign actors receive 404)',
  })
  @ApiBadRequestResponse({
    description:
      'SUPPORT_IDEMPOTENCY_KEY_REQUIRED | SUPPORT_MESSAGE_VISIBILITY_INVALID | SUPPORT_MESSAGE_EMPTY | SUPPORT_MESSAGE_TOO_LONG',
  })
  postMessage(
    @Param('ticket_id', ParseUUIDPipe) ticketId: string,
    @Body() dto: CreateTicketMessageDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.ticketMessages.create(actor, ticketId, dto, idempotencyKey);
  }

  @Patch(':ticket_id/messages/:message_id')
  @ApiOperation({
    summary:
      'Edit OWN message (creator-only, row preserved, edited_at set; INTERNAL edits still require support.ticket.note_internal) — audited with length only, never text',
  })
  @ApiForbiddenResponse({
    description:
      'SUPPORT_MESSAGE_NOT_AUTHOR semantics → 404 for non-authors (no existence leak) | SUPPORT_TICKET_CLOSED | SUPPORT_FORBIDDEN',
  })
  editMessage(
    @Param('ticket_id', ParseUUIDPipe) ticketId: string,
    @Param('message_id', ParseUUIDPipe) messageId: string,
    @Body() dto: EditTicketMessageDto,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.ticketMessages.edit(actor, ticketId, messageId, dto);
  }

  @Delete(':ticket_id/messages/:message_id')
  @ApiOperation({
    summary:
      'Soft-delete OWN message (creator-only; deleted_at set, row preserved) — audited with length only, never text',
  })
  deleteMessage(
    @Param('ticket_id', ParseUUIDPipe) ticketId: string,
    @Param('message_id', ParseUUIDPipe) messageId: string,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.ticketMessages.remove(actor, ticketId, messageId);
  }

  @Patch(':ticket_id/read')
  @ApiOperation({
    summary:
      'Mark ticket read for THIS actor (server-side participant last_read_at; per-actor state, unread math in the list filters INTERNAL for customers)',
  })
  markRead(
    @Param('ticket_id', ParseUUIDPipe) ticketId: string,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.ticketMessages.markRead(actor, ticketId);
  }

  @Patch(':ticket_id/priority')
  @Permissions('support.ticket.priority')
  @ApiOperation({
    summary:
      'Set ticket priority (support.ticket.priority; transactionally audited)',
  })
  @ApiForbiddenResponse({
    description:
      'SUPPORT_PERMISSION_DENIED | SUPPORT_FORBIDDEN | SUPPORT_CROSS_ORG',
  })
  @ApiNotFoundResponse({ description: 'Unknown ticket (hidden tickets 404)' })
  setPriority(
    @Param('ticket_id', ParseUUIDPipe) ticketId: string,
    @Body() dto: TicketPriorityDto,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.mutations.setPriority(actor, ticketId, dto.priority);
  }

  @Patch(':ticket_id/category')
  @Permissions('support.ticket.category')
  @ApiOperation({
    summary:
      'Move ticket to another (existing, enabled) category (support.ticket.category; transactionally audited)',
  })
  @ApiForbiddenResponse({
    description:
      'SUPPORT_PERMISSION_DENIED | SUPPORT_FORBIDDEN | SUPPORT_CROSS_ORG',
  })
  @ApiNotFoundResponse({ description: 'Unknown ticket (hidden tickets 404)' })
  setCategory(
    @Param('ticket_id', ParseUUIDPipe) ticketId: string,
    @Body() dto: TicketCategoryDto,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.mutations.setCategory(actor, ticketId, dto.category_id);
  }

  @Patch(':ticket_id/assignee')
  @Permissions('support.ticket.assign')
  @ApiOperation({
    summary:
      'Assign/unassign (support.ticket.assign) — target must be an active support-team member of THIS org; assignment never grants access by itself',
  })
  @ApiForbiddenResponse({
    description:
      'SUPPORT_PERMISSION_DENIED | SUPPORT_FORBIDDEN | SUPPORT_CROSS_ORG',
  })
  @ApiNotFoundResponse({ description: 'Unknown ticket (hidden tickets 404)' })
  setAssignee(
    @Param('ticket_id', ParseUUIDPipe) ticketId: string,
    @Body() dto: TicketAssigneeDto,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.mutations.setAssignee(actor, ticketId, dto.assignee_id ?? null);
  }

  @Get(':ticket_id/customer-context')
  @Permissions('support.context.read_basic')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'MINIMUM-NECESSARY customer context (support.context.read_basic; care_summary additionally requires support.context.read_care). access_reason=ticket_id EXACTLY required; CLOSED ticket → 403; every access audited as support.context.view with levels + returned field KEYS only',
  })
  @ApiForbiddenResponse({
    description:
      'SUPPORT_PERMISSION_DENIED | SUPPORT_FORBIDDEN | SUPPORT_CROSS_ORG | SUPPORT_TICKET_CLOSED | SUPPORT_CONTEXT_REASON_INVALID (non-staff foreign actors receive 404)',
  })
  @ApiNotFoundResponse({ description: 'Unknown ticket (hidden tickets 404)' })
  customerContext(
    @Param('ticket_id', ParseUUIDPipe) ticketId: string,
    @Query() query: CustomerContextQueryDto,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.context.getCustomerContext(
      actor,
      ticketId,
      query.access_reason,
    );
  }

  @Get(':ticket_id')
  @ApiOperation({
    summary:
      'Ticket detail (SupportAccessPolicy-enforced: org isolation, customer ownership, 403/404 semantics) + backend-calculated allowed_actions',
  })
  @ApiForbiddenResponse({
    description:
      'SUPPORT_CROSS_ORG | SUPPORT_PERMISSION_DENIED | SUPPORT_FORBIDDEN — staff-only knowledge; foreign customers receive 404',
  })
  @ApiNotFoundResponse({
    description:
      'Unknown ticket — or hidden from a non-staff actor (no existence leak)',
  })
  detail(
    @Param('ticket_id', ParseUUIDPipe) ticketId: string,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.queries.getTicketDetail(actor, ticketId);
  }
}
