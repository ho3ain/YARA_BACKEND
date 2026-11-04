import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, MoreThanOrEqual, Repository } from 'typeorm';

import { User } from '../../../entities/auth/user.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { Connection } from '../../connection/entities/connection.entity';
import { CURRENT_POLICY_VERSION } from '../../consents/consent.policy';
import { activeCaregiverConnectionsSql } from '../rules/active-caregiver-connections.sql';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { MedicationPlan } from '../../../entities/medication/medication-plan.entity';
import { MedicationAdherence } from '../../../entities/medication/medication-adherence.entity';
import { AdherenceStatus } from '../../medication-adherence/enums/adherence-status.enum';
import { SymptomLog } from '../../../entities/symptom/symptomLog.entity';
import { SymptomLogItem } from '../../../entities/symptom/symptomLogItem.entity';
import { RefillRequest } from '../../../entities/medication/refill-request.entity';
import { ContentUserPreference } from '../entities/content-preference.entity';
import { ContentInteraction } from '../entities/content-interaction.entity';
import { ContentJourneyEnrollment } from '../entities/content-journey.entity';
import { ContentArticleTopic } from '../entities/content-article-link.entity';
import { RlsContextService } from '../../security/services/rls-context.service';
import { ProfileCompletionService } from '../../userProfile/services/profileCompletion.service';
import type { AudienceSubject } from '../rules/audience-rule.types';
import { deriveTreatmentStage as deriveStage } from '../rules/rule-evaluator';

/**
 * Builds the one thing the rule engine needs: a reader's facts, read from the
 * tables that already own them.
 *
 * Two rules shaped this file. First, nothing is stored or copied here — the
 * subject is assembled per request and thrown away, so clinical data stays in
 * the clinical tables and cannot drift out of date. Second, when a reader has no
 * patient profile (a pharmacist, an admin, a caregiver who has not linked one),
 * the health-shaped facts come back empty rather than invented, and the rules
 * that need them simply do not match.
 *
 * `window_days` bounds the adherence and symptom lookups instead of scanning a
 * reader's whole history: the numbers are meant to describe the recent state of
 * care, and an unbounded aggregate is also how a content feature ends up as a
 * slow query on the clinical tables.
 */
const DEFAULT_ADHERENCE_WINDOW_DAYS = 28;
const DEFAULT_SYMPTOM_WINDOW_DAYS = 90;
const DEFAULT_REFILL_WINDOW_DAYS = 60;

@Injectable()
export class ContentAudienceSubjectService {
  private readonly logger = new Logger(ContentAudienceSubjectService.name);

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Patient) private readonly patients: Repository<Patient>,
    @InjectRepository(PatientMedication)
    private readonly patientMedications: Repository<PatientMedication>,
    @InjectRepository(MedicationPlan)
    private readonly plans: Repository<MedicationPlan>,
    @InjectRepository(MedicationAdherence)
    private readonly adherence: Repository<MedicationAdherence>,
    @InjectRepository(SymptomLog)
    private readonly symptomLogs: Repository<SymptomLog>,
    @InjectRepository(SymptomLogItem)
    private readonly symptomLogItems: Repository<SymptomLogItem>,
    @InjectRepository(Connection)
    private readonly connections: Repository<Connection>,
    @InjectRepository(RefillRequest)
    private readonly refills: Repository<RefillRequest>,
    @InjectRepository(ContentUserPreference)
    private readonly preferences: Repository<ContentUserPreference>,
    @InjectRepository(ContentInteraction)
    private readonly interactions: Repository<ContentInteraction>,
    @InjectRepository(ContentJourneyEnrollment)
    private readonly enrollments: Repository<ContentJourneyEnrollment>,
    @InjectRepository(ContentArticleTopic)
    private readonly articleTopics: Repository<ContentArticleTopic>,
    private readonly profileCompletion: ProfileCompletionService,
    /**
     * Content targeting is a BACKGROUND reader (RLS-BG-01): it evaluates every
     * active account to decide who a published article reaches, and it has no
     * authenticated actor. It therefore runs in the named `content-targeting`
     * system context, which the medication/measurement policies accept for
     * SELECT only.
     */
    @Optional()
    private readonly rls?: RlsContextService,
  ) {}

  /**
   * Reads the RLS-protected medication record inside the `content-targeting`
   * system context. Without the context (non-RLS deployments and unit tests that
   * construct this class directly) the injected repository is used unchanged —
   * the fallback is the pre-RLS behaviour, never a widened permission.
   */
  private async readMedications<T>(
    work: (repo: Repository<PatientMedication>) => Promise<T>,
  ): Promise<T> {
    if (!this.rls) return work(this.patientMedications);
    return this.rls.withService('content-targeting', (manager) =>
      work(manager.getRepository(PatientMedication)),
    );
  }

  async build(
    userId: string,
    options: { adherence_window_days?: number; now?: Date } = {},
  ): Promise<AudienceSubject> {
    const now = options.now ?? new Date();
    const windowDays =
      options.adherence_window_days ?? DEFAULT_ADHERENCE_WINDOW_DAYS;

    const user = await this.users.findOne({ where: { user_id: userId } });
    if (!user) {
      throw new Error('AUTHENTICATED_USER_NOT_FOUND');
    }

    const patient = await this.patients.findOne({ where: { user_id: userId } });
    const subject: AudienceSubject = {
      user: {
        id: user.user_id,
        role: user.role,
        status: user.status,
        last_login: user.last_login ?? null,
        preferred_language: user.preferred_language ?? null,
      },
      patient: patient
        ? {
            id: patient.patient_id,
            date_of_birth: patient.date_of_birth ?? null,
            gender: patient.gender ?? null,
            completion_percentage:
              this.profileCompletion.calculate(patient).percentage,
          }
        : null,
      medications: { active_ids: [], condition_ids: [], has_any_active: false },
      symptoms: { recent_ids: [] },
      adherence: { window_days: windowDays, taken: 0, total: 0, rate: null },
      treatment: {
        has_active_plan: false,
        started_days_ago: null,
        ending_in_days: null,
        derived_stage: 'NONE',
      },
      caregiver: { active_count: 0 },
      refill: { recent_count: 0 },
      content: {
        saved_topic_ids: [],
        less_like_article_ids: [],
        less_like_topic_ids: [],
        engaged_kinds: [],
        enrolled_journey_ids: [],
        article_id: null,
      },
    };

    if (!patient) {
      await this.attachContentFacts(subject, userId, now);
      return subject;
    }

    await Promise.all([
      this.attachMedications(subject, patient.patient_id),
      this.attachSymptoms(subject, patient.patient_id, now),
      this.attachAdherence(subject, patient.patient_id, windowDays, now),
      this.attachCaregiver(subject, patient.patient_id, now),
      this.attachRefills(subject, patient.patient_id, now),
      this.attachContentFacts(subject, userId, now),
    ]);

    return subject;
  }

  private async attachMedications(
    subject: AudienceSubject,
    patientId: string,
  ): Promise<void> {
    const rows = await this.readMedications((repo) =>
      repo.find({
        where: { patient_id: patientId, is_active: true },
        select: [
          'patient_medication_id',
          'medication_id',
          'condition_id',
          'created_at',
        ],
      }),
    );

    subject.medications.has_any_active = rows.length > 0;
    subject.medications.active_ids = [
      ...new Set(
        rows
          .map((row) => row.medication_id)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    subject.medications.condition_ids = [
      ...new Set(
        rows
          .map((row) => row.condition_id)
          .filter((id): id is string => Boolean(id)),
      ),
    ];

    const planRows = rows.length
      ? await this.plans.find({
          where: {
            patient_medication_id: In(
              rows.map((row) => row.patient_medication_id),
            ),
          },
        })
      : [];

    const today = new Date();
    const activePlans = planRows.filter((plan) => {
      const started = plan.start_date ? new Date(plan.start_date) : null;
      const ends = plan.end_date ? new Date(plan.end_date) : null;
      if (!started || started.getTime() > today.getTime()) return false;
      if (ends && ends.getTime() < today.getTime()) return false;
      return true;
    });

    const derived = deriveStage(
      activePlans.map((plan) => ({
        start_date: plan.start_date ? new Date(plan.start_date) : null,
        end_date: plan.end_date ? new Date(plan.end_date) : null,
        is_active: true,
      })),
      today,
    );

    subject.treatment.has_active_plan = activePlans.length > 0;
    subject.treatment.derived_stage = derived.stage;
    subject.treatment.started_days_ago = derived.started_days_ago;
    subject.treatment.ending_in_days = derived.ending_in_days;
  }

  private async attachSymptoms(
    subject: AudienceSubject,
    patientId: string,
    now: Date,
  ): Promise<void> {
    const since = new Date(
      now.getTime() - DEFAULT_SYMPTOM_WINDOW_DAYS * 86_400_000,
    );
    const logs = await this.symptomLogs.find({
      where: { patient_id: patientId, logged_at: MoreThanOrEqual(since) },
      select: ['log_id'],
    });
    if (!logs.length) return;

    const items = await this.symptomLogItems.find({
      where: { log_id: In(logs.map((log) => log.log_id)) },
      select: ['symptom_id'],
    });
    subject.symptoms.recent_ids = [
      ...new Set(items.map((item) => item.symptom_id)),
    ];
  }

  private async attachAdherence(
    subject: AudienceSubject,
    patientId: string,
    windowDays: number,
    now: Date,
  ): Promise<void> {
    const rows = await this.readMedications((repo) =>
      repo.find({
        where: { patient_id: patientId },
        select: ['patient_medication_id'],
      }),
    );
    if (!rows.length) return;

    const since = new Date(now.getTime() - windowDays * 86_400_000);
    const records = await this.adherence.find({
      where: {
        patient_medication_id: In(rows.map((row) => row.patient_medication_id)),
        expected_at: MoreThanOrEqual(since),
      },
      select: ['status'],
    });

    const counted = records.filter(
      (record) => record.status !== AdherenceStatus.PENDING,
    );
    const taken = records.filter(
      (record) => record.status === AdherenceStatus.TAKEN,
    ).length;

    subject.adherence.total = counted.length;
    subject.adherence.taken = taken;
    // Null, not 1, when there is nothing to measure: "perfect adherence" for a
    // brand-new account would push encouragement content to people who need it
    // least, and would be a made-up number.
    subject.adherence.rate = counted.length ? taken / counted.length : null;
  }

  private async attachCaregiver(
    subject: AudienceSubject,
    patientId: string,
    now: Date,
  ): Promise<void> {
    const predicate = activeCaregiverConnectionsSql('$1', '$2', '$3');
    const rows: Array<{ count: number }> = await this.connections.query(
      `SELECT COUNT(DISTINCT active.acceptor_account_id)::int AS count FROM (${predicate}) active`,
      [patientId, now, CURRENT_POLICY_VERSION],
    );
    subject.caregiver.active_count = rows[0]?.count ?? 0;
  }

  private async attachRefills(
    subject: AudienceSubject,
    patientId: string,
    now: Date,
  ): Promise<void> {
    const since = new Date(
      now.getTime() - DEFAULT_REFILL_WINDOW_DAYS * 86_400_000,
    );
    subject.refill.recent_count = await this.refills.count({
      where: { patient_id: patientId, created_at: MoreThanOrEqual(since) },
    });
  }

  private async attachContentFacts(
    subject: AudienceSubject,
    userId: string,
    now: Date,
  ): Promise<void> {
    const preferences = await this.preferences.find({
      where: { user_id: userId },
      select: ['kind', 'target_type', 'target_id', 'expires_at'],
    });

    const savedArticleIds: string[] = [];
    for (const preference of preferences) {
      if (preference.expires_at && new Date(preference.expires_at) < now)
        continue;
      if (preference.kind === 'SAVED' && preference.target_type === 'ARTICLE') {
        savedArticleIds.push(preference.target_id);
      }
      if (preference.kind === 'LESS_LIKE') {
        if (preference.target_type === 'TOPIC') {
          subject.content.less_like_topic_ids.push(preference.target_id);
        }
        if (preference.target_type === 'ARTICLE') {
          subject.content.less_like_article_ids.push(preference.target_id);
        }
      }
    }

    // "Interested in this topic" is derived from what the reader actually saved,
    // through the article's own topics — the client does not get to declare it,
    // and it needs no second table to keep in sync.
    if (savedArticleIds.length) {
      const links = await this.articleTopics.find({
        where: { article_id: In(savedArticleIds) },
        select: ['topic_id'],
      });
      subject.content.saved_topic_ids = [
        ...new Set(links.map((link) => link.topic_id)),
      ];
    }

    const since = new Date(now.getTime() - 30 * 86_400_000);
    const interactions = await this.interactions.find({
      where: { user_id: userId, occurred_at: MoreThanOrEqual(since) },
      select: ['kind'],
    });
    subject.content.engaged_kinds = [
      ...new Set(interactions.map((row) => String(row.kind))),
    ];

    const enrollments = await this.enrollments.find({
      where: { user_id: userId, status: 'ACTIVE' },
      select: ['journey_id'],
    });
    subject.content.enrolled_journey_ids = [
      ...new Set(enrollments.map((row) => row.journey_id)),
    ];
  }
}
