/**
 * Which OS-level health store a connector row describes.
 *
 * Two providers, because the platforms genuinely differ and pretending
 * otherwise is how these integrations usually end up half-broken:
 *   - Android: Health Connect, permission is per *data type*, granted from the
 *     Health Connect privacy sheet, revocable by the user at any moment;
 *   - iOS: HealthKit, permission is per *type-share*, the app may only report
 *     whether a share was authorised or denied (Apple forbids learning why), and
 *     `notDetermined` is a real third state the UI must show as such.
 */
export enum HealthProvider {
  HEALTH_CONNECT = 'health_connect',
  APPLE_HEALTH = 'apple_health',
}

export const SUPPORTED_DATA_TYPES = [
  'steps',
  'weight',
  'heart_rate',
  'blood_pressure',
  'sleep',
  'active_energy',
] as const;

export type HealthDataType = (typeof SUPPORTED_DATA_TYPES)[number];

/**
 * Connector state as stored and as rendered.
 *
 * `unavailable_on_build` is the state this repository must currently report: the
 * native SDK is not part of the client build, so no permission can be read and no
 * sample can be fetched. Storing that explicitly (instead of leaving the row
 * absent or showing "not connected") is what keeps the UI honest — and it is a
 * state the client itself sets from its own capability probe, because only the
 * device knows whether the SDK is compiled in.
 */
export enum HealthConnectorStatus {
  DISCONNECTED = 'disconnected',
  NEEDS_PERMISSION = 'needs_permission',
  CONNECTED = 'connected',
  SYNCING = 'syncing',
  ERROR = 'error',
  UNAVAILABLE_ON_BUILD = 'unavailable_on_build',
}
