import { Injectable } from '@nestjs/common';

import type {
  CaseCompletionHook,
  CaseCompletionHookInput,
} from '../../service-case/hooks/case-completion-hook';
import { MedicalFileAccessService } from './medical-file.service';
import { OperationsService } from './operations.service';
import { SettlementService } from './settlement.service';

/**
 * Launch-readiness: LEGACY DISABLED.
 *
 * `ConsultationLifecycleService` is the ONE financial source of truth. All
 * lifecycle-owned completions set `skipLegacyCompletionHook`, and this hook is
 * intentionally a no-op so no second earning can ever be created and the
 * 72-hour post-closure access window is not revoked by terminal status alone.
 */
@Injectable()
export class ConsultationCompletionService implements CaseCompletionHook {
  constructor(
    private readonly settlement: SettlementService,
    private readonly files: MedicalFileAccessService,
    private readonly operations: OperationsService,
  ) {}

  async onCaseCompleted(_input: CaseCompletionHookInput): Promise<void> {
    await Promise.resolve();
    void _input;
    void this.settlement;
    void this.files;
    void this.operations;
    return;
  }
}
