import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import {
  SUPPORT_TICKET_PRIORITIES,
  SUPPORT_TICKET_CONTEXT_PAGES,
  type SupportTicketContextPage,
  type SupportTicketPriority,
} from '../../../entities/communication/chat-conversation.entity';

/** OPS-043 — PATCH /support/tickets/:id/priority payload. */
export class TicketPriorityDto {
  @ApiProperty({ enum: SUPPORT_TICKET_PRIORITIES })
  @IsIn(SUPPORT_TICKET_PRIORITIES)
  priority!: SupportTicketPriority;
}

/** OPS-043 — PATCH /support/tickets/:id/category payload. */
export class TicketCategoryDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  category_id!: string;
}

/** OPS-043 — PATCH /support/tickets/:id/assignee payload (null = unassign). */
export class TicketAssigneeDto {
  @ApiProperty({ type: 'string', format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  assignee_id?: string | null;
}

/**
 * OPS-043 — POST /support/tickets payload (customer self-service creation).
 *
 * opened_by / organization_id / customer relationship are SERVER-derived —
 * they are deliberately NOT accepted fields. SYSTEM visibility and
 * author_role are never client-selectable. Priority is validated but
 * optional (defaults NORMAL). Idempotency-Key on this route is finalized in
 * OPS-047 — no second idempotency mechanism is introduced here.
 */
export class CreateTicketDto {
  @ApiProperty({ minLength: 1, maxLength: 200 })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  subject!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  category_id!: string;

  @ApiPropertyOptional({ enum: SUPPORT_TICKET_PRIORITIES, default: 'NORMAL' })
  @IsOptional()
  @IsIn(SUPPORT_TICKET_PRIORITIES)
  priority?: SupportTicketPriority;

  @ApiPropertyOptional({ minLength: 1, maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  initial_message?: string;

  /**
   * OPS-063 — ADDITIVE, optional: the screen the user reported FROM
   * (context-preservation playbook). Pure provenance metadata: it is never
   * an authorization input and defaults to absent (backward compatible).
   */
  @ApiPropertyOptional({ enum: SUPPORT_TICKET_CONTEXT_PAGES })
  @IsOptional()
  @IsIn(SUPPORT_TICKET_CONTEXT_PAGES)
  context_page?: SupportTicketContextPage;
}
