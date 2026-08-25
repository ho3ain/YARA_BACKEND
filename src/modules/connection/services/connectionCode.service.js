"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ConnectionCodeService = void 0;
const common_1 = require("@nestjs/common");
const crypto_1 = require("crypto");
/**
 * ConnectionCodeService — Generate and validate codes & QR refs.
 *
 * Security model:
 *   - 6-digit code: cryptographically random (0-999999), zero-padded
 *   - QR ref: 16 random bytes encoded as base64url (~22 chars)
 *   - Both are stored ONLY as SHA-256 hashes in the database
 *   - Plaintext values are returned ONLY at creation time
 *   - Constant-time comparison is used to prevent timing attacks
 */
let ConnectionCodeService = class ConnectionCodeService {
    /** Generate a 6-digit numeric connection code. */
    generateCode() {
        return (0, crypto_1.randomInt)(0, 1000000).toString().padStart(6, '0');
    }
    /** Generate an opaque QR reference (NOT derived from the code). */
    generateQrRef() {
        return (0, crypto_1.randomBytes)(16).toString('base64url');
    }
    /** SHA-256 hash a plaintext code or ref. */
    hash(plaintext) {
        return (0, crypto_1.createHash)('sha256').update(plaintext).digest('hex');
    }
    /**
     * Constant-time comparison of a plaintext value against a stored hash.
     * Returns true on match, false on mismatch.
     * Defensive: handles null/undefined/non-string inputs gracefully.
     */
    verify(plaintext, storedHash) {
        if (typeof storedHash !== 'string' || typeof plaintext !== 'string') {
            return false;
        }
        const candidate = this.hash(plaintext);
        if (candidate.length !== storedHash.length) {
            return false;
        }
        try {
            return (0, crypto_1.timingSafeEqual)(Buffer.from(candidate, 'hex'), Buffer.from(storedHash, 'hex'));
        }
        catch {
            return false;
        }
    }
};
exports.ConnectionCodeService = ConnectionCodeService;
exports.ConnectionCodeService = ConnectionCodeService = __decorate([
    (0, common_1.Injectable)()
], ConnectionCodeService);
