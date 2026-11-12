/** Explicit current user decisions. No clinical definitions or validity periods
 * are generated here. Publication must use a separate safe public projection. */
export const PROVIDER_POLICY_CONFIG = {
  review: { mode: 'super_admin_with_scoped_delegation', self_review: false },
  location: { mode: 'self_declared', verification_required: false },
  public_profile: {
    phase1_publication: true,
    provenance_required: true,
    private_evidence_publication: false,
  },
  expiry: {
    mode: 'manual_professional_activity_control',
    default_validity_days: null,
    automatic_renewal: false,
  },
} as const;
