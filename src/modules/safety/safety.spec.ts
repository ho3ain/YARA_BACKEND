import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';

import { ClinicalRuleEngineService } from '../intake/services/clinical-rule-engine.service';
import { SAFETY_AI_EXECUTION_MODE } from './safety.constants';
import {
  SafetyAssessment,
  SafetyEscalation,
  SafetyGovernanceEvent,
  SafetyLayerResult,
  SafetyPolicy,
  SafetyProtocol,
  SafetyRule,
} from './entities/safety.entities';
import { SafetyEvaluatorService } from './services/safety-evaluator.service';
import { SafetyGovernanceService } from './services/safety-governance.service';
import { DataSharingGrant } from '../data-sharing/entities/data-sharing.entities';
import { SupportedCountry } from '../intake/entities/intake.entities';

const makeActor = (user_id: string, role = 'patient') =>
  ({ user_id, role }) as never;

describe('SafetyModule Unit & Policy Tests (Phase 3)', () => {
  const ruleEngine = new ClinicalRuleEngineService();
  const auditMock = { log: jest.fn().mockResolvedValue(undefined) };
  const encryptionMock = {
    decrypt: jest.fn((v: string) => v),
    encrypt: jest.fn((v: string) => v),
  };

  function makeRepo(seed: Record<string, unknown[]> = {}) {
    return (entity: { name: string }) => {
      const store = (seed[entity.name] ??= []);
      return {
        findOne: jest.fn(({ where }: { where?: Record<string, unknown> }) =>
          Promise.resolve(
            store.find((item) => {
              if (!where) return true;
              return Object.entries(where).every(
                ([k, v]) => (item as Record<string, unknown>)[k] === v,
              );
            }) ?? null,
          ),
        ),
        find: jest.fn(({ where }: { where?: Record<string, unknown> } = {}) =>
          Promise.resolve(
            !where
              ? [...store]
              : store.filter((item) =>
                  Object.entries(where).every(
                    ([k, v]) => (item as Record<string, unknown>)[k] === v,
                  ),
                ),
          ),
        ),
        update: jest.fn().mockResolvedValue({}),
        create: jest.fn((x: unknown) => ({ ...(x as object) })),
        save: jest.fn((x: unknown) => {
          const rec = x as Record<string, unknown>;
          if (!rec.assessment_id && entity === SafetyAssessment)
            rec.assessment_id = 'assess-1';
          if (!rec.protocol_id && entity === SafetyProtocol)
            rec.protocol_id = 'proto-1';
          if (!rec.rule_id && entity === SafetyRule) rec.rule_id = 'rule-1';
          if (!rec.policy_id && entity === SafetyPolicy)
            rec.policy_id = 'pol-1';
          if (!rec.escalation_id && entity === SafetyEscalation)
            rec.escalation_id = 'esc-1';
          store.push(rec);
          return Promise.resolve(rec);
        }),
      };
    };
  }

  function makeManager(seed: Record<string, unknown[]> = {}) {
    const repoFactory = makeRepo(seed);
    return {
      getRepository: jest.fn((e: { name: string }) => repoFactory(e)),
      query: jest.fn().mockResolvedValue([]),
    };
  }

  it('rejects attempts to enable external AI in safety policy and preserves DISABLED_DETERMINISTIC_ONLY', async () => {
    const seed = {
      [SafetyPolicy.name]: [
        {
          policy_id: 'p1',
          policy_key: 'global_safety_policy',
          version: 1,
          active: true,
          config: { active_country_codes: ['IR'] },
        },
      ],
      [SafetyGovernanceEvent.name]: [],
    };
    const manager = makeManager(seed);
    const rlsMock = {
      withActor: jest.fn((fn: (m: unknown) => unknown) => fn(manager)),
    };
    const gov = new SafetyGovernanceService(
      rlsMock as never,
      ruleEngine,
      auditMock as never,
    );

    const saved = await gov.updateSafetyPolicy(makeActor('admin-1', 'admin'), {
      config: {
        ai_execution_mode: 'EXTERNAL_LLM_V1',
        active_country_codes: ['IR'],
      },
    });
    expect(saved.config.ai_execution_mode).toBe(SAFETY_AI_EXECUTION_MODE);
  });

  it('blocks template-only protocol publication and enforces SoD (approver != publisher)', async () => {
    const templateProto = {
      protocol_id: 'proto-tmpl',
      protocol_key: 'tpl_chest',
      version: 1,
      governance_status: 'APPROVED',
      is_template_only: true,
      clinical_reviewed_by: 'doc-1',
    };
    const realProto = {
      protocol_id: 'proto-real',
      protocol_key: 'real_chest',
      version: 1,
      governance_status: 'APPROVED',
      is_template_only: false,
      clinical_reviewed_by: 'doc-1',
    };
    const seed = {
      [SafetyProtocol.name]: [templateProto, realProto],
      [SafetyGovernanceEvent.name]: [],
    };
    const manager = makeManager(seed);
    const rlsMock = {
      withActor: jest.fn((fn: (m: unknown) => unknown) => fn(manager)),
    };
    const gov = new SafetyGovernanceService(
      rlsMock as never,
      ruleEngine,
      auditMock as never,
    );

    await expect(
      gov.publishProtocol(makeActor('admin-2', 'admin'), 'proto-tmpl'),
    ).rejects.toThrow(BadRequestException);

    await expect(
      gov.publishProtocol(makeActor('doc-1', 'super_admin'), 'proto-real'),
    ).rejects.toThrow(ForbiddenException);

    const published = await gov.publishProtocol(
      makeActor('admin-2', 'admin'),
      'proto-real',
    );
    expect(published.governance_status).toBe('PUBLISHED');
  });

  it('prevents clearing an EMERGENCY escalation into matching', async () => {
    const seed = {
      [SafetyEscalation.name]: [
        {
          escalation_id: 'esc-emg',
          escalation_type: 'EMERGENCY_REDIRECT',
          status: 'IN_REVIEW',
          claimed_by: 'doc-1',
        },
      ],
      [SafetyGovernanceEvent.name]: [],
    };
    const manager = makeManager(seed);
    const rlsMock = {
      withActor: jest.fn((fn: (m: unknown) => unknown) => fn(manager)),
    };
    const gov = new SafetyGovernanceService(
      rlsMock as never,
      ruleEngine,
      auditMock as never,
    );

    await expect(
      gov.resolveEscalation(makeActor('doc-1', 'doctor'), 'esc-emg', {
        action: 'CLEARED_FOR_MATCHING',
        notes: 'Attempted unsafe clearance',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('enforces Iran-only jurisdiction, 6 answer states conservatively, and immediate emergency stop', async () => {
    const seed = {
      [SafetyPolicy.name]: [
        {
          policy_id: 'p1',
          policy_key: 'global_safety_policy',
          version: 1,
          active: true,
          config: {
            active_country_codes: ['IR'],
            conservative_unknown_action: 'URGENT_CLINICAL_REVIEW',
          },
        },
      ],
      [SupportedCountry.name]: [
        { country_code: 'IR', active: true, phase3_jurisdiction_active: true },
        { country_code: 'DE', active: true, phase3_jurisdiction_active: false },
      ],
      [SafetyRule.name]: [],
      [SafetyAssessment.name]: [],
      [SafetyLayerResult.name]: [],
      [SafetyEscalation.name]: [],
      [DataSharingGrant.name]: [],
    };
    const manager = makeManager(seed);
    const rlsMock = {
      withActor: jest.fn((fn: (m: unknown) => unknown) => fn(manager)),
    };
    const evaluator = new SafetyEvaluatorService(
      rlsMock as never,
      ruleEngine,
      encryptionMock as never,
      auditMock as never,
    );

    const nonIran = await evaluator.evaluateWithinTransaction(
      manager as never,
      makeActor('pat-1'),
      {
        physical_country_code: 'DE',
        provider_type_target: 'pharmacist',
        service_modality: 'text_consultation',
        urgency_declared: 'routine',
      },
    );
    expect(nonIran.assessment.matching_permitted).toBe(false);
    expect(nonIran.assessment.safety_disposition).toBe('BLOCKED_JURISDICTION');

    const emergency = await evaluator.evaluateWithinTransaction(
      manager as never,
      makeActor('pat-1'),
      {
        physical_country_code: 'IR',
        emergency_red_flags: ['CHEST_PAIN_ACUTE'],
      },
    );
    expect(emergency.assessment.matching_permitted).toBe(false);
    expect(emergency.assessment.routing_path).toBe('EMERGENCY');
    expect(emergency.layers).toHaveLength(7);

    const conservative = await evaluator.evaluateWithinTransaction(
      manager as never,
      makeActor('pat-1'),
      {
        physical_country_code: 'IR',
        answers: [
          {
            question_key: 'pregnancy_status',
            answer_status: 'UNKNOWN',
            safety_critical: true,
          },
          {
            question_key: 'drug_allergies',
            answer_status: 'DECLINED_TO_ANSWER',
          },
          {
            question_key: 'fever_duration',
            answer_status: 'NONE_OF_THE_ABOVE',
          },
        ],
      },
    );
    expect(conservative.assessment.matching_permitted).toBe(false);
    expect(conservative.assessment.routing_path).toBe('URGENT_CLINICAL_REVIEW');
    expect(conservative.escalation).toBeTruthy();

    const clean = await evaluator.evaluateWithinTransaction(
      manager as never,
      makeActor('pat-1'),
      {
        physical_country_code: 'IR',
        answers: [
          {
            question_key: 'primary_concern',
            answer_status: 'ANSWERED',
            value: 'seasonal_allergy',
            required: true,
          },
        ],
      },
    );
    expect(clean.assessment.matching_permitted).toBe(true);
    expect(clean.assessment.routing_path).toBe('ROUTINE');
    expect(clean.assessment.safety_disposition).toBe('CLEARED');
  });

  it('provides pre-intake safety guidance across 7 lifecycle controls and rejects template_only with pending blueprint', async () => {
    const policyMgr = makeManager({
      [SafetyPolicy.name]: [
        {
          policy_key: 'global_safety_policy',
          version: 1,
          active: true,
          ai_execution_mode: SAFETY_AI_EXECUTION_MODE,
          active_jurisdictions: ['IR'],
        },
      ],
    });
    const gov = new SafetyGovernanceService(
      {
        withActor: jest.fn(),
        withService: jest.fn((_ctx: string, fn: (m: unknown) => unknown) =>
          fn(policyMgr),
        ),
      } as never,
      ruleEngine,
      auditMock as never,
    );
    const preIntake = await gov.getPreIntakeGuidance();
    expect(preIntake.active_jurisdiction).toBe('IR');
    expect(preIntake.emergency_hotline_ir).toBe('115');
    expect(preIntake.ai_execution_mode).toBe(SAFETY_AI_EXECUTION_MODE);
    expect(preIntake.lifecycle_controls).toHaveLength(7);

    const pendingProto = {
      protocol_id: 'proto-pending',
      protocol_key: 'tpl_pediatric_high_risk',
      version: 1,
      governance_status: 'DRAFT',
      is_template_only: false,
      governance_blueprint: {
        clinical_authoring_status: 'PENDING_CLINICAL_AUTHORING',
      },
      row_version: 1,
    };
    const manager = makeManager({ [SafetyProtocol.name]: [pendingProto] });
    const gov2 = new SafetyGovernanceService(
      {
        withActor: jest.fn((fn: (m: unknown) => unknown) => fn(manager)),
      } as never,
      ruleEngine,
      auditMock as never,
    );
    await expect(
      gov2.submitProtocolForReview(
        makeActor('admin-1', 'admin'),
        'proto-pending',
      ),
    ).rejects.toThrow(BadRequestException);
  });

  // ── Phase 3 Final Gap Closure: validate / deprecate / archive / overdue ──

  it('validates rule AST dry-run and rejects forbidden operators', () => {
    const gov = new SafetyGovernanceService(
      { withActor: jest.fn(), withService: jest.fn() } as never,
      ruleEngine,
      auditMock as never,
    );
    const ok = gov.validateRuleAst({ field: 'symptom_signal', op: 'EQ', value: true });
    expect(ok.valid).toBe(true);
    expect(ok.max_depth).toBe(8);
    expect(ok.max_nodes).toBe(64);
    expect(() =>
      gov.validateRuleAst({ op: 'eval', value: '1+1' } as never),
    ).toThrow();
  });

  it('validates protocol blueprint 7-part completeness', () => {
    const gov = new SafetyGovernanceService(
      { withActor: jest.fn(), withService: jest.fn() } as never,
      ruleEngine,
      auditMock as never,
    );
    const incomplete = gov.validateProtocolBlueprint('CARDIOPULMONARY_CHEST_PAIN', {
      required_intake_signals: ['chest_pain'],
    });
    expect(incomplete.valid).toBe(false);
    expect(incomplete.missing_parts).toHaveLength(6);
    expect(incomplete.required_parts).toHaveLength(7);
    const complete = gov.validateProtocolBlueprint('CARDIOPULMONARY_CHEST_PAIN', {
      required_intake_signals: [],
      activation_conditions: {},
      patient_guidance: {},
      booking_flow_action: {},
      human_intervention_policy: {},
      allowed_handoff_fields: [],
      incident_and_followup_policy: {},
    });
    expect(complete.valid).toBe(true);
    expect(complete.missing_parts).toHaveLength(0);
  });

  it('requires DEPRECATED before ARCHIVED for protocols', async () => {
    const published = {
      protocol_id: 'proto-pub',
      protocol_key: 'tpl_test',
      version: 1,
      governance_status: 'PUBLISHED',
      is_template_only: false,
      row_version: 1,
    };
    const manager = makeManager({ [SafetyProtocol.name]: [published] });
    const gov = new SafetyGovernanceService(
      {
        withActor: jest.fn((fn: (m: unknown) => unknown) => fn(manager)),
      } as never,
      ruleEngine,
      auditMock as never,
    );
    await expect(
      gov.archiveProtocol(makeActor('admin-1', 'admin'), 'proto-pub', 'archive'),
    ).rejects.toThrow('PROTOCOL_MUST_BE_DEPRECATED_BEFORE_ARCHIVE');
  });
});
