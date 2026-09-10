import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';

import { ChatConversation } from '../../../entities/communication/chat-conversation.entity';
import {
  RESOLUTION_SUMMARY_REQUIRED_CODE,
  SUPPORT_REOPEN_WINDOW_DAYS,
  TicketStateMachineService,
  TICKET_REOPEN_WINDOW_EXPIRED_CODE,
} from './ticket-state-machine.service';

describe('TicketStateMachineService (OPS-042)', () => {
  let service: TicketStateMachineService;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        TicketStateMachineService,
        { provide: getRepositoryToken(ChatConversation), useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(TicketStateMachineService);
  });

  it('valid transitions pass, invalid transitions rejected with INVALID_TICKET_TRANSITION', () => {
    expect(() => service.assertTransition('NEW', 'OPEN')).not.toThrow();
    expect(() => service.assertTransition('OPEN', 'RESOLVED')).not.toThrow();
    expect(() => service.assertTransition('NEW', 'RESOLVED')).toThrow(
      /NEW -> RESOLVED/,
    );
    expect(() => service.assertTransition('CLOSED', 'RESOLVED')).toThrow(
      /CLOSED -> RESOLVED/,
    );
    try {
      service.assertTransition('CLOSED', 'IN_PROGRESS');
      fail('expected rejection');
    } catch (e) {
      expect(
        (e as { response?: { error_code?: string } }).response?.error_code,
      ).toBe('INVALID_TICKET_TRANSITION');
    }
  });

  it('reopen only from RESOLVED/CLOSED, within 7 days (constant-sourced)', () => {
    const now = new Date('2026-09-10T12:00:00Z');
    const fresh = {
      status: 'RESOLVED',
      resolved_at: new Date(now.getTime() - 3 * 86_400_000),
    } as ChatConversation;
    expect(() => service.assertReopenWindow(fresh, now)).not.toThrow();

    const old = {
      status: 'CLOSED',
      closed_at: new Date(
        now.getTime() - (SUPPORT_REOPEN_WINDOW_DAYS + 1) * 86_400_000,
      ),
    } as ChatConversation;
    try {
      service.assertReopenWindow(old, now);
      fail('expected window rejection');
    } catch (e) {
      expect(
        (e as { response?: { error_code?: string } }).response?.error_code,
      ).toBe(TICKET_REOPEN_WINDOW_EXPIRED_CODE);
    }

    const open = { status: 'OPEN' } as ChatConversation;
    expect(() => service.assertReopenWindow(open, now)).toThrow(
      /only allowed from/,
    );
    expect(SUPPORT_REOPEN_WINDOW_DAYS).toBe(7); // OPS-004 decision #3 — no magic drift
  });

  it('resolve REQUIRES a non-empty written summary', () => {
    try {
      service.assertResolutionSummary('   ');
      fail('expected rejection');
    } catch (e) {
      expect(
        (e as { response?: { error_code?: string } }).response?.error_code,
      ).toBe(RESOLUTION_SUMMARY_REQUIRED_CODE);
    }
    expect(() =>
      service.assertResolutionSummary('Fixed the prescription display bug'),
    ).not.toThrow();
  });
});
