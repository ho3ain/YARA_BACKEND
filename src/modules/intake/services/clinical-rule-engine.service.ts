import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

import {
  AST_OPERATORS,
  type AnswerStatus,
  type AstOperator,
} from '../intake.constants';

export interface AnswerSnapshotValue {
  answer_status: AnswerStatus;
  value?: unknown;
}

export interface EvaluatedRuleEffect {
  rule_id: string;
  rule_key: string;
  rule_type: string;
  priority: number;
  matched: boolean;
  effect_payload: Record<string, unknown>;
}

export interface ClinicalEvaluationResult {
  visible_question_ids: Set<string>;
  hidden_question_ids: Set<string>;
  required_overrides: Map<string, boolean>;
  safety_flags: Array<{
    rule_key: string;
    severity: string;
    message_fa: string;
    message_en: string;
  }>;
  emergency_redirect: {
    triggered: boolean;
    rule_key?: string;
    notice_fa?: string;
    notice_en?: string;
  };
  document_requirements: Array<{
    document_type: string;
    required: boolean;
    rule_key: string;
  }>;
  matched_rules: EvaluatedRuleEffect[];
}

const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  '$where',
  '$eval',
  'eval',
  'Function',
  'script',
]);

/**
 * Deterministic, side-effect-free rule AST validator & evaluator.
 * Strictly forbids arbitrary scripts/eval; fails closed on malformed nodes.
 */
@Injectable()
export class ClinicalRuleEngineService {
  validateAst(node: unknown, depth = 0, nodeCounter = { count: 0 }): void {
    if (depth > 8) {
      throw new BadRequestException('RULE_AST_MAX_DEPTH_EXCEEDED');
    }
    nodeCounter.count += 1;
    if (nodeCounter.count > 64) {
      throw new BadRequestException('RULE_AST_MAX_NODES_EXCEEDED');
    }
    if (typeof node !== 'object' || node === null || Array.isArray(node)) {
      throw new BadRequestException('RULE_AST_NODE_MUST_BE_OBJECT');
    }
    const rec = node as Record<string, unknown>;
    for (const key of Object.keys(rec)) {
      if (FORBIDDEN_KEYS.has(key)) {
        throw new BadRequestException(`RULE_AST_FORBIDDEN_KEY:${key}`);
      }
    }
    const op = rec.op;
    if (typeof op !== 'string' || !AST_OPERATORS.includes(op as AstOperator)) {
      throw new BadRequestException(`RULE_AST_INVALID_OPERATOR:${String(op)}`);
    }

    if (op === 'AND' || op === 'OR') {
      if (!Array.isArray(rec.conditions) || rec.conditions.length === 0) {
        throw new BadRequestException('RULE_AST_GROUP_REQUIRES_CONDITIONS');
      }
      for (const child of rec.conditions) {
        this.validateAst(child, depth + 1, nodeCounter);
      }
      return;
    }

    if (op === 'NOT') {
      if (!rec.condition) {
        throw new BadRequestException('RULE_AST_NOT_REQUIRES_CONDITION');
      }
      this.validateAst(rec.condition, depth + 1, nodeCounter);
      return;
    }

    if (typeof rec.field !== 'string' || !rec.field.trim()) {
      throw new BadRequestException('RULE_AST_LEAF_REQUIRES_FIELD');
    }
    if ((op === 'IN' || op === 'NOT_IN') && !Array.isArray(rec.value)) {
      throw new BadRequestException(`RULE_AST_${op}_REQUIRES_ARRAY_VALUE`);
    }
  }

  extractReferencedFields(
    node: Record<string, unknown> | null | undefined,
    out = new Set<string>(),
  ): Set<string> {
    if (!node || typeof node !== 'object') return out;
    const op = node.op;
    if ((op === 'AND' || op === 'OR') && Array.isArray(node.conditions)) {
      for (const child of node.conditions) {
        if (child && typeof child === 'object' && !Array.isArray(child)) {
          this.extractReferencedFields(child as Record<string, unknown>, out);
        }
      }
      return out;
    }
    if (op === 'NOT' && node.condition && typeof node.condition === 'object') {
      this.extractReferencedFields(
        node.condition as Record<string, unknown>,
        out,
      );
      return out;
    }
    if (typeof node.field === 'string' && node.field.trim()) {
      const f = node.field.trim();
      if (!f.startsWith('context.')) out.add(f);
    }
    return out;
  }

  validateVisibilityGraph(
    items: Array<{
      question_key: string;
      visibility_rule?: Record<string, unknown> | null;
    }>,
  ): void {
    const graph = new Map<string, string[]>();
    for (const item of items) {
      if (
        !item.visibility_rule ||
        Object.keys(item.visibility_rule).length === 0
      ) {
        continue;
      }
      const deps = [...this.extractReferencedFields(item.visibility_rule)];
      graph.set(item.question_key, deps);
    }
    const state = new Map<string, 'visiting' | 'visited'>();
    const stack: string[] = [];
    const dfs = (node: string): void => {
      const cur = state.get(node);
      if (cur === 'visiting') {
        const idx = stack.indexOf(node);
        const cycle = [...stack.slice(Math.max(0, idx)), node];
        throw new BadRequestException(
          `CIRCULAR_RULE_DEPENDENCY_DETECTED:${cycle.join('->')}`,
        );
      }
      if (cur === 'visited') return;
      state.set(node, 'visiting');
      stack.push(node);
      for (const dep of graph.get(node) ?? []) {
        dfs(dep);
      }
      stack.pop();
      state.set(node, 'visited');
    };
    for (const key of graph.keys()) {
      dfs(key);
    }
  }

  private stableJson(val: unknown): string {
    if (val === null || val === undefined || typeof val !== 'object') {
      return JSON.stringify(val);
    }
    if (Array.isArray(val)) {
      return `[${val.map((v) => this.stableJson(v)).join(',')}]`;
    }
    const entries = Object.entries(val as Record<string, unknown>).sort(
      ([a], [b]) => a.localeCompare(b),
    );
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${this.stableJson(v)}`).join(',')}}`;
  }

  extractTargetQuestionIds(
    effectPayload: Record<string, unknown> | null | undefined,
    idByKey: Map<string, string>,
  ): string[] {
    if (!effectPayload || typeof effectPayload !== 'object') return [];
    const targets = new Set<string>();
    const addId = (raw: unknown) => {
      if (typeof raw === 'string' && raw.trim()) targets.add(raw.trim());
    };
    const addKey = (raw: unknown) => {
      if (typeof raw === 'string' && raw.trim()) {
        const mapped = idByKey.get(raw.trim());
        if (mapped) targets.add(mapped);
      }
    };
    addId(effectPayload.target_question_id);
    if (Array.isArray(effectPayload.target_question_ids)) {
      effectPayload.target_question_ids.forEach(addId);
    }
    addKey(effectPayload.target_question_key);
    if (Array.isArray(effectPayload.target_question_keys)) {
      effectPayload.target_question_keys.forEach(addKey);
    }
    return [...targets];
  }

  extractTargetQuestionKeys(
    effectPayload: Record<string, unknown> | null | undefined,
    keyById: Map<string, string>,
  ): string[] {
    if (!effectPayload || typeof effectPayload !== 'object') return [];
    const keys = new Set<string>();
    const addKey = (raw: unknown) => {
      if (typeof raw === 'string' && raw.trim()) keys.add(raw.trim());
    };
    const addById = (raw: unknown) => {
      if (typeof raw === 'string' && raw.trim()) {
        const mapped = keyById.get(raw.trim());
        if (mapped) keys.add(mapped);
      }
    };
    addById(effectPayload.target_question_id);
    if (Array.isArray(effectPayload.target_question_ids)) {
      effectPayload.target_question_ids.forEach(addById);
    }
    addKey(effectPayload.target_question_key);
    if (Array.isArray(effectPayload.target_question_keys)) {
      effectPayload.target_question_keys.forEach(addKey);
    }
    return [...keys];
  }

  analyzeRuleGraph(params: {
    candidateRule?: {
      rule_id?: string | null;
      rule_key?: string;
      rule_type: string;
      condition_ast: Record<string, unknown>;
      effect_payload?: Record<string, unknown>;
    } | null;
    existingRules: Array<{
      rule_id: string;
      rule_key: string;
      rule_type: string;
      governance_status: string;
      condition_ast: Record<string, unknown>;
      effect_payload: Record<string, unknown>;
    }>;
    questions: Array<{ question_id: string; question_key: string }>;
    visibilityItems?: Array<{
      question_key: string;
      visibility_rule?: Record<string, unknown> | null;
    }>;
  }): { circular_dependencies: string[]; conflicts: string[] } {
    const keyById = new Map(
      params.questions.map((q) => [q.question_id, q.question_key]),
    );
    const graph = new Map<string, Set<string>>();
    const addEdge = (targetKey: string, depKey: string) => {
      if (!graph.has(targetKey)) graph.set(targetKey, new Set());
      graph.get(targetKey)!.add(depKey);
    };

    for (const item of params.visibilityItems ?? []) {
      if (
        !item.visibility_rule ||
        Object.keys(item.visibility_rule).length === 0
      ) {
        continue;
      }
      for (const dep of this.extractReferencedFields(item.visibility_rule)) {
        addEdge(item.question_key, dep);
      }
    }

    const activeStatuses = new Set([
      'DRAFT',
      'SUBMITTED_FOR_REVIEW',
      'CLINICAL_REVIEW',
      'CHANGES_REQUESTED',
      'APPROVED',
      'PUBLISHED',
    ]);
    const activeRules = params.existingRules.filter(
      (r) =>
        activeStatuses.has(r.governance_status) &&
        r.rule_id !== params.candidateRule?.rule_id,
    );
    const rulesToAnalyze = [
      ...activeRules,
      ...(params.candidateRule
        ? [
            {
              rule_id: params.candidateRule.rule_id ?? '__candidate__',
              rule_key: params.candidateRule.rule_key ?? '__candidate__',
              rule_type: params.candidateRule.rule_type,
              governance_status: 'DRAFT',
              condition_ast: params.candidateRule.condition_ast,
              effect_payload: params.candidateRule.effect_payload ?? {},
            },
          ]
        : []),
    ];

    for (const rule of rulesToAnalyze) {
      if (
        rule.rule_type !== 'VISIBILITY' &&
        rule.rule_type !== 'REQUIRED_OVERRIDE'
      ) {
        continue;
      }
      const deps = this.extractReferencedFields(rule.condition_ast);
      const targets = this.extractTargetQuestionKeys(
        rule.effect_payload,
        keyById,
      );
      for (const targetKey of targets) {
        for (const dep of deps) {
          addEdge(targetKey, dep);
        }
      }
    }

    const circular_dependencies: string[] = [];
    const seenCycles = new Set<string>();
    const state = new Map<string, 'visiting' | 'visited'>();
    const stack: string[] = [];
    const dfs = (node: string): void => {
      const cur = state.get(node);
      if (cur === 'visiting') {
        const idx = stack.indexOf(node);
        const cycle = [...stack.slice(Math.max(0, idx)), node].join('->');
        if (!seenCycles.has(cycle)) {
          seenCycles.add(cycle);
          circular_dependencies.push(cycle);
        }
        return;
      }
      if (cur === 'visited') return;
      state.set(node, 'visiting');
      stack.push(node);
      for (const dep of graph.get(node) ?? []) {
        dfs(dep);
      }
      stack.pop();
      state.set(node, 'visited');
    };
    for (const node of graph.keys()) {
      dfs(node);
    }

    const conflicts: string[] = [];
    if (params.candidateRule) {
      const candAst = this.stableJson(params.candidateRule.condition_ast);
      const candPayload = params.candidateRule.effect_payload ?? {};
      const candTargets = new Set(
        this.extractTargetQuestionKeys(candPayload, keyById),
      );
      for (const other of activeRules) {
        if (other.rule_type !== params.candidateRule.rule_type) continue;
        if (other.rule_key === params.candidateRule.rule_key) continue;
        if (this.stableJson(other.condition_ast) !== candAst) continue;

        if (other.rule_type === 'VISIBILITY') {
          const otherTargets = this.extractTargetQuestionKeys(
            other.effect_payload,
            keyById,
          );
          const overlap = otherTargets.some((t) => candTargets.has(t));
          const candShow = candPayload.visible !== false;
          const otherShow = other.effect_payload?.visible !== false;
          if (overlap && candShow !== otherShow) {
            conflicts.push(other.rule_key);
          }
        } else if (other.rule_type === 'REQUIRED_OVERRIDE') {
          const otherTargets = this.extractTargetQuestionKeys(
            other.effect_payload,
            keyById,
          );
          const overlap = otherTargets.some((t) => candTargets.has(t));
          const candReq = candPayload.required !== false;
          const otherReq = other.effect_payload?.required !== false;
          if (overlap && candReq !== otherReq) {
            conflicts.push(other.rule_key);
          }
        }
      }
    }

    return { circular_dependencies, conflicts };
  }

  validateRuleGraphIntegrity(params: {
    candidateRule?: {
      rule_id?: string | null;
      rule_key?: string;
      rule_type: string;
      condition_ast: Record<string, unknown>;
      effect_payload?: Record<string, unknown>;
    } | null;
    existingRules: Array<{
      rule_id: string;
      rule_key: string;
      rule_type: string;
      governance_status: string;
      condition_ast: Record<string, unknown>;
      effect_payload: Record<string, unknown>;
    }>;
    questions: Array<{ question_id: string; question_key: string }>;
    visibilityItems?: Array<{
      question_key: string;
      visibility_rule?: Record<string, unknown> | null;
    }>;
  }): void {
    const issues = this.analyzeRuleGraph(params);
    if (issues.circular_dependencies.length > 0) {
      throw new BadRequestException(
        `CIRCULAR_RULE_DEPENDENCY_DETECTED:${issues.circular_dependencies[0]}`,
      );
    }
    if (issues.conflicts.length > 0) {
      throw new BadRequestException(
        `RULE_CONFLICT_DETECTED:${issues.conflicts.join(',')}`,
      );
    }
  }

  evaluateAst(
    node: Record<string, unknown>,
    answersByKey: Map<string, AnswerSnapshotValue>,
    context: Record<string, unknown> = {},
  ): boolean {
    const op = node.op as AstOperator;
    if (op === 'AND') {
      const conditions = Array.isArray(node.conditions) ? node.conditions : [];
      return conditions.every((c) =>
        this.evaluateAst(c as Record<string, unknown>, answersByKey, context),
      );
    }
    if (op === 'OR') {
      const conditions = Array.isArray(node.conditions) ? node.conditions : [];
      return conditions.some((c) =>
        this.evaluateAst(c as Record<string, unknown>, answersByKey, context),
      );
    }
    if (op === 'NOT') {
      return !this.evaluateAst(
        node.condition as Record<string, unknown>,
        answersByKey,
        context,
      );
    }

    const field = String(node.field);
    const expected = node.value;

    let actualStatus: AnswerStatus | undefined;
    let actualValue: unknown;

    if (field.startsWith('context.')) {
      const ctxKey = field.slice('context.'.length);
      actualValue = context[ctxKey];
      actualStatus = actualValue !== undefined ? 'ANSWERED' : 'NOT_ANSWERED';
    } else {
      const ans = answersByKey.get(field);
      actualStatus = ans?.answer_status ?? 'NOT_ANSWERED';
      actualValue = ans?.value;
    }

    switch (op) {
      case 'IS_ANSWERED':
        return actualStatus === 'ANSWERED';
      case 'IS_STATUS':
        return actualStatus === expected;
      case 'EQ':
        return actualStatus === 'ANSWERED' && actualValue === expected;
      case 'NEQ':
        return actualStatus !== 'ANSWERED' || actualValue !== expected;
      case 'IN':
        return (
          actualStatus === 'ANSWERED' &&
          Array.isArray(expected) &&
          expected.includes(actualValue)
        );
      case 'NOT_IN':
        return (
          actualStatus !== 'ANSWERED' ||
          !Array.isArray(expected) ||
          !expected.includes(actualValue)
        );
      case 'CONTAINS': {
        if (actualStatus !== 'ANSWERED') return false;
        if (Array.isArray(actualValue)) return actualValue.includes(expected);
        if (typeof actualValue === 'string' && typeof expected === 'string') {
          return actualValue.includes(expected);
        }
        return false;
      }
      case 'GT':
      case 'GTE':
      case 'LT':
      case 'LTE': {
        if (actualStatus !== 'ANSWERED') return false;
        const left = Number(actualValue);
        const right = Number(expected);
        if (!Number.isFinite(left) || !Number.isFinite(right)) return false;
        if (op === 'GT') return left > right;
        if (op === 'GTE') return left >= right;
        if (op === 'LT') return left < right;
        return left <= right;
      }
      default:
        return false;
    }
  }

  evaluateSessionRules(params: {
    items: Array<{
      question_id: string;
      question_key: string;
      required: boolean;
      visibility_rule?: Record<string, unknown> | null;
    }>;
    rules: Array<{
      rule_id: string;
      rule_key: string;
      rule_type: string;
      priority: number;
      condition_ast: Record<string, unknown>;
      effect_payload: Record<string, unknown>;
    }>;
    answersByKey: Map<string, AnswerSnapshotValue>;
    context: Record<string, unknown>;
  }): ClinicalEvaluationResult {
    const visible_question_ids = new Set<string>();
    const hidden_question_ids = new Set<string>();
    const required_overrides = new Map<string, boolean>();
    const safety_flags: ClinicalEvaluationResult['safety_flags'] = [];
    const document_requirements: ClinicalEvaluationResult['document_requirements'] =
      [];
    const matched_rules: EvaluatedRuleEffect[] = [];
    let emergency_redirect: ClinicalEvaluationResult['emergency_redirect'] = {
      triggered: false,
    };

    const idByKey = new Map(
      params.items.map((i) => [i.question_key, i.question_id]),
    );

    for (const item of params.items) {
      let visible = true;
      if (
        item.visibility_rule &&
        Object.keys(item.visibility_rule).length > 0
      ) {
        visible = this.evaluateAst(
          item.visibility_rule,
          params.answersByKey,
          params.context,
        );
      }
      if (visible) visible_question_ids.add(item.question_id);
      else hidden_question_ids.add(item.question_id);
    }

    const sortedRules = [...params.rules].sort(
      (a, b) => a.priority - b.priority,
    );
    for (const rule of sortedRules) {
      const matched = this.evaluateAst(
        rule.condition_ast,
        params.answersByKey,
        params.context,
      );
      matched_rules.push({
        rule_id: rule.rule_id,
        rule_key: rule.rule_key,
        rule_type: rule.rule_type,
        priority: rule.priority,
        matched,
        effect_payload: rule.effect_payload,
      });
      if (!matched) continue;

      const payload = rule.effect_payload;
      if (rule.rule_type === 'VISIBILITY') {
        const targetIds = this.extractTargetQuestionIds(payload, idByKey);
        const show = payload.visible !== false;
        for (const targetId of targetIds) {
          if (show) {
            visible_question_ids.add(targetId);
            hidden_question_ids.delete(targetId);
          } else {
            hidden_question_ids.add(targetId);
            visible_question_ids.delete(targetId);
          }
        }
      } else if (rule.rule_type === 'REQUIRED_OVERRIDE') {
        const targetIds = this.extractTargetQuestionIds(payload, idByKey);
        for (const targetId of targetIds) {
          required_overrides.set(targetId, payload.required !== false);
        }
      } else if (rule.rule_type === 'SAFETY_FLAG') {
        safety_flags.push({
          rule_key: rule.rule_key,
          severity:
            typeof payload.severity === 'string' ? payload.severity : 'warning',
          message_fa:
            typeof payload.message_fa === 'string' ? payload.message_fa : '',
          message_en:
            typeof payload.message_en === 'string' ? payload.message_en : '',
        });
      } else if (rule.rule_type === 'EMERGENCY_REDIRECT') {
        emergency_redirect = {
          triggered: true,
          rule_key: rule.rule_key,
          notice_fa:
            typeof payload.notice_fa === 'string'
              ? payload.notice_fa
              : 'علائم اورژانسی نیاز به مراجعه فوری به اورژانس دارد.',
          notice_en:
            typeof payload.notice_en === 'string'
              ? payload.notice_en
              : 'Emergency symptoms require immediate emergency care.',
        };
      } else if (rule.rule_type === 'DOCUMENT_REQUIREMENT') {
        const docType =
          typeof payload.document_type === 'string'
            ? payload.document_type
            : 'lab_report';
        document_requirements.push({
          document_type: docType,
          required: payload.required === true,
          rule_key: rule.rule_key,
        });
      }
    }

    return {
      visible_question_ids,
      hidden_question_ids,
      required_overrides,
      safety_flags,
      emergency_redirect,
      document_requirements,
      matched_rules,
    };
  }
}

/**
 * Explicit inactive AI boundary for Phase 2 (`promptPhase2.txt §1.5`).
 * Zero LLM / external AI execution occurs in Phase 2; only deterministic
 * rules are permitted. This service documents and enforces that lock.
 */
@Injectable()
export class ClinicalAiBoundaryService {
  status() {
    return {
      enabled: false,
      mode: 'DISABLED_DETERMINISTIC_ONLY' as const,
      external_ai_calls_permitted: false,
      reason: 'PHASE_2_DETERMINISTIC_RULE_ENGINE_ONLY',
    };
  }

  assertAiExecutionDisabled(): never {
    throw new ForbiddenException('AI_EXECUTION_DISABLED_IN_PHASE_2');
  }
}
