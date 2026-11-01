// Historical import path. Re-export the retired pass-through implementation
// so this unused legacy path cannot accidentally restore pre-guard replay.
export { IdempotencyMiddleware } from '../security.middleware';
