import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  ClinicalAiBoundaryService,
  ClinicalRuleEngineService,
} from './clinical-rule-engine.service';
import { DomainIsolationService } from './domain-isolation.service';
import type { MatchingFeatureProfile } from '../entities/intake.entities';

describe('ClinicalRuleEngineService & DomainIsolationService (Phase 2 Unit)', () => {
  const ruleEngine = new ClinicalRuleEngineService();
  const aiBoundary = new ClinicalAiBoundaryService();
  const domainIsolation = new DomainIsolationService();

  it('keeps Phase 2 AI boundary strictly disabled and deterministic-only', () => {
    expect(aiBoundary.status()).toEqual({
      enabled: false,
      mode: 'DISABLED_DETERMINISTIC_ONLY',
      external_ai_calls_permitted: false,
      reason: 'PHASE_2_DETERMINISTIC_RULE_ENGINE_ONLY',
    });
    expect(() => aiBoundary.assertAiExecutionDisabled()).toThrow(
      ForbiddenException,
    );
  });

  it('rejects non-deterministic, prototype-polluting, or excessively deep AST conditions', () => {
    const parsedProto = JSON.parse(
      '{"op":"EQ","field":"chest_pain","value":true,"__proto__":{"evil":true}}',
    ) as Record<string, unknown>;
    expect(() => ruleEngine.validateAst(parsedProto)).toThrow(
      BadRequestException,
    );

    const parsedEval = JSON.parse(
      '{"op":"EQ","field":"x","$eval":"process.exit(1)"}',
    ) as Record<string, unknown>;
    expect(() => ruleEngine.validateAst(parsedEval)).toThrow(
      BadRequestException,
    );

    expect(() =>
      ruleEngine.validateAst({ op: 'JS_EXEC', field: 'x', value: 'alert(1)' }),
    ).toThrow(BadRequestException);

    // Depth > 8 rejected
    let deep: Record<string, unknown> = { op: 'EQ', field: 'q1', value: 'yes' };
    for (let i = 0; i < 9; i++) {
      deep = { op: 'NOT', condition: deep };
    }
    expect(() => ruleEngine.validateAst(deep)).toThrow(BadRequestException);
  });

  it('distinguishes NONE_OF_THE_ABOVE, UNKNOWN, NOT_ANSWERED, DECLINED, and ANSWERED deterministically', () => {
    const answersByKey = new Map([
      [
        'symptoms',
        { answer_status: 'NONE_OF_THE_ABOVE' as const, value: null },
      ],
      ['allergies', { answer_status: 'UNKNOWN' as const, value: null }],
      ['pregnancy', { answer_status: 'DECLINED' as const, value: null }],
      ['severity', { answer_status: 'ANSWERED' as const, value: 8 }],
    ]);

    const res = ruleEngine.evaluateSessionRules({
      items: [
        { question_id: 'q1', question_key: 'symptoms', required: true },
        { question_id: 'q2', question_key: 'allergies', required: true },
        {
          question_id: 'q3',
          question_key: 'allergy_hint',
          required: false,
          visibility_rule: {
            op: 'IS_STATUS',
            field: 'allergies',
            value: 'UNKNOWN',
          },
        },
        {
          question_id: 'q4',
          question_key: 'should_not_show',
          required: false,
          visibility_rule: { op: 'IS_ANSWERED', field: 'symptoms' },
        },
      ],
      rules: [
        {
          rule_id: 'r1',
          rule_key: 'require_hint_when_unknown',
          rule_type: 'REQUIRED_OVERRIDE',
          priority: 1,
          condition_ast: {
            op: 'IS_STATUS',
            field: 'allergies',
            value: 'UNKNOWN',
          },
          effect_payload: { target_question_id: 'q3', required: true },
        },
        {
          rule_id: 'r2',
          rule_key: 'high_severity_emergency',
          rule_type: 'EMERGENCY_REDIRECT',
          priority: 2,
          condition_ast: {
            op: 'AND',
            conditions: [
              { op: 'GTE', field: 'severity', value: 8 },
              {
                op: 'NOT',
                condition: {
                  op: 'IS_STATUS',
                  field: 'pregnancy',
                  value: 'UNKNOWN',
                },
              },
            ],
          },
          effect_payload: {
            notice_fa: 'فوراً با اورژانس تماس بگیرید',
            notice_en: 'Seek emergency care immediately',
          },
        },
      ],
      answersByKey,
      context: { physical_country_code: 'DE' },
    });

    expect(res.visible_question_ids.has('q3')).toBe(true);
    expect(res.visible_question_ids.has('q4')).toBe(false);
    expect(res.hidden_question_ids.has('q4')).toBe(true);
    expect(res.required_overrides.get('q3')).toBe(true);
    expect(res.emergency_redirect.triggered).toBe(true);
    expect(res.emergency_redirect.rule_key).toBe('high_severity_emergency');
  });

  it('produces pseudonymized BlindMatchingFeatures and blocks direct PII leakage', () => {
    const pseudo = domainIsolation.derivePseudonym(
      '11111111-1111-4111-8111-111111111111',
      'salt-1',
    );
    const ageBand = domainIsolation.deriveAgeBand('1992-05-10');
    expect(pseudo).toMatch(/^[a-f0-9]{64}$/);
    expect(ageBand).toBe('adult_18_39');

    const features = domainIsolation.toBlindMatchingFeatures({
      profile_id: '33333333-3333-4333-8333-333333333333',
      owner_user_id: '11111111-1111-4111-8111-111111111111',
      actual_patient_id: '22222222-2222-4222-8222-222222222222',
      representative_relationship_id: '44444444-4444-4444-8444-444444444444',
      requester_type: 'representative',
      pseudonym_id: pseudo,
      age_band: ageBand,
      biological_sex_category: 'female',
      physical_country_code: 'DE',
      preferred_language: 'fa',
      service_modality: 'text_consultation',
      urgency_level: 'urgent',
      safety_screen_result: 'clear',
      topic_id: '55555555-5555-4555-8555-555555555555',
      topic_unsure: false,
      target_provider_user_id: null,
      service_case_id: null,
      provenance_summary: { requester_type: 'representative' },
      compatibility_result: { compatible: true },
      created_at: new Date(),
      updated_at: new Date(),
    } as unknown as MatchingFeatureProfile);

    expect(features.pseudonym_id).toBe(pseudo);
    expect(features.physical_country_code).toBe('DE');
    expect(() =>
      domainIsolation.assertNoDirectPii({
        pseudonym_id: pseudo,
        first_name: 'Ali',
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      domainIsolation.assertNoDirectPii({
        pseudonym_id: pseudo,
        phone_number: '+989121112233',
      }),
    ).toThrow(BadRequestException);
  });

  it('rejects circular visibility dependencies and extracts non-context referenced fields', () => {
    const refs = ruleEngine.extractReferencedFields({
      op: 'AND',
      conditions: [
        { op: 'EQ', field: 'q_a', value: 'yes' },
        { op: 'EQ', field: 'context.physical_country_code', value: 'DE' },
      ],
    });
    expect([...refs]).toEqual(['q_a']);

    expect(() =>
      ruleEngine.validateVisibilityGraph([
        {
          question_key: 'q_a',
          visibility_rule: { op: 'EQ', field: 'q_b', value: true },
        },
        {
          question_key: 'q_b',
          visibility_rule: { op: 'EQ', field: 'q_a', value: true },
        },
      ]),
    ).toThrow(BadRequestException);

    expect(() =>
      ruleEngine.validateVisibilityGraph([
        {
          question_key: 'q_1',
          visibility_rule: { op: 'IS_ANSWERED', field: 'q_root' },
        },
        {
          question_key: 'q_root',
          visibility_rule: null,
        },
      ]),
    ).not.toThrow();
  });

  it('detects rule-level circular dependencies and contradicting rules via analyzeRuleGraph', () => {
    const questions = [
      { question_id: 'id-a', question_key: 'q_a' },
      { question_id: 'id-b', question_key: 'q_b' },
    ];
    const existingRules = [
      {
        rule_id: 'r-1',
        rule_key: 'a_shows_b',
        rule_type: 'VISIBILITY',
        governance_status: 'PUBLISHED',
        condition_ast: { op: 'IS_ANSWERED', field: 'q_a' },
        effect_payload: { target_question_id: 'id-b', visible: true },
      },
    ];

    const cyclic = ruleEngine.analyzeRuleGraph({
      candidateRule: {
        rule_key: 'b_shows_a',
        rule_type: 'VISIBILITY',
        condition_ast: { op: 'IS_ANSWERED', field: 'q_b' },
        effect_payload: { target_question_id: 'id-a', visible: true },
      },
      existingRules,
      questions,
    });
    expect(cyclic.circular_dependencies.length).toBeGreaterThan(0);

    const contradicting = ruleEngine.analyzeRuleGraph({
      candidateRule: {
        rule_key: 'a_hides_b',
        rule_type: 'VISIBILITY',
        condition_ast: { op: 'IS_ANSWERED', field: 'q_a' },
        effect_payload: { target_question_id: 'id-b', visible: false },
      },
      existingRules,
      questions,
    });
    expect(contradicting.conflicts).toContain('a_shows_b');
  });
});
