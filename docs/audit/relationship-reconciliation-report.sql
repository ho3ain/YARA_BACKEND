-- Q15 — Relationship reconciliation, REPORT-FIRST.
--
-- Run this read-only report before any data correction. It NEVER merges,
-- deletes, or rewrites anything. Findings are resolved only through an
-- auditable, manual correction (each correction writes its own audit row);
-- while a duplicate/orphan finding exists, runtime access for the affected
-- actor↔subject pair is BLOCKED (AMBIGUOUS_RELATIONSHIP /
-- RELATIONSHIP_AMBIGUOUS), so no finding can silently grant access.
--
-- Sections:
--   1. Duplicate ACTIVE connections for the same actor↔subject pair
--      (should be impossible for caregiver rows since the partial unique
--      index UQ_caregiver_active_subject_actor; any row here is legacy data).
--   2. ACTIVE connections with no current granted consent row.
--   3. Consent rows pointing at a connection that is not ACTIVE.
--   4. Legacy compatibility projection rows (PatientCaregiver) with no
--      matching canonical Connection — the projection never grants access,
--      so these are hygiene findings, not access findings.

-- 1 -------------------------------------------------------------------------
SELECT 'duplicate_active_pair' AS finding,
       c.connection_type,
       c.target_person_id,
       c.acceptor_account_id,
       count(*) AS active_rows,
       array_agg(c.id ORDER BY c.created_at) AS connection_ids
  FROM public.connections c
 WHERE c.status = 'active'
 GROUP BY c.connection_type, c.target_person_id, c.acceptor_account_id
HAVING count(*) > 1
 ORDER BY active_rows DESC;

-- 2 -------------------------------------------------------------------------
SELECT 'active_connection_without_granted_consent' AS finding,
       c.id AS connection_id,
       c.connection_type,
       c.target_person_id,
       c.acceptor_account_id,
       c.created_at
  FROM public.connections c
 WHERE c.status = 'active'
   AND c.connection_type = 'caregiver'
   AND NOT EXISTS (
         SELECT 1
           FROM user_profiles.relationship_consents rc
          WHERE rc.relationship_id = c.id
            AND rc.status = 'granted'
       )
 ORDER BY c.created_at;

-- 3 -------------------------------------------------------------------------
SELECT 'consent_on_inactive_connection' AS finding,
       rc.id AS consent_id,
       rc.relationship_id,
       rc.status AS consent_status,
       c.status AS connection_status,
       c.revoked_at
  FROM user_profiles.relationship_consents rc
  JOIN public.connections c ON c.id = rc.relationship_id
 WHERE rc.status = 'granted'
   AND c.status <> 'active'
 ORDER BY c.revoked_at NULLS LAST;

-- 4 -------------------------------------------------------------------------
SELECT 'compat_projection_without_connection' AS finding,
       pc.patient_id,
       pc.caregiver_id,
       pc.created_at
  FROM user_profiles.patient_caregivers pc
 WHERE pc.deleted_at IS NULL
   AND NOT EXISTS (
         SELECT 1
           FROM public.connections c
          WHERE c.target_person_id = pc.patient_id
            AND c.acceptor_person_id = pc.caregiver_id
       )
 ORDER BY pc.created_at;
