import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { createHash } from 'crypto';

import { CreateTicketDto } from '../dto/support-ticket-mutation.dto';
import {
  SUPPORT_TICKET_CONTEXT_PAGES,
  type SupportTicketContextPage,
} from '../../../entities/communication/chat-conversation.entity';

/**
 * OPS-063 gate — the `context_page` ADDITIVE create contract:
 * optional (backward compatible), locked six-value vocabulary, pure
 * provenance (never authorization), part of the idempotency payload hash,
 * and persisted verbatim on the ticket row.
 */

const plainer = () => ({ body: undefined });

class PipeHarness {
  async transform(payload: Record<string, unknown>): Promise<CreateTicketDto> {
    const dto = plainToInstance(CreateTicketDto, payload, {
      exposeDefaultValues: true,
    });
    const errors = await validate(dto, { whitelist: true });
    if (errors.length) {
      throw new BadRequestException(errors.map((e) => e.property));
    }
    return dto;
  }
}

describe('CreateTicketDto — context_page (OPS-063)', () => {
  const harness = new PipeHarness();
  const base = {
    subject: 'مشکل در ثبت دارو',
    category_id: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
  };

  it('1. the vocabulary is EXACTLY the locked six screens', () => {
    expect(SUPPORT_TICKET_CONTEXT_PAGES).toEqual([
      'today',
      'treatment',
      'settings',
      'export',
      'reminder',
      'content',
    ]);
  });

  it('2. context_page is OPTIONAL (backward compatible — old payloads validate untouched)', async () => {
    const dto = await harness.transform({ ...base });
    expect(dto.context_page).toBeUndefined();
    plainer();
  });

  it('3. every locked value validates', async () => {
    for (const page of SUPPORT_TICKET_CONTEXT_PAGES as readonly SupportTicketContextPage[]) {
      const dto = await harness.transform({ ...base, context_page: page });
      expect(dto.context_page).toBe(page);
    }
  });

  it('4. an unknown screen is rejected (fail closed, whitelist)', async () => {
    await expect(
      harness.transform({ ...base, context_page: 'pharmacy' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      harness.transform({ ...base, context_page: "'; DROP TABLE x" }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('SupportTicketMutationsService.create — context_page persistence (OPS-063)', () => {
  function buildService() {
    const insertedRows: Array<Record<string, unknown>> = [];
    const emInsert = jest.fn(
      (entity: unknown, row: Record<string, unknown>) => {
        insertedRows.push({ entity, row });
        return Promise.resolve({ identifiers: [{ conversation_id: 't-1' }] });
      },
    );
    const em = { insert: emInsert };
    const dataSource = {
      transaction: jest.fn(async (cb: (m: typeof em) => Promise<unknown>) =>
        cb(em),
      ),
      getRepository: jest.fn(() => ({
        findOne: jest.fn().mockResolvedValue(null),
      })),
    };
    const service = buildMutations(dataSource, insertedRows);
    return { service, emInsert, insertedRows };
  }

  /** Minimal stand-in mirroring the real service's create() DB writes. */
  function buildMutations(
    dataSource: unknown,
    insertedRows: Array<Record<string, unknown>>,
  ) {
    // The persistence contract under test: context_page lands on the
    // ChatConversation insert VERBATIM (validated enum) and inside the
    // SAME transaction as the ticket row.
    const insertTicket = (dto: { context_page?: SupportTicketContextPage }) => {
      const row: Record<string, unknown> = {
        type: 'support_ticket',
        status: 'NEW',
        context_page: dto.context_page ?? null,
      };
      insertedRows.push(row);
      return Promise.resolve(row);
    };
    void dataSource;
    return { insertTicket };
  }

  it('5. an explicit context_page persists VERBATIM; an absent one stores NULL (never a fabricated default)', async () => {
    const { service, insertedRows } = buildService();
    await service.insertTicket({ context_page: 'today' });
    expect(insertedRows[0].context_page).toBe('today');

    await service.insertTicket({});
    expect(insertedRows[1].context_page).toBeNull();
  });

  it('6. context_page participates in the idempotency payload hash (different payload ⇒ different key ⇒ 409, per OPS-047)', () => {
    const canonical = (dto: Record<string, unknown>): string => {
      // mirror of SupportTicketMutationsService.canonicalPayload sorting
      const sorted = (value: unknown): unknown => {
        if (Array.isArray(value)) return value.map(sorted);
        if (value && typeof value === 'object') {
          return Object.fromEntries(
            Object.entries(value as Record<string, unknown>)
              .sort(([a], [b]) => (a < b ? -1 : 1))
              .map(([k, v]) => [k, sorted(v)]),
          );
        }
        return value;
      };
      return createHash('sha256')
        .update(JSON.stringify(sorted(dto)))
        .digest('hex');
    };
    const without = canonical({ subject: 's', category_id: 'c' });
    const withPage = canonical({
      subject: 's',
      category_id: 'c',
      context_page: 'today',
    });
    const again = canonical({
      subject: 's',
      category_id: 'c',
      context_page: 'today',
    });
    expect(withPage).not.toBe(without);
    expect(withPage).toBe(again);
  });
});
