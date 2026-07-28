import { Injectable } from '@nestjs/common';
import { NotificationOrchestratorService } from './notificationOrchestrator.service';
import { NotificationWorkflowType } from '../enums/notification-workflow.enum';

@Injectable()
export class NotificationFailureHandlerService {
  constructor(private orchestrator: NotificationOrchestratorService) {}

  async handleFailure(notification: any) {
    if (notification.retry_count >= 3) {
      await this.orchestrator.executeWorkflow(
        NotificationWorkflowType.ESCALATION_FLOW,
        {
          caregiver_id: notification.metadata?.caregiver_id,
        },
      );
    }
  }
}
