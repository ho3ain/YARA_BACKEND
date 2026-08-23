import { CaregiverPermission } from '../enums/caregiver-permission.enum';

export interface CaregiverAddedEvent {
  patient_id: string;
  caregiver_id: string;
  added_by: string;
  permissions: CaregiverPermission[];
  timestamp: Date;
}

export interface CaregiverRemovedEvent {
  patient_id: string;
  caregiver_id: string;
  removed_by: string;
  timestamp: Date;
}

export interface CaregiverInviteSentEvent {
  patient_id: string;
  email: string;
  invited_by: string;
  invite_id: string;
  timestamp: Date;
}

export interface CaregiverInviteAcceptedEvent {
  patient_id: string;
  caregiver_id: string;
  invite_id: string;
  timestamp: Date;
}
