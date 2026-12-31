import {
  CaregiverPermission as P,
  DEFAULT_OFF_PERMISSIONS,
  hasCaregiverPermission,
} from './caregiver-permission.enum';

/** Independent contract table. Every held/required pair is checked below. */
const implied: Record<P, P[]> = {
  [P.VIEW_PROFILE]: [],
  [P.EDIT_PROFILE]: [],
  [P.VIEW_MEDICATIONS]: [],
  [P.LOG_MEDICATIONS]: [P.VIEW_MEDICATIONS],
  [P.MANAGE_MEDICATION_PLAN]: [
    P.EDIT_MEDICATIONS,
    P.LOG_MEDICATIONS,
    P.VIEW_MEDICATIONS,
  ],
  [P.EDIT_MEDICATIONS]: [
    P.MANAGE_MEDICATION_PLAN,
    P.LOG_MEDICATIONS,
    P.VIEW_MEDICATIONS,
  ],
  [P.VIEW_MEASUREMENTS]: [],
  [P.LOG_MEASUREMENTS]: [P.VIEW_MEASUREMENTS],
  [P.MANAGE_MEASUREMENT_PLAN]: [
    P.EDIT_MEASUREMENTS,
    P.LOG_MEASUREMENTS,
    P.VIEW_MEASUREMENTS,
  ],
  [P.EDIT_MEASUREMENTS]: [
    P.MANAGE_MEASUREMENT_PLAN,
    P.LOG_MEASUREMENTS,
    P.VIEW_MEASUREMENTS,
  ],
  [P.VIEW_ACTIVITIES]: [],
  [P.LOG_ACTIVITIES]: [P.VIEW_ACTIVITIES],
  [P.MANAGE_ACTIVITY_PLAN]: [
    P.EDIT_ACTIVITIES,
    P.LOG_ACTIVITIES,
    P.VIEW_ACTIVITIES,
  ],
  [P.EDIT_ACTIVITIES]: [
    P.MANAGE_ACTIVITY_PLAN,
    P.LOG_ACTIVITIES,
    P.VIEW_ACTIVITIES,
  ],
  [P.VIEW_MOOD]: [],
  [P.LOG_MOOD]: [P.VIEW_MOOD],
  [P.VIEW_SYMPTOMS]: [],
  [P.LOG_SYMPTOMS]: [P.VIEW_SYMPTOMS],
  [P.EDIT_SYMPTOMS]: [P.LOG_SYMPTOMS, P.VIEW_SYMPTOMS],
  [P.VIEW_ROUTINES]: [],
  [P.MANAGE_ROUTINES]: [P.EDIT_ROUTINES, P.VIEW_ROUTINES],
  [P.EDIT_ROUTINES]: [P.MANAGE_ROUTINES, P.VIEW_ROUTINES],
  [P.MANAGE_CARE_TASKS]: [],
  [P.BOOK_APPOINTMENTS]: [],
  [P.VIEW_REPORTS]: [],
  [P.VIEW_ADHERENCE]: [],
  [P.RECEIVE_REMINDERS]: [],
  [P.RECEIVE_FOLLOWUPS]: [],
  [P.RECEIVE_ALERTS]: [],
  [P.MANAGE_REMINDERS]: [],
  [P.MANAGE_CAREGIVERS]: [],
};

describe('complete caregiver permission implication matrix', () => {
  const permissions = Object.values(P);
  it('covers every enum value and no others', () => {
    expect(Object.keys(implied).sort()).toEqual([...permissions].sort());
  });
  it.each(permissions)(
    'enforces every required permission for an explicit %s grant',
    (held) => {
      for (const required of permissions) {
        const expected = held === required || implied[held].includes(required);
        expect({
          required,
          allowed: hasCaregiverPermission([held], required),
        }).toEqual({ required, allowed: expected });
      }
    },
  );
  it('keeps all mood and symptom grants explicitly default-off', () => {
    expect(DEFAULT_OFF_PERMISSIONS).toEqual(
      expect.arrayContaining([
        P.VIEW_MOOD,
        P.LOG_MOOD,
        P.VIEW_SYMPTOMS,
        P.LOG_SYMPTOMS,
        P.EDIT_SYMPTOMS,
      ]),
    );
  });
  it('never interprets unknown values or wildcard input as a grant', () => {
    for (const required of permissions) {
      expect(hasCaregiverPermission(['*', 'all', null, 42], required)).toBe(
        false,
      );
    }
  });
});
