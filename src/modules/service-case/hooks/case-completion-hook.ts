import type { EntityManager } from 'typeorm';

/**
 * Optional, decoupled completion hook. The consultation-commerce module
 * provides it globally; ServiceCaseModule does not import that module, so no
 * circular dependency is introduced. When absent (unit tests, unrelated
 * deployments) the case workflow behaves exactly as before.
 */
export const CASE_COMPLETION_HOOK = Symbol('CASE_COMPLETION_HOOK');

export interface CaseCompletionHookInput {
  caseId: string;
  manager: EntityManager;
  actorUserId: string;
  providerUserId: string | null;
  finalAnswerPresent: boolean;
  now: Date;
}

export interface CaseCompletionHook {
  onCaseCompleted(input: CaseCompletionHookInput): Promise<void>;
}
