export const CASE_ROLES = [
  'patient',
  'pharmacist',
  'admin',
  'support',
  'worker',
  'system',
] as const;
export type CaseRole = (typeof CASE_ROLES)[number];

export const CASE_OPERATIONS = [
  'case.create',
  'case.read',
  'case.submit',
  'case.cancel',
  'message.send',
  'attachment.upload',
  'attachment.download',
  'consent.grant',
  'consent.revoke',
  'assignment.accept',
  'assignment.reject',
  'final_answer.submit',
  'case.refer',
  'case.complete',
  'payment.initiate',
  'payment.verify',
  'refund.request',
  'catalog.manage',
  'policy.manage',
  'metrics.read',
  'audit.read',
  'worker.dispatch',
] as const;
export type CaseOperation = (typeof CASE_OPERATIONS)[number];

export interface AuthorizationRule {
  role: CaseRole;
  operation: CaseOperation;
  scope:
    | 'own_case'
    | 'assigned_case'
    | 'case_metadata'
    | 'platform'
    | 'worker_context'
    | 'none';
  requiresOwnership: boolean;
  requiresAssignment: boolean;
  requiresConsent: boolean;
  requiresPermission: string | null;
  audit: boolean;
}

/** Single machine-readable matrix; controller guards + AccessPolicy implement it. */
export const AUTHORIZATION_MATRIX: readonly AuthorizationRule[] = [
  {
    role: 'patient',
    operation: 'case.create',
    scope: 'own_case',
    requiresOwnership: true,
    requiresAssignment: false,
    requiresConsent: false,
    requiresPermission: null,
    audit: true,
  },
  {
    role: 'patient',
    operation: 'case.read',
    scope: 'own_case',
    requiresOwnership: true,
    requiresAssignment: false,
    requiresConsent: false,
    requiresPermission: null,
    audit: false,
  },
  {
    role: 'patient',
    operation: 'attachment.download',
    scope: 'own_case',
    requiresOwnership: true,
    requiresAssignment: false,
    requiresConsent: false,
    requiresPermission: null,
    audit: true,
  },
  {
    role: 'patient',
    operation: 'consent.grant',
    scope: 'own_case',
    requiresOwnership: true,
    requiresAssignment: false,
    requiresConsent: false,
    requiresPermission: null,
    audit: true,
  },
  {
    role: 'pharmacist',
    operation: 'case.read',
    scope: 'assigned_case',
    requiresOwnership: false,
    requiresAssignment: true,
    requiresConsent: false,
    requiresPermission: null,
    audit: false,
  },
  {
    role: 'pharmacist',
    operation: 'final_answer.submit',
    scope: 'assigned_case',
    requiresOwnership: false,
    requiresAssignment: true,
    requiresConsent: false,
    requiresPermission: null,
    audit: true,
  },
  {
    role: 'admin',
    operation: 'catalog.manage',
    scope: 'platform',
    requiresOwnership: false,
    requiresAssignment: false,
    requiresConsent: false,
    requiresPermission: 'service_case.catalog.manage',
    audit: true,
  },
  {
    role: 'admin',
    operation: 'refund.request',
    scope: 'case_metadata',
    requiresOwnership: false,
    requiresAssignment: false,
    requiresConsent: false,
    requiresPermission: 'service_case.finance.manage',
    audit: true,
  },
  {
    role: 'admin',
    operation: 'metrics.read',
    scope: 'platform',
    requiresOwnership: false,
    requiresAssignment: false,
    requiresConsent: false,
    requiresPermission: 'service_case.admin.manage',
    audit: false,
  },
  {
    role: 'admin',
    operation: 'audit.read',
    scope: 'platform',
    requiresOwnership: false,
    requiresAssignment: false,
    requiresConsent: false,
    requiresPermission: 'service_case.admin.manage',
    audit: false,
  },
  {
    role: 'support',
    operation: 'case.read',
    scope: 'none',
    requiresOwnership: false,
    requiresAssignment: false,
    requiresConsent: false,
    requiresPermission: null,
    audit: false,
  },
  {
    role: 'worker',
    operation: 'worker.dispatch',
    scope: 'worker_context',
    requiresOwnership: false,
    requiresAssignment: false,
    requiresConsent: false,
    requiresPermission: null,
    audit: true,
  },
  {
    role: 'system',
    operation: 'payment.verify',
    scope: 'platform',
    requiresOwnership: false,
    requiresAssignment: false,
    requiresConsent: false,
    requiresPermission: null,
    audit: true,
  },
] as const;
