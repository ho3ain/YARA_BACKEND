import { ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';

import { User } from '../../../entities/auth/user.entity';
import { ChatConversation } from '../../../entities/communication/chat-conversation.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { MedicationPlan } from '../../../entities/medication/medication-plan.entity';
import { MedicationAdherence } from '../../../entities/medication/medication-adherence.entity';
import { SupportTicketEvent } from '../../../entities/communication/support-taxonomy.entity';
import { AuditService } from '../../audit/services/audit.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { SupportTicketsService } from './support-tickets.service';
import { SupportAccessPolicyService } from './support-access-policy.service';

/**
 * OPS-045 — MINIMUM-NECESSARY customer context for support.
 *
 * This endpoint is NOT a Health-360 / medical-record viewer. The projection
 * below is EXHAUSTIVE: fields not listed here cannot be returned because the
 * queries select exactly these columns (no SELECT *, no entity dump).
 *
 * Levels (exactly the locked three):
 *   account        → support.context.read_basic  — masked email, role,
 *                    account status, joined date, patient-profile existence.
 *   product_state  → support.context.read_basic  — active medication COUNT,
 *                    active plan flag. (No names here.)
 *   care_summary   → support.context.read_care   — active medication NAMES
 *                    (bounded), active plan flag, adherence BAND
 *                    (14-day aggregate — never raw logs), the customer's
 *                    recent TECHNICAL support events (action + timestamp
 *                    only).
 *
 * Truthfulness: any field with no real source is omitted (the customer
 * having no patient profile yields empty product_state/care_summary — never
 * fabricated data).
 */

/** Adherence band thresholds (documented in OpenAPI). */
const ADHERENCE_WINDOW_DAYS = 14;
const ADHERENCE_GOOD = 0.8;
const ADHERENCE_MEDIUM = 0.5;
const MEDICATION_NAMES_LIMIT = 20;
const TECHNICAL_EVENTS_LIMIT = 5;

function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const [local, domain] = email.split('@');
  if (!domain) return '***';
  const head = local.slice(0, 1);
  return `${head}${'*'.repeat(Math.max(local.length - 1, 2))}@${domain}`;
}

@Injectable()
export class SupportCustomerContextService {
  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,
    @InjectRepository(ChatConversation)
    private readonly tickets: Repository<ChatConversation>,
    @InjectRepository(Patient)
    private readonly patients: Repository<Patient>,
    @InjectRepository(PatientMedication)
    private readonly patientMedications: Repository<PatientMedication>,
    @InjectRepository(MedicationPlan)
    private readonly medicationPlans: Repository<MedicationPlan>,
    @InjectRepository(MedicationAdherence)
    private readonly adherence: Repository<MedicationAdherence>,
    @InjectRepository(SupportTicketEvent)
    private readonly ticketEvents: Repository<SupportTicketEvent>,
    private readonly supportTickets: SupportTicketsService,
    private readonly policy: SupportAccessPolicyService,
    private readonly audit: AuditService,
    /**
     * A support agent is not the patient and never becomes one: the context read
     * runs in the named `support-customer` system context, which the policies
     * accept for SELECT only. The agent's own authority was already decided by
     * `SupportAccessPolicyService`; this only lets the read cross the RLS wall.
     */
    @Optional()
    private readonly rls?: RlsContextService,
  ) {}

  private async readMedications<T>(
    work: (repo: Repository<PatientMedication>) => Promise<T>,
  ): Promise<T> {
    if (!this.rls) return work(this.patientMedications);
    return this.rls.withService('support-customer', (manager) =>
      work(manager.getRepository(PatientMedication)),
    );
  }

  async getCustomerContext(
    actor: AuthenticatedUser,
    ticketId: string,
    accessReason: string,
  ): Promise<{
    ticket_id: string;
    access_reason: 'ticket_id';
    levels: string[];
    account: Record<string, unknown>;
    product_state: Record<string, unknown>;
    care_summary?: Record<string, unknown>;
  }> {
    // access_reason is a REQUIRED, EXACT contract value — free-form reasons
    // are not authorization and are rejected before any data access.
    if (accessReason !== 'ticket_id') {
      throw new ForbiddenException({
        error_code: 'SUPPORT_CONTEXT_REASON_INVALID',
        message: 'access_reason must be exactly "ticket_id"',
      });
    }

    // The ONE gate: relationship (same-org staff of THIS ticket) + the
    // basic context permission, deny-audited. Route-level gate is
    // support.context.read_basic; the policy re-verifies fail-closed.
    const { ticket } = await this.supportTickets.authorizeTicket(
      actor,
      ticketId,
      'context.account',
    );

    // Closed tickets expose no context — the supervised reopen is the path
    // back (locked roadmap decision).
    if (ticket.status === 'CLOSED') {
      throw new ForbiddenException({
        error_code: 'SUPPORT_TICKET_CLOSED',
        message: 'Context access is not available for a closed ticket',
      });
    }

    const careAllowed = (
      await this.policy.decide(actor, ticket, 'context.care_summary')
    ).allowed;

    // user → patient mapping (user_id ≠ patient_id; the profile may not
    // exist — a truthful empty context, never fabrication).
    const patient = ticket.opened_by
      ? await this.patients.findOne({
          where: { user_id: ticket.opened_by },
          select: ['patient_id', 'user_id', 'created_at'],
        })
      : null;

    const account: Record<string, unknown> = {
      masked_email: null,
      role: null,
      account_status: null,
      member_since: null,
      has_patient_profile: Boolean(patient),
    };
    if (ticket.opened_by) {
      const accountRow = await this.users.findOne({
        where: { user_id: ticket.opened_by },
        select: ['user_id', 'email', 'role', 'status', 'created_at'],
      });
      if (accountRow) {
        account.masked_email = maskEmail(accountRow.email);
        account.role = accountRow.role;
        account.account_status = accountRow.status;
        account.member_since = accountRow.created_at;
      }
    }

    // ---- product_state + care data sources (bounded aggregate queries)
    let activeMedicationCount = 0;
    let activeMedicationNames: string[] = [];
    let activePlanFlag = false;
    let adherenceBand: string | null = null;
    let recentTechnicalEvents: Array<Record<string, unknown>> = [];

    if (patient) {
      const activeMeds = await this.readMedications((repo) =>
        repo.find({
          where: { patient_id: patient.patient_id, is_active: true },
          select: ['patient_medication_id', 'custom_name', 'medication_id'],
          take: 100,
        }),
      );
      activeMedicationCount = activeMeds.length;
      const medIds = activeMeds
        .map((m) => m.patient_medication_id)
        .slice(0, MEDICATION_NAMES_LIMIT * 2);

      if (medIds.length > 0) {
        // Active plan flag: any plan without end (or ending in the future)
        // on the patient's active medications.
        const plans = await this.medicationPlans.find({
          where: [{ patient_medication_id: In(medIds), end_date: IsNull() }],
          select: ['plan_id', 'patient_medication_id'],
          take: 1,
        });
        activePlanFlag = plans.length > 0;
      }

      // Care summary extras — ONLY with support.context.read_care.
      if (careAllowed) {
        const nameById = new Map<string, string>();
        for (const m of activeMeds) {
          nameById.set(
            m.patient_medication_id,
            m.custom_name ??
              (m.medication_id
                ? renderMessage(
                    null,
                    'notification.medication.redacted_with_id',
                    {
                      id: m.medication_id.slice(0, 8),
                    },
                  )
                : renderMessage(null, 'notification.medication.redacted')),
          );
        }
        activeMedicationNames = activeMeds
          .slice(0, MEDICATION_NAMES_LIMIT)
          .map(
            (m) =>
              nameById.get(m.patient_medication_id) ??
              renderMessage(null, 'notification.medication.redacted'),
          );

        // Adherence BAND from the canonical adherence projection (aggregates,
        // NEVER raw occurrence logs): completed occurrences in the window.
        const since = new Date(Date.now() - ADHERENCE_WINDOW_DAYS * 86_400_000);
        // FIX: guard the empty id list. TypeORM expands `IN (:...ids)` from an
        // empty array to a literal `IN ()`, which PostgreSQL rejects with
        // "syntax error at or near ")"" — every customer-context request for a
        // customer without active medications failed with HTTP 500. No active
        // medications means no occurrences in the window, so the band stays the
        // honest unknown (null) that the `completed === 0` branch below already
        // produces; behaviour for non-empty lists is unchanged.
        const bands =
          medIds.length > 0
            ? await this.adherence
                .createQueryBuilder('a')
                .select('a.status', 'status')
                .addSelect('count(*)', 'n')
                .where('a.patient_medication_id IN (:...ids)', { ids: medIds })
                .andWhere('a.expected_at >= :since', { since })
                .andWhere("a.status::text <> 'pending'")
                .groupBy('a.status')
                .getRawMany<{ status: string; n: string }>()
            : [];
        let completed = 0;
        let positive = 0;
        for (const row of bands) {
          const n = Number(row.n);
          completed += n;
          if (row.status === 'taken' || row.status === 'late') positive += n;
        }
        adherenceBand =
          completed === 0
            ? null // no completed occurrences in the window — honest unknown
            : positive / completed >= ADHERENCE_GOOD
              ? 'good'
              : positive / completed >= ADHERENCE_MEDIUM
                ? 'medium'
                : 'low';

        // Recent TECHNICAL events: the customer's support domain history in
        // THIS organization only (their tickets elsewhere must not leak
        // across org boundaries) — action + timestamp + ticket, no content.
        const sameOrgRows = await this.tickets
          .createQueryBuilder('t')
          .select('t.conversation_id', 'id')
          .where(
            't.opened_by = :customer AND t.organization_id = :org AND t.deleted_at IS NULL',
            { customer: ticket.opened_by, org: ticket.organization_id },
          )
          .orderBy('t.updated_at', 'DESC')
          .limit(50)
          .getRawMany<{ id: string }>();
        const customerTickets = sameOrgRows.map((r) => r.id);
        if (customerTickets.length > 0) {
          const events = await this.ticketEvents.find({
            where: { ticket_id: In(customerTickets) },
            select: ['ticket_id', 'action', 'created_at'],
            order: { created_at: 'DESC' },
            take: TECHNICAL_EVENTS_LIMIT,
          });
          recentTechnicalEvents = events.map((e) => ({
            ticket_id: e.ticket_id,
            action: e.action,
            created_at: e.created_at,
          }));
        }
      }
    }

    const productState: Record<string, unknown> = {
      active_medication_count: activeMedicationCount,
      active_plan_flag: activePlanFlag,
    };

    const result: {
      ticket_id: string;
      access_reason: 'ticket_id';
      levels: string[];
      account: Record<string, unknown>;
      product_state: Record<string, unknown>;
      care_summary?: Record<string, unknown>;
    } = {
      ticket_id: ticket.conversation_id,
      access_reason: 'ticket_id',
      levels: ['account', 'product_state'],
      account,
      product_state: productState,
    };

    if (careAllowed) {
      result.levels.push('care_summary');
      result.care_summary = {
        active_medication_names: activeMedicationNames,
        active_plan_flag: activePlanFlag,
        adherence_band: adherenceBand,
        recent_technical_events: recentTechnicalEvents,
      };
    }

    // Canonical audit — metadata: ticket, customer, level, fields, reason.
    // NEVER the medication data itself.
    await this.audit.log({
      entityType: 'support.ticket',
      entityId: ticket.conversation_id,
      action: 'support.context.view',
      userId: actor.user_id,
      result: 'allowed',
      organizationId: ticket.organization_id ?? undefined,
      payload: {
        access_reason: 'ticket_id',
        levels: result.levels,
        fields: {
          account: Object.keys(account),
          product_state: Object.keys(productState),
          ...(result.care_summary
            ? { care_summary: Object.keys(result.care_summary) }
            : {}),
        },
        customer_id: ticket.opened_by ?? null,
      },
    });

    return result;
  }
}
import { renderMessage } from 'src/common/i18n/message-catalog';
