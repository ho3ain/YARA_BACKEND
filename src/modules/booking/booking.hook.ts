import type { EntityManager } from 'typeorm';

/**
 * Optional, decoupled booking hook. The booking module provides it globally;
 * CareMatchingModule does not import BookingModule, so no circular dependency
 * is introduced. When absent (unit tests, unrelated deployments) the matching
 * engine behaves exactly as before.
 *
 * The hook runs INSIDE the matching engine's transaction (same EntityManager),
 * so booking writes commit or roll back atomically with the matching write.
 */
export const BOOKING_HOOK = Symbol('BOOKING_HOOK');

export interface BookingHookOfferInput {
  manager: EntityManager;
  careRequestId: string;
  offerId: string;
  slotId: string | null;
  reservationId: string | null;
  patientUserId: string;
  providerUserId: string;
  providerType: 'doctor' | 'pharmacist';
  serviceTypeKey: string;
  expiresAt: Date;
}

export interface BookingHookAssignmentInput {
  manager: EntityManager;
  careRequestId: string;
  assignmentId: string;
  offerId: string;
  patientUserId: string;
  providerUserId: string;
  providerType: 'doctor' | 'pharmacist';
  serviceTypeKey: string;
}

export interface BookingHookSessionInput {
  manager: EntityManager;
  careRequestId: string;
  assignmentId: string;
  serviceCaseId: string;
  patientUserId: string;
  providerUserId: string;
}

export interface BookingHookCancelInput {
  manager: EntityManager;
  careRequestId: string;
  assignmentId: string | null;
  actorUserId: string;
  reason: string;
}

export interface BookingHook {
  /** Offer dispatched with a slot -> create HELD booking + pricing snapshot. */
  onOfferDispatched(input: BookingHookOfferInput): Promise<void>;
  /** Assignment finalized -> confirm booking (payment stays independent). */
  onAssignmentFinalized(input: BookingHookAssignmentInput): Promise<void>;
  /** CareSession started -> booking IN_PROGRESS. */
  onSessionStarted(input: BookingHookSessionInput): Promise<void>;
  /** Assignment cancelled pre-session -> booking CANCELLED + refund link. */
  onAssignmentCancelled(input: BookingHookCancelInput): Promise<void>;
}
