import { BadRequestException, Injectable } from '@nestjs/common';
import { createHash } from 'crypto';

export interface DetectedFile {
  mimeType: string;
  bytes: Buffer;
  sha256: string;
}

const SIGNATURES: ReadonlyArray<{
  mime: string;
  detect: (b: Buffer) => boolean;
}> = [
  {
    mime: 'image/png',
    detect: (b) =>
      b.length >= 8 &&
      b
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  {
    mime: 'image/jpeg',
    detect: (b) =>
      b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  {
    mime: 'application/pdf',
    detect: (b) =>
      b.length >= 5 && b.subarray(0, 5).toString('latin1') === '%PDF-',
  },
  {
    mime: 'image/webp',
    detect: (b) =>
      b.length >= 12 &&
      b.subarray(0, 4).toString('latin1') === 'RIFF' &&
      b.subarray(8, 12).toString('latin1') === 'WEBP',
  },
];

/**
 * Real MIME detection from file signatures. Extensions and client-declared
 * MIME values are never trusted. PDFs are checked for a trailing %%EOF marker;
 * no file is ever executed or served from a public URL.
 */
@Injectable()
export class FileSignatureService {
  detect(
    base64: string,
    declaredMime: string,
    limits: { maxBytes: number; allowedMimeTypes: string[] },
  ): DetectedFile {
    let bytes: Buffer;
    try {
      bytes = Buffer.from(base64, 'base64');
    } catch {
      throw new BadRequestException('INVALID_FILE_ENCODING');
    }
    if (!bytes.length || bytes.length > limits.maxBytes) {
      throw new BadRequestException('FILE_SIZE_REJECTED');
    }
    // Reject non-canonical base64 payloads (silently-truncated uploads).
    if (
      bytes.toString('base64').replace(/=+$/, '') !== base64.replace(/=+$/, '')
    ) {
      throw new BadRequestException('INVALID_FILE_ENCODING');
    }
    const match = SIGNATURES.find((candidate) => candidate.detect(bytes));
    if (!match) throw new BadRequestException('FILE_SIGNATURE_REJECTED');
    if (declaredMime !== match.mime) {
      throw new BadRequestException('DECLARED_MIME_MISMATCH');
    }
    if (!limits.allowedMimeTypes.includes(match.mime)) {
      throw new BadRequestException('FILE_TYPE_NOT_ALLOWED');
    }
    if (match.mime === 'application/pdf') {
      const tail = bytes
        .subarray(Math.max(0, bytes.length - 1024))
        .toString('latin1');
      if (!tail.includes('%%EOF')) {
        throw new BadRequestException('MALFORMED_PDF');
      }
    }
    // Embedded active content is a hard reject even inside a valid PDF.
    const latin = bytes.toString('latin1');
    if (
      latin.includes('/JavaScript') ||
      latin.includes('/OpenAction') ||
      latin.includes('<script') ||
      latin.includes('<?php')
    ) {
      throw new BadRequestException('ACTIVE_CONTENT_REJECTED');
    }
    return {
      mimeType: match.mime,
      bytes,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  }
}
