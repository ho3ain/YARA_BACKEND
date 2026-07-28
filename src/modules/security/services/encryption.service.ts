import * as crypto from 'crypto';
import { Injectable, InternalServerErrorException } from '@nestjs/common';

@Injectable()
export class EncryptionService {
  private readonly algorithm = 'aes-256-gcm';
  private readonly key: Buffer;

  constructor() {
    const keyHex = process.env.MEDICAL_DATA_KEY;

    if (!keyHex) {
      throw new InternalServerErrorException(
        'MEDICAL_DATA_KEY environment variable is not defined',
      );
    }

    const key = Buffer.from(keyHex, 'hex');

    if (key.length !== 32) {
      throw new InternalServerErrorException(
        'MEDICAL_DATA_KEY must be 32 bytes (64 hex characters)',
      );
    }

    this.key = key;
  }

  encrypt(value: string): string {
    const iv = crypto.randomBytes(16);

    const cipher = crypto.createCipheriv(this.algorithm, this.key, iv);

    const encrypted = Buffer.concat([
      cipher.update(value, 'utf8'),
      cipher.final(),
    ]);

    const tag = cipher.getAuthTag();

    return Buffer.concat([iv, tag, encrypted]).toString('base64');
  }

  decrypt(payload: string): string {
    const buffer = Buffer.from(payload, 'base64');

    const iv = buffer.subarray(0, 16);
    const tag = buffer.subarray(16, 32);
    const text = buffer.subarray(32);

    const decipher = crypto.createDecipheriv(this.algorithm, this.key, iv);

    decipher.setAuthTag(tag);

    return Buffer.concat([decipher.update(text), decipher.final()]).toString(
      'utf8',
    );
  }
}
