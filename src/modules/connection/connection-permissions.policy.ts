import { ForbiddenException } from '@nestjs/common';
import { normalizeCaregiverPermission } from '../userProfile/enums/caregiver-permission.enum';
import {
  ConnectionType,
  PHARMACY_CONNECTION_PERMISSIONS,
} from './enums/connection-type.enum';

const DOCTOR_READ_PERMISSIONS = new Set([
  'view_measurements',
  'view_symptoms',
  'view_adherence',
  'view_activities',
]);

/** Explicit permission vocabulary by relationship type; never expands grants. */
export function assertConnectionPermissions(
  type: ConnectionType,
  permissions: string[],
): void {
  const allowed =
    Array.isArray(permissions) &&
    permissions.length > 0 &&
    permissions.every((permission) => {
      if (type === ConnectionType.CAREGIVER)
        return normalizeCaregiverPermission(permission) !== null;
      if (type === ConnectionType.DOCTOR)
        return DOCTOR_READ_PERMISSIONS.has(permission);
      if (type === ConnectionType.PHARMACY)
        return PHARMACY_CONNECTION_PERMISSIONS.includes(permission);
      return false;
    });
  if (!allowed)
    throw new ForbiddenException({
      message: 'Permission not allowed for this connection type',
      error_code: 'CONNECTION_PERMISSION_NOT_ALLOWED',
    });
}
