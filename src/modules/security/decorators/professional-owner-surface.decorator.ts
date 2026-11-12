import { SetMetadata } from '@nestjs/common';

/** Marks an owner-only professional surface that must remain reachable while
 * the canonical application is pending. It does NOT grant clinical authority;
 * publication, review and service authorization remain server-side. */
export const PROFESSIONAL_OWNER_SURFACE_KEY = 'professional_owner_surface';
export const ProfessionalOwnerSurface = () =>
  SetMetadata(PROFESSIONAL_OWNER_SURFACE_KEY, true);
