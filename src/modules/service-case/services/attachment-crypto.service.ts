import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'crypto';

import { EncryptionService } from '../../security/services/encryption.service';

export interface AttachmentTokenPayload {
  attachmentId: string;
  caseId: string;
  userId: string;
  expiresAt: number;
  nonce: string;
}

const FILE_KEY_INFO = 'yara/pharmacist-services/attachment-file/v2';
const TOKEN_KEY_INFO = 'yara/pharmacist-services/attachment-token/v2';
const HKDF_SALT = Buffer.from(
  'yara-pharmacist-services-attachment-key-separation-v2',
  'utf8',
);

/**
 * Key-separated attachment cryptography. `MEDICAL_DATA_KEY` remains the only
 * secret; file encryption and signed-URL MACs use independent HKDF subkeys.
 * v2 is used for new files/tokens; v1 legacy ciphertext/tokens remain readable
 * for backward compatibility but are never produced for new uploads.
 * Rotation to v3 requires an explicit re-encryption migration.
 */
@Injectable()
export class AttachmentCryptoService {
  constructor(private readonly legacyEncryption: EncryptionService) {}

  private masterKey(): Buffer {
    const keyHex = process.env.MEDICAL_DATA_KEY;
    if (!keyHex || keyHex.length !== 64 || !/^[0-9a-fA-F]{64}$/.test(keyHex)) {
      throw new ServiceUnavailableException(
        'ATTACHMENT_CRYPTO_KEY_NOT_CONFIGURED',
      );
    }
    return Buffer.from(keyHex, 'hex');
  }

  private derive(info: string): Buffer {
    return Buffer.from(
      hkdfSync('sha256', this.masterKey(), HKDF_SALT, info, 32),
    );
  }

  private fileKey(): Buffer {
    return this.derive(FILE_KEY_INFO);
  }

  private tokenKey(): Buffer {
    return this.derive(TOKEN_KEY_INFO);
  }

  encryptFile(bytes: Buffer): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.fileKey(), iv);
    const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v2:${Buffer.concat([iv, tag, encrypted]).toString('base64')}`;
  }

  decryptFile(payload: string): Buffer {
    try {
      if (payload.startsWith('v2:')) {
        const raw = Buffer.from(payload.slice(3), 'base64');
        if (raw.length < 29) throw new Error('short');
        const iv = raw.subarray(0, 12);
        const tag = raw.subarray(12, 28);
        const encrypted = raw.subarray(28);
        const decipher = createDecipheriv('aes-256-gcm', this.fileKey(), iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(encrypted), decipher.final()]);
      }
      // v1: AES-GCM envelope from the platform EncryptionService, base64 bytes.
      return Buffer.from(this.legacyEncryption.decrypt(payload), 'base64');
    } catch {
      throw new BadRequestException('ATTACHMENT_DECRYPTION_FAILED');
    }
  }

  signToken(payload: AttachmentTokenPayload): string {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const mac = createHmac('sha256', this.tokenKey())
      .update(body)
      .digest('base64url');
    return `v2.${body}.${mac}`;
  }

  /** Test-only helper for v1 compatibility; never used to mint new tokens. */
  signLegacyToken(payload: AttachmentTokenPayload): string {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const mac = createHmac('sha256', this.masterKey())
      .update(body)
      .digest('base64url');
    return `${body}.${mac}`;
  }

  verifyToken(token: string): AttachmentTokenPayload {
    const parts = token.split('.');
    let body: string;
    let mac: string;
    let key: Buffer;
    if (parts.length === 3 && parts[0] === 'v2') {
      body = parts[1];
      mac = parts[2];
      key = this.tokenKey();
    } else if (parts.length === 2) {
      body = parts[0];
      mac = parts[1];
      key = this.masterKey();
    } else {
      throw new ForbiddenException('INVALID_ATTACHMENT_TOKEN');
    }
    let received: Buffer;
    try {
      received = Buffer.from(mac, 'base64url');
    } catch {
      throw new ForbiddenException('INVALID_ATTACHMENT_TOKEN');
    }
    const expected = createHmac('sha256', key).update(body).digest();
    if (
      received.length !== expected.length ||
      !timingSafeEqual(received, expected)
    ) {
      throw new ForbiddenException('INVALID_ATTACHMENT_TOKEN');
    }
    let payload: AttachmentTokenPayload;
    try {
      payload = JSON.parse(
        Buffer.from(body, 'base64url').toString('utf8'),
      ) as AttachmentTokenPayload;
    } catch {
      throw new ForbiddenException('INVALID_ATTACHMENT_TOKEN');
    }
    if (
      typeof payload.expiresAt !== 'number' ||
      payload.expiresAt <= Date.now() ||
      typeof payload.attachmentId !== 'string' ||
      typeof payload.caseId !== 'string' ||
      typeof payload.userId !== 'string' ||
      typeof payload.nonce !== 'string'
    ) {
      throw new ForbiddenException('ATTACHMENT_TOKEN_EXPIRED_OR_INVALID');
    }
    return payload;
  }
}
