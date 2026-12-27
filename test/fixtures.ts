import { Buffer } from 'node:buffer';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';

export interface SampleFixtures {
  pngBuffer: Buffer;
  jpgBuffer: Buffer;
  webpBuffer: Buffer;
  svgString: string;
  svgBuffer: Buffer;
}

let cachedFixturesPromise: Promise<SampleFixtures> | null = null;

/**
 * Generates deterministic, uncompressed/high-bitrate 160x120 RGBA gradient images
 * and verbose SVG markup so real compression & conversion ratios are reliably >40%.
 */
export function getSampleFixtures(): Promise<SampleFixtures> {
  if (!cachedFixturesPromise) {
    cachedFixturesPromise = (async () => {
      const width = 160;
      const height = 120;
      const rawRgba = Buffer.alloc(width * height * 4);

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const idx = (y * width + x) * 4;
          rawRgba[idx] = (x * 255) / width;
          rawRgba[idx + 1] = (y * 255) / height;
          rawRgba[idx + 2] = ((x + y) * 127) % 256;
          rawRgba[idx + 3] = 255;
        }
      }

      // Level 0 uncompressed PNG & quality 100 JPEG/WebP give realistic unoptimized source files (>8 KB so Vite never inlines them as <4 KB data URIs)
      const pngBuffer = await sharp(rawRgba, {
        raw: { width, height, channels: 4 },
      })
        .png({ compressionLevel: 0, palette: false })
        .toBuffer();

      const jpgBuffer = await sharp(rawRgba, {
        raw: { width, height, channels: 4 },
      })
        .jpeg({ quality: 100, chromaSubsampling: '4:4:4' })
        .toBuffer();

      const webpBuffer = await sharp(rawRgba, {
        raw: { width, height, channels: 4 },
      })
        .webp({ lossless: true, quality: 100 })
        .toBuffer();

      const repeatedGroups = Array.from(
        { length: 25 },
        (_, i) =>
          `  <!-- Verbose comment block #${i} that SVGO will strip cleanly -->\n` +
          `  <g id="group_${i}" fill="#42b883" stroke="none">\n` +
          `    <rect x="${i * 4}" y="${
            i * 2
          }" width="40.0000" height="40.0000" rx="4.000" />\n` +
          `  </g>`,
      ).join('\n');

      const svgString = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">',
        '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="200px" height="200px" viewBox="0 0 200 200">',
        '  <metadata>Generated test fixture metadata</metadata>',
        '  <defs></defs>',
        repeatedGroups,
        '</svg>',
      ].join('\n');

      return {
        pngBuffer,
        jpgBuffer,
        webpBuffer,
        svgString,
        svgBuffer: Buffer.from(svgString, 'utf8'),
      };
    })();
  }
  return cachedFixturesPromise;
}

export async function createTempWorkspace(prefix = 'unplugin-imagemin-test-') {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  return {
    dir,
    async cleanup() {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    },
  };
}

export function hasMagicHeader(
  buf: Buffer | Uint8Array,
  format: string,
): boolean {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  switch (format) {
    case 'png':
      return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
    case 'jpg':
    case 'jpeg':
      return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case 'webp':
      return (
        b.subarray(0, 4).toString('ascii') === 'RIFF' &&
        b.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    case 'avif':
      return b.subarray(4, 8).toString('ascii') === 'ftyp';
    case 'jxl':
      return (
        (b[0] === 0xff && b[1] === 0x0a) ||
        b.subarray(4, 8).toString('ascii') === 'JXL '
      );
    case 'wp2':
      return b[0] === 0xf4 && b[1] === 0xff && b[2] === 0x6f;
    default:
      return b.byteLength > 0;
  }
}
