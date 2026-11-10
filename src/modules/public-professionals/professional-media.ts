import { BadRequestException } from '@nestjs/common';
import sharp from 'sharp';

export type MediaSlot = 'avatar' | 'banner';
export function mediaSlot(value: string): MediaSlot {
  if (value !== 'avatar' && value !== 'banner')
    throw new BadRequestException('INVALID_MEDIA_SLOT');
  return value;
}

export function imageRevision(value: string | undefined): number {
  if (!value || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw new BadRequestException('IF_MATCH_REVISION_REQUIRED');
  return Number(value);
}

export async function sanitizeProfessionalImage(
  file: { buffer: Buffer; mimetype: string; size: number } | undefined,
  slot: MediaSlot,
): Promise<Buffer> {
  if (
    !file ||
    !file.buffer?.length ||
    file.size > 3 * 1024 * 1024 ||
    file.buffer.length > 3 * 1024 * 1024
  )
    throw new BadRequestException('IMAGE_REQUIRED_MAX_3_MB');
  const mimeFormats = {
    'image/jpeg': 'jpeg',
    'image/png': 'png',
    'image/webp': 'webp',
  };
  if (!mimeFormats[file.mimetype])
    throw new BadRequestException('IMAGE_FORMAT_NOT_SUPPORTED');
  try {
    const input = sharp(file.buffer, {
      limitInputPixels: 20_000_000,
      failOn: 'error',
    });
    const metadata = await input.metadata();
    if (
      metadata.format !== mimeFormats[file.mimetype] ||
      (metadata.pages ?? 1) > 1
    )
      throw new Error('format');
    const output = await input
      .rotate()
      .resize(slot === 'avatar' ? 512 : 1440, slot === 'avatar' ? 512 : 480, {
        fit: 'cover',
        position: 'centre',
      })
      .webp({ quality: 82 })
      .toBuffer();
    if (output.length > 1024 * 1024) throw new Error('size');
    return output; // sharp strips EXIF/GPS by default; SVG, GIF and arbitrary bytes never survive.
  } catch {
    throw new BadRequestException('INVALID_OR_OVERSIZED_IMAGE');
  }
}
