import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { ProfileEvents } from '../events/profile.events';

@Injectable()
export class ProfileAuditListener {
  private readonly logger = new Logger(ProfileAuditListener.name);

  @OnEvent(ProfileEvents.CAREGIVER_ADDED)
  handleCaregiverAdded(event: any) {
    this.logger.log(
      `Caregiver ${event.caregiver_id} added to patient ${event.patient_id}`,
    );
  }

  @OnEvent(ProfileEvents.CAREGIVER_REMOVED)
  handleCaregiverRemoved(event: any) {
    this.logger.log(
      `Caregiver ${event.caregiver_id} removed from patient ${event.patient_id}`,
    );
  }

  @OnEvent(ProfileEvents.CAREGIVER_INVITE_SENT)
  handleInviteSent(event: any) {
    this.logger.log(
      `Invite sent to ${event.email} for patient ${event.patient_id}`,
    );
  }

  @OnEvent(ProfileEvents.CAREGIVER_INVITE_ACCEPTED)
  handleInviteAccepted(event: any) {
    this.logger.log(`Invite accepted for patient ${event.patient_id}`);
  }
}
