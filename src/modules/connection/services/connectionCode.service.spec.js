"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const testing_1 = require("@nestjs/testing");
const connectionCode_service_1 = require("./connectionCode.service");
describe('ConnectionCodeService', () => {
    let service;
    beforeEach(async () => {
        const module = await testing_1.Test.createTestingModule({
            providers: [connectionCode_service_1.ConnectionCodeService],
        }).compile();
        service = module.get(connectionCode_service_1.ConnectionCodeService);
    });
    describe('generateCode', () => {
        it('should generate a 6-digit code', () => {
            const code = service.generateCode();
            expect(code).toMatch(/^\d{6}$/);
        });
        it('should generate different codes each time', () => {
            const codes = new Set();
            for (let i = 0; i < 100; i++) {
                codes.add(service.generateCode());
            }
            // 100 random 6-digit codes should be unique with high probability
            expect(codes.size).toBeGreaterThan(95);
        });
        it('should always be 6 characters (zero-padded)', () => {
            // Test edge cases
            for (let i = 0; i < 50; i++) {
                const code = service.generateCode();
                expect(code.length).toBe(6);
            }
        });
    });
    describe('generateQrRef', () => {
        it('should generate an opaque base64url string', () => {
            const ref = service.generateQrRef();
            expect(ref).toMatch(/^[A-Za-z0-9_-]+$/);
            expect(ref.length).toBeGreaterThan(16);
        });
        it('should generate unique refs', () => {
            const refs = new Set();
            for (let i = 0; i < 100; i++) {
                refs.add(service.generateQrRef());
            }
            expect(refs.size).toBe(100);
        });
    });
    describe('hash', () => {
        it('should produce a 64-char hex string (SHA-256)', () => {
            const hash = service.hash('482731');
            expect(hash).toMatch(/^[a-f0-9]{64}$/);
        });
        it('should be deterministic for same input', () => {
            const h1 = service.hash('482731');
            const h2 = service.hash('482731');
            expect(h1).toBe(h2);
        });
        it('should produce different hashes for different inputs', () => {
            const h1 = service.hash('482731');
            const h2 = service.hash('482732');
            expect(h1).not.toBe(h2);
        });
    });
    describe('verify (constant-time)', () => {
        it('should return true for matching code', () => {
            const code = '482731';
            const hash = service.hash(code);
            expect(service.verify(code, hash)).toBe(true);
        });
        it('should return false for non-matching code', () => {
            const hash = service.hash('482731');
            expect(service.verify('482732', hash)).toBe(false);
        });
        it('should return false for malformed hash (defensive)', () => {
            expect(service.verify('482731', 'not-a-hash')).toBe(false);
        });
        it('should return false for empty string against valid hash', () => {
            const hash = service.hash('482731');
            expect(service.verify('', hash)).toBe(false);
        });
    });
    describe('security properties', () => {
        it('should NOT store plaintext — only hash is returned by hash()', () => {
            const code = '123456';
            const hash = service.hash(code);
            // The hash should never equal the code itself
            expect(hash).not.toBe(code);
            // The hash should be 64 chars
            expect(hash.length).toBe(64);
        });
        it('should reject code lookups with different code (no info leak)', () => {
            const realCode = '482731';
            const wrongCode = '000000';
            const hash = service.hash(realCode);
            // Both must be considered (one true, one false)
            expect(service.verify(realCode, hash)).toBe(true);
            expect(service.verify(wrongCode, hash)).toBe(false);
        });
    });
});
