import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { detectRealFileType } from "../lib/file-validation.js";
import { MAX_IMAGE_BYTES, processProductImage } from "./image-processor.js";

describe("file magic-byte validation and image processor", () => {
  it("detects real MIME types from magic bytes", () => {
    expect(detectRealFileType(Buffer.from("%PDF-1.7 sample pdf content"))).toBe("application/pdf");
    expect(detectRealFileType(Buffer.from("<html><script>alert(1)</script></html>"))).toBeNull();
    expect(detectRealFileType(Buffer.from("tiny"))).toBeNull();
  });

  it("processes a real PNG into thumb, WebP, and AVIF renditions and strips metadata", async () => {
    const rawPng = await sharp({
      create: {
        width: 800,
        height: 600,
        channels: 3,
        background: { r: 23, g: 107, b: 69 }
      }
    })
      .png()
      .toBuffer();

    expect(detectRealFileType(rawPng)).toBe("image/png");

    const processed = await processProductImage(rawPng);
    expect(processed.originalMime).toBe("image/png");
    expect(processed.width).toBe(800);
    expect(processed.height).toBe(600);
    expect(processed.thumbBuffer.length).toBeGreaterThan(0);
    expect(processed.webpBuffer.length).toBeGreaterThan(0);
    expect(processed.avifBuffer.length).toBeGreaterThan(0);

    const thumbMeta = await sharp(processed.thumbBuffer).metadata();
    expect(thumbMeta.format).toBe("webp");
    expect(thumbMeta.width).toBeLessThanOrEqual(320);
    expect(thumbMeta.exif).toBeUndefined();
  });

  it("rejects fake images and oversized buffers", async () => {
    const fakeJpeg = Buffer.from("not really an image file at all");
    await expect(processProductImage(fakeJpeg)).rejects.toThrow(/valid JPEG, PNG, or WebP/);

    const oversized = Buffer.alloc(MAX_IMAGE_BYTES + 1, 0);
    await expect(processProductImage(oversized)).rejects.toThrow(/size must be/);
  });
});
