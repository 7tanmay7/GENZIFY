import sharp from "sharp";
import { createAppError } from "@genzify/shared";
import { detectRealFileType } from "../lib/file-validation.js";

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export interface ProcessedProductImage {
  originalMime: string;
  thumbBuffer: Buffer;
  webpBuffer: Buffer;
  avifBuffer: Buffer;
  width: number;
  height: number;
}

/**
 * Verifies real image magic bytes and byte size, strips EXIF/metadata by default,
 * and generates thumbnail, WebP, and AVIF renditions for CDN delivery.
 */
export async function processProductImage(input: Buffer): Promise<ProcessedProductImage> {
  if (input.length === 0 || input.length > MAX_IMAGE_BYTES) {
    throw createAppError({
      code: "BAD_REQUEST",
      statusCode: 400,
      message: `Image size must be between 1 byte and ${MAX_IMAGE_BYTES / (1024 * 1024)} MB`
    });
  }

  const realType = detectRealFileType(input);
  if (!realType || !ALLOWED_IMAGE_TYPES.has(realType)) {
    throw createAppError({
      code: "BAD_REQUEST",
      statusCode: 400,
      message: "Uploaded file is not a valid JPEG, PNG, or WebP image"
    });
  }

  // sharp strips metadata (EXIF/GPS/camera info) unless keepMetadata() is explicitly called.
  const base = sharp(input).rotate();
  const meta = await base.metadata();

  const [thumbBuffer, webpBuffer, avifBuffer] = await Promise.all([
    sharp(input)
      .rotate()
      .resize(320, 320, { fit: "cover", withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer(),
    sharp(input)
      .rotate()
      .resize(1200, 1200, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer(),
    sharp(input)
      .rotate()
      .resize(1200, 1200, { fit: "inside", withoutEnlargement: true })
      .avif({ quality: 55 })
      .toBuffer()
  ]);

  return {
    originalMime: realType,
    thumbBuffer,
    webpBuffer,
    avifBuffer,
    width: meta.width ?? 0,
    height: meta.height ?? 0
  };
}
