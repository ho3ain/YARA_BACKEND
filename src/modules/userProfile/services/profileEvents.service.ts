import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ProfileEvents } from '../events/profile.events';
import {
  CaregiverAddedEvent,
  CaregiverRemovedEvent,
  CaregiverInviteAcceptedEvent,
  CaregiverInviteSentEvent,
} from '../events/caregiver.events';

@Injectable()
export class ProfileEventsService {
  constructor(private readonly eventEmitter: EventEmitter2) {}

  emitCaregiverAdded(event: CaregiverAddedEvent) {
    this.eventEmitter.emit(ProfileEvents.CAREGIVER_ADDED, event);
  }

  emitCaregiverRemoved(event: CaregiverRemovedEvent) {
    this.eventEmitter.emit(ProfileEvents.CAREGIVER_REMOVED, event);
  }

  emitCaregiverInviteSent(event: CaregiverInviteSentEvent) {
    this.eventEmitter.emit(ProfileEvents.CAREGIVER_INVITE_SENT, event);
  }

  emitCaregiverInviteAccepted(event: CaregiverInviteAcceptedEvent) {
    this.eventEmitter.emit(ProfileEvents.CAREGIVER_INVITE_ACCEPTED, event);
  }

  emitPatientProfileUpdated(payload: {
    patient_id: string;
    updated_fields: string[];
    timestamp: Date;
  }) {
    this.eventEmitter.emit(ProfileEvents.PATIENT_PROFILE_UPDATED, payload);
  }
}
