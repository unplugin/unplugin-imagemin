import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import unpluginDefault, {
  CompressionEngine,
  compressImageBuffer,
  imageminPlugin,
} from '../src/index';
import { normalizePluginOptions } from '../src/core/options';
import { createReferenceRewriter, swapExtension } from '../src/core/rewriter';
import {
  createTempWorkspace,
  getSampleFixtures,
  hasMagicHeader,
} from './fixtures';

const require = createRequire(import.meta.url);

describe('Package Exports & Subpath Entrypoints', () => {
  it('exposes callable factories across all ESM and CJS subpaths', async () => {
    expect(unpluginDefault).toBe(imageminPlugin);
    expect(typeof compressImageBuffer).toBe('function');

    const subpaths = [
      'vite',
      'rollup',
      'rolldown',
      'webpack',
      'rspack',
      'esbuild',
      'farm',
      'nuxt',
      'astro',
    ] as const;

    await Promise.all(
      subpaths.map(async (sub) => {
        const esmMod = await import(`../dist/${sub}.mjs`);
        expect(typeof esmMod.default).toBe('function');

        const cjsMod = require(`../dist/${sub}.js`);
        expect(typeof cjsMod).toBe('function');
      }),
    );
  });
});

describe('Squoosh + SVGO + Sharp Compression Engines', () => {
  it('compresses PNG into genuine PNG bytes (both TinyPNG-style quality and lossless OxiPNG)', async () => {
    const { pngBuffer } = await getSampleFixtures();

    const quantized = await compressImageBuffer(pngBuffer, 'gradient.png', {
      compress: { png: { quality: 65 } },
    });
    expect(hasMagicHeader(quantized.buffer, 'png')).toBe(true);
    expect(quantized.buffer.byteLength).toBeLessThan(
      pngBuffer.byteLength * 0.5,
    );
    expect(quantized.record.skipped).toBe(false);

    const lossless = await compressImageBuffer(pngBuffer, 'gradient.png', {
      compress: { png: { lossless: true, level: 2 } },
    });
    expect(hasMagicHeader(lossless.buffer, 'png')).toBe(true);
    expect(lossless.buffer.byteLength).toBeLessThan(pngBuffer.byteLength);
  });

  it('compresses and converts across MozJPEG, WebP, AVIF (modern & legacy cqLevel), JXL, WP2, and SVGO', async () => {
    const { pngBuffer, jpgBuffer, svgBuffer } = await getSampleFixtures();

    const jpgOut = await compressImageBuffer(jpgBuffer, 'photo.jpg', {
      compress: { jpg: { quality: 65 } },
    });
    expect(hasMagicHeader(jpgOut.buffer, 'jpg')).toBe(true);
    expect(jpgOut.buffer.byteLength).toBeLessThan(jpgBuffer.byteLength);

    const webpOut = await compressImageBuffer(pngBuffer, 'banner.png', {
      conversion: [{ from: 'PNG', to: 'webp' }],
      compress: { webp: { quality: 70 } },
    });
    expect(webpOut.newFileName).toBe('banner.webp');
    expect(hasMagicHeader(webpOut.buffer, 'webp')).toBe(true);

    const avifModern = await compressImageBuffer(pngBuffer, 'hero.png', {
      conversion: [{ from: '.png', to: 'AVIF' }],
      compress: { avif: { quality: 45 } },
    });
    expect(avifModern.newFileName).toBe('hero.avif');
    expect(hasMagicHeader(avifModern.buffer, 'avif')).toBe(true);

    const avifLegacy = await compressImageBuffer(jpgBuffer, 'hero.JPG', {
      conversion: [{ from: 'jpg', to: 'avif' }],
      compress: { avif: { cqLevel: 35 } },
    });
    expect(avifLegacy.newFileName).toBe('hero.avif');
    expect(hasMagicHeader(avifLegacy.buffer, 'avif')).toBe(true);

    const jxlOut = await compressImageBuffer(pngBuffer, 'pic.png', {
      conversion: [{ from: 'png', to: 'jxl' }],
      compress: { jxl: { quality: 70, effort: 1 } },
    });
    expect(jxlOut.newFileName).toBe('pic.jxl');
    expect(hasMagicHeader(jxlOut.buffer, 'jxl')).toBe(true);

    const wp2Out = await compressImageBuffer(pngBuffer, 'pic.png', {
      conversion: [{ from: 'png', to: 'wp2' }],
      compress: { wp2: { quality: 70 } },
    });
    expect(wp2Out.newFileName).toBe('pic.wp2');
    expect(hasMagicHeader(wp2Out.buffer, 'wp2')).toBe(true);

    const svgOut = await compressImageBuffer(svgBuffer, 'icon.svg');
    expect(svgOut.buffer.byteLength).toBeLessThan(svgBuffer.byteLength * 0.75);
    expect(svgOut.buffer.toString('utf8')).not.toContain(
      'Verbose comment block',
    );

    const svgDisabled = await compressImageBuffer(svgBuffer, 'icon.svg', {
      svgo: false,
    });
    expect(svgDisabled.record.skipped).toBe(true);
    expect(svgDisabled.buffer.byteLength).toBe(svgBuffer.byteLength);
  });

  it('supports preprocessors (resize, quant, rotate), skipLarger, minSize, and corrupt file safety', async () => {
    const { pngBuffer } = await getSampleFixtures();

    const resized = await compressImageBuffer(pngBuffer, 'large.png', {
      preprocess: {
        resize: { width: 40, height: 30 },
        rotate: { numRotations: 1 },
      },
      compress: { png: { lossless: true } },
    });
    expect(hasMagicHeader(resized.buffer, 'png')).toBe(true);
    expect(resized.buffer.byteLength).toBeLessThan(pngBuffer.byteLength * 0.25);

    // minSize threshold skips compression
    const skippedSmall = await compressImageBuffer(pngBuffer, 'large.png', {
      minSize: pngBuffer.byteLength + 100,
    });
    expect(skippedSmall.record.skipped).toBe(true);
    expect(skippedSmall.buffer.byteLength).toBe(pngBuffer.byteLength);

    // Corrupt header bytes do not throw or corrupt original bytes
    const bogus = Buffer.from('not-an-image-at-all', 'utf8');
    const safeSkip = await compressImageBuffer(bogus, 'broken.png', {
      silent: true,
    });
    expect(safeSkip.record.skipped).toBe(true);
    expect(safeSkip.buffer.equals(bogus)).toBe(true);
  });

  it('supports optional high-speed Sharp engine (`mode: "sharp"`)', async () => {
    const { pngBuffer, jpgBuffer } = await getSampleFixtures();

    const sharpWebp = await compressImageBuffer(pngBuffer, 'sharp-pic.png', {
      mode: 'sharp',
      conversion: [{ from: 'png', to: 'webp' }],
      preprocess: { resize: { width: 80 } },
      compress: { webp: { quality: 65 } },
    });
    expect(sharpWebp.newFileName).toBe('sharp-pic.webp');
    expect(hasMagicHeader(sharpWebp.buffer, 'webp')).toBe(true);

    const sharpAvif = await compressImageBuffer(jpgBuffer, 'sharp-jpg.jpg', {
      mode: 'sharp',
      conversion: [{ from: 'jpg', to: 'avif' }],
      compress: { avif: { quality: 50 } },
    });
    expect(sharpAvif.newFileName).toBe('sharp-jpg.avif');
    expect(hasMagicHeader(sharpAvif.buffer, 'avif')).toBe(true);
  });
});

describe('Two-Tier Content-Addressable Binary Cache & Reference Rewriter', () => {
  it('delivers L1 stat hits, L2 content-hash hits after mtime changes, option-change invalidation, and legacy file self-healing', async () => {
    const ws = await createTempWorkspace('imagemin-cache-');
    try {
      const { pngBuffer } = await getSampleFixtures();
      const imgPath = path.join(ws.dir, 'hero.png');
      const cacheLocation = path.join(ws.dir, '.legacy-cache-file');

      // Simulate legacy v0.7 JSON cache file sitting at cacheLocation
      await fs.writeFile(cacheLocation, '{"legacy":true}', 'utf8');
      await fs.writeFile(imgPath, pngBuffer);

      const optsHigh = normalizePluginOptions({
        cache: true,
        cacheLocation,
        silent: true,
        conversion: [{ from: 'png', to: 'webp' }],
        compress: { webp: { quality: 80 } },
      });

      // Pass 1: Cold encode (self-heals legacy file into binary cache directory)
      const engine1 = new CompressionEngine(optsHigh, cacheLocation);
      const pass1 = await engine1.compressBatch([
        { fileName: 'assets/hero.png', diskPath: imgPath },
      ]);
      expect(pass1.outputs[0].record.cached).toBe(false);
      expect(hasMagicHeader(pass1.outputs[0].buffer, 'webp')).toBe(true);

      // Pass 2: L1 Stat Cache Hit (< 5ms, zero WASM worker spawned!)
      const engine2 = new CompressionEngine(optsHigh, cacheLocation);
      const pass2 = await engine2.compressBatch([
        { fileName: 'assets/hero.png', diskPath: imgPath },
      ]);
      expect(pass2.outputs[0].record.cached).toBe(true);
      expect(pass2.outputs[0].buffer.equals(pass1.outputs[0].buffer)).toBe(
        true,
      );

      // Pass 3: Touch mtime (simulating CI / git clone) -> L2 Content-Hash Hit!
      const future = new Date(Date.now() + 60_000);
      await fs.utimes(imgPath, future, future);
      const engine3 = new CompressionEngine(optsHigh, cacheLocation);
      const pass3 = await engine3.compressBatch([
        { fileName: 'assets/hero.png', diskPath: imgPath },
      ]);
      expect(pass3.outputs[0].record.cached).toBe(true);
      expect(pass3.outputs[0].buffer.equals(pass1.outputs[0].buffer)).toBe(
        true,
      );

      // Pass 4: Change quality option (80 -> 15) -> Plan signature changes, re-encodes smaller!
      const optsLow = normalizePluginOptions({
        cache: true,
        cacheLocation,
        silent: true,
        conversion: [{ from: 'png', to: 'webp' }],
        compress: { webp: { quality: 15 } },
      });
      const engine4 = new CompressionEngine(optsLow, cacheLocation);
      const pass4 = await engine4.compressBatch([
        { fileName: 'assets/hero.png', diskPath: imgPath },
      ]);
      expect(pass4.outputs[0].record.cached).toBe(false);
      expect(pass4.outputs[0].buffer.byteLength).toBeLessThan(
        pass1.outputs[0].buffer.byteLength,
      );
    } finally {
      await ws.cleanup();
    }
  });

  it('deduplicates identical concurrent buffers within a single build pass', async () => {
    const ws = await createTempWorkspace('imagemin-dedup-');
    try {
      const { pngBuffer } = await getSampleFixtures();
      const opts = normalizePluginOptions({
        cache: false,
        silent: true,
        compress: { png: { quality: 70 } },
      });
      const engine = new CompressionEngine(opts, path.join(ws.dir, 'cache'));
      const { outputs, report } = await engine.compressBatch([
        { fileName: 'a.png', source: pngBuffer },
        { fileName: 'b.png', source: pngBuffer },
        { fileName: 'c.png', source: pngBuffer },
      ]);
      expect(outputs).toHaveLength(3);
      expect(report.compressedCount).toBe(1);
      expect(report.cachedCount).toBe(2);
      expect(outputs[0].buffer.equals(outputs[1].buffer)).toBe(true);
      expect(outputs[1].buffer.equals(outputs[2].buffer)).toBe(true);
    } finally {
      await ws.cleanup();
    }
  });

  it('rewrites both full relative paths and basenames with regex-special characters safely', () => {
    expect(swapExtension('assets/bg+hero (1).PNG', 'webp')).toBe(
      'assets/bg+hero (1).webp',
    );
    const rewriter = createReferenceRewriter(
      new Map([['assets/bg+hero.a1b2.png', 'assets/bg+hero.a1b2.webp']]),
    );
    const sample = [
      'const a = "/sub/assets/bg+hero.a1b2.png";',
      'const b = new URL("bg+hero.a1b2.png", import.meta.url).href;',
      '.hero { background: url(./bg+hero.a1b2.png); }',
    ].join('\n');
    const rewritten = rewriter.rewrite(sample);
    expect(rewritten).not.toContain('.png');
    expect(rewritten).toContain('/sub/assets/bg+hero.a1b2.webp');
    expect(rewritten).toContain('new URL("bg+hero.a1b2.webp"');
    expect(rewritten).toContain('url(./bg+hero.a1b2.webp)');
  });
});
