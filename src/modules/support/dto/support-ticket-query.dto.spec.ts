import { plainToInstance } from 'class-transformer';
import { ValidationPipe } from '@nestjs/common';
import { validateSync } from 'class-validator';

import {
  ListSupportTicketsQueryDto,
  TicketMessagesQueryDto,
} from './support-ticket-query.dto';
import {
  CreateTicketDto,
  TicketAssigneeDto,
  TicketCategoryDto,
  TicketPriorityDto,
} from './support-ticket-mutation.dto';

/**
 * OPS-043 unit gate — every list filter / mutation payload REJECTS malformed
 * input with the standard ValidationPipe 400 (whitelist + transform, global).
 * The boundary is the DTO; nothing downstream tolerates unvalidated values.
 */
const validate = <T extends object>(
  dtoClass: new () => T,
  plain: Record<string, unknown>,
): string[][] =>
  validateSync(
    plainToInstance(dtoClass, plain, { exposeDefaultValues: true }),
    {
      whitelist: true,
    },
  ).map((e) => Object.keys(e.constraints ?? {}));

describe('ListSupportTicketsQueryDto (OPS-043)', () => {
  it('accepts defaults and normalizes single values into arrays', () => {
    const dto = plainToInstance(
      ListSupportTicketsQueryDto,
      {},
      { exposeDefaultValues: true },
    );
    expect(dto.page).toBe(1);
    expect(dto.limit).toBe(50);
    expect(dto.sort).toBe('updated_desc');

    const single = plainToInstance(ListSupportTicketsQueryDto, {
      status: 'OPEN',
    });
    expect(Array.isArray(single.status)).toBe(true);
    expect(validate(ListSupportTicketsQueryDto, { status: 'OPEN' })).toEqual(
      [],
    );
  });

  it('rejects malformed status / priority / sort / assignee values', () => {
    expect(
      validate(ListSupportTicketsQueryDto, { status: ['HACKED'] }),
    ).toContainEqual(['isIn']);
    expect(
      validate(ListSupportTicketsQueryDto, { priority: ['nope'] }),
    ).toContainEqual(['isIn']);
    expect(
      validate(ListSupportTicketsQueryDto, { sort: 'subject_random' }),
    ).toContainEqual(['isIn']);
    expect(
      validate(ListSupportTicketsQueryDto, { assignee: 'drop table' }),
    ).toEqual([['matches']]);
    expect(validate(ListSupportTicketsQueryDto, { assignee: 'me' })).toEqual(
      [],
    );
    expect(validate(ListSupportTicketsQueryDto, { assignee: 'none' })).toEqual(
      [],
    );
    expect(
      validate(ListSupportTicketsQueryDto, {
        assignee: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
      }),
    ).toEqual([]);
  });

  it('rejects out-of-bounds pagination and malformed dates/booleans', () => {
    expect(validate(ListSupportTicketsQueryDto, { limit: 101 })).toContainEqual(
      ['max'],
    );
    expect(validate(ListSupportTicketsQueryDto, { limit: 0 })).toContainEqual([
      'min',
    ]);
    expect(validate(ListSupportTicketsQueryDto, { page: -1 })).toContainEqual([
      'min',
    ]);
    expect(
      validate(ListSupportTicketsQueryDto, { updated_from: 'yesterday' }),
    ).toContainEqual(['isIso8601']);
    expect(
      validate(ListSupportTicketsQueryDto, { escalated: 'maybe' }),
    ).toContainEqual(['isBoolean']);
    expect(
      validate(ListSupportTicketsQueryDto, { has_unread: 'true' }),
    ).toEqual([]);
  });

  it('bounds the search string', () => {
    expect(
      validate(ListSupportTicketsQueryDto, { q: 'x'.repeat(65) }),
    ).toContainEqual(['maxLength']);
    expect(validate(ListSupportTicketsQueryDto, { q: 'اب' })).toEqual([]);
  });
});

describe('TicketMessagesQueryDto (OPS-043)', () => {
  it('bounds limit and requires a positive integer cursor', () => {
    expect(validate(TicketMessagesQueryDto, { limit: 100 })).toEqual([]);
    expect(validate(TicketMessagesQueryDto, { limit: 101 })).toContainEqual([
      'max',
    ]);
    expect(validate(TicketMessagesQueryDto, { before_seq: 0 })).toContainEqual([
      'min',
    ]);
    expect(
      validate(TicketMessagesQueryDto, { before_seq: 2.5 }),
    ).toContainEqual(['isInt']);
  });
});

describe('Ticket mutation + create DTOs (OPS-043)', () => {
  it('priority whitelist', () => {
    expect(validate(TicketPriorityDto, { priority: 'URGENT' })).toEqual([]);
    expect(
      validate(TicketPriorityDto, { priority: 'CRITICAL' }),
    ).toContainEqual(['isIn']);
    expect(validate(TicketPriorityDto, {})).toContainEqual(['isIn']);
  });

  it('category must be a uuid', () => {
    expect(
      validate(TicketCategoryDto, {
        category_id: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
      }),
    ).toEqual([]);
    expect(
      validate(TicketCategoryDto, { category_id: 'billing' }),
    ).toContainEqual(['isUuid']);
  });

  it('assignee_id must be a uuid when present', () => {
    expect(validate(TicketAssigneeDto, {})).toEqual([]); // absent = ok
    expect(
      validate(TicketAssigneeDto, {
        assignee_id: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
      }),
    ).toEqual([]);
    expect(
      validate(TicketAssigneeDto, { assignee_id: '../etc/passwd' }),
    ).toContainEqual(['isUuid']);
  });

  it('create payload validates subject/category/message bounds', async () => {
    const ok = {
      subject: 'پرداخت تکراری',
      category_id: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
      priority: 'HIGH',
      initial_message: 'سلام',
    };
    expect(validate(CreateTicketDto, ok)).toEqual([]);
    expect(validate(CreateTicketDto, { ...ok, subject: '' })).toContainEqual([
      'minLength',
    ]);
    expect(
      validate(CreateTicketDto, { ...ok, subject: 'x'.repeat(201) }),
    ).toContainEqual(['maxLength']);
    expect(
      validate(CreateTicketDto, {
        ...ok,
        initial_message: 'x'.repeat(5001),
      }),
    ).toContainEqual(['maxLength']);
    expect(
      validate(CreateTicketDto, { ...ok, priority: 'URGENT+' }),
    ).toContainEqual(['isIn']);
    // organization_id / opened_by / author_role / visibility are NOT inputs —
    // the GLOBAL ValidationPipe (whitelist+transform) strips them before the
    // service ever sees them; asserted through the real pipe, not a re-run
    // of class-validator defaults.
    const pipe = new ValidationPipe({ whitelist: true, transform: true });
    const out: unknown = await pipe.transform(
      {
        ...ok,
        organization_id: 'org-B',
        opened_by: 'victim',
        visibility: 'SYSTEM',
      },
      { metatype: CreateTicketDto, type: 'body' },
    );
    const smuggled = out as Record<string, unknown>;
    expect('organization_id' in smuggled).toBe(false);
    expect('opened_by' in smuggled).toBe(false);
    expect('visibility' in smuggled).toBe(false);
  });
});
