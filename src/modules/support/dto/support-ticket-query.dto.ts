import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

import {
  CONVERSATION_TYPES,
  SUPPORT_TICKET_PRIORITIES,
  SUPPORT_TICKET_STATUSES,
  type ConversationType,
  type SupportTicketPriority,
  type SupportTicketStatus,
} from '../../../entities/communication/chat-conversation.entity';

/**
 * OPS-043 — query contract of `GET /support/tickets`.
 *
 * The ONE backend pagination convention (1-based page/limit, the
 * connection-query.dto.ts / ListUsersQueryDto convention). Every filter
 * NARROWS the already server-derived scope (staff orgs / customer
 * ownership) — a client filter can never EXPAND authorization, and
 * organization_id is deliberately NOT a parameter (server-derived scope).
 */

/** Repeated params (`status=A&status=B`) and single values both normalize. */
const toArray = ({ value }: { value: unknown }): unknown =>
  Array.isArray(value) ? value : [value];

/** `true`/`false` strings → real booleans WITHOUT Boolean()'s 'false'→true trap. */
const toBool = ({ value }: { value: unknown }): unknown => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
};

/** assignee=me | assignee=none | assignee=<uuid> (validated). */
const ASSIGNEE_PATTERN =
  /^(me|none|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export const SUPPORT_SORT_ORDERS = [
  'updated_desc',
  'updated_asc',
  'created_desc',
  'created_asc',
] as const;
export type SupportSortOrder = (typeof SUPPORT_SORT_ORDERS)[number];

export class ListSupportTicketsQueryDto {
  /** OPS-082 — ADDITIVE narrowing filter (never broadens a scope). */
  @ApiPropertyOptional({ enum: CONVERSATION_TYPES })
  @IsOptional()
  @IsIn(CONVERSATION_TYPES)
  type?: ConversationType;

  @ApiPropertyOptional({
    description:
      'Bounded search over ticket subject and message content (max 64 chars; %/_ escaped server-side)',
    maxLength: 64,
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  q?: string;

  @ApiPropertyOptional({ enum: SUPPORT_TICKET_STATUSES, isArray: true })
  @IsOptional()
  @Transform(toArray)
  @IsArray()
  @ArrayMaxSize(SUPPORT_TICKET_STATUSES.length)
  @IsIn(SUPPORT_TICKET_STATUSES, { each: true })
  status?: SupportTicketStatus[];

  @ApiPropertyOptional({ enum: SUPPORT_TICKET_PRIORITIES, isArray: true })
  @IsOptional()
  @Transform(toArray)
  @IsArray()
  @ArrayMaxSize(SUPPORT_TICKET_PRIORITIES.length)
  @IsIn(SUPPORT_TICKET_PRIORITIES, { each: true })
  priority?: SupportTicketPriority[];

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  category?: string;

  /** `me` (the actor), `none` (unassigned) or an explicit user uuid. */
  @ApiPropertyOptional({ description: 'me | none | <assignee user uuid>' })
  @IsOptional()
  @Matches(ASSIGNEE_PATTERN, {
    message: 'assignee must be "me", "none" or a user uuid',
  })
  assignee?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  has_unread?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  escalated?: boolean;

  @ApiPropertyOptional({ format: 'date-time', description: 'inclusive' })
  @IsOptional()
  @IsISO8601({ strict: true })
  updated_from?: string;

  @ApiPropertyOptional({ format: 'date-time', description: 'inclusive' })
  @IsOptional()
  @IsISO8601({ strict: true })
  updated_to?: string;

  @ApiPropertyOptional({ enum: SUPPORT_SORT_ORDERS, default: 'updated_desc' })
  @IsOptional()
  @IsIn(SUPPORT_SORT_ORDERS)
  sort?: SupportSortOrder = 'updated_desc';

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 50;
}

/** OPS-043 — bounded cursor contract of `GET /support/tickets/:id/messages`. */
export class TicketMessagesQueryDto {
  /** Return messages with conversation_seq strictly BEFORE this cursor. */
  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  before_seq?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 50;
}
