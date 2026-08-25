"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const notificationClaim_service_1 = require("./notificationClaim.service");
describe('NotificationClaimService (NOT-005)', () => {
    const buildService = () => {
        const affected = { value: 0 };
        const set = jest.fn();
        const where = jest.fn().mockReturnThis();
        const andWhere = jest.fn().mockReturnThis();
        const execute = jest.fn(async () => ({ affected: affected.value }));
        const createQueryBuilder = jest.fn(() => ({
            update: () => ({ set, where, andWhere, execute }),
        }));
        const attemptRepo = {
            createQueryBuilder,
        };
        return {
            service: new notificationClaim_service_1.NotificationClaimService(attemptRepo),
            set,
            affected,
        };
    };
    it('tryClaim returns the new token on first call', async () => {
        const { service, affected } = buildService();
        affected.value = 1;
        const token = await service.tryClaim('a-1');
        expect(token).toMatch(/^[0-9a-f-]{36}$/i);
    });
    it('tryClaim returns null when another worker holds the claim', async () => {
        const { service, affected } = buildService();
        affected.value = 0;
        const token = await service.tryClaim('a-1');
        expect(token).toBeNull();
    });
    it('startProcessing returns true only if claim token matches and not expired', async () => {
        const { service, affected } = buildService();
        affected.value = 1;
        expect(await service.startProcessing('a-1', 'token-1')).toBe(true);
        affected.value = 0;
        expect(await service.startProcessing('a-1', 'token-1')).toBe(false);
    });
    it('releaseClaim returns true when token matches', async () => {
        const { service, affected } = buildService();
        affected.value = 1;
        expect(await service.releaseClaim('a-1', 't')).toBe(true);
    });
    it('finalise returns true when token matches', async () => {
        const { service, affected } = buildService();
        affected.value = 1;
        expect(await service.finalise('a-1', 't', 'PROVIDER_ACCEPTED', {
            latency_ms: 100,
        })).toBe(true);
    });
    it('finalise returns false when token does not match', async () => {
        const { service, affected } = buildService();
        affected.value = 0;
        expect(await service.finalise('a-1', 'wrong-token', 'FAILED', {
            latency_ms: 50,
            error_message: 'x',
        })).toBe(false);
    });
});
