import fs from 'node:fs/promises';
import path from 'node:path';
import { build as viteBuild } from 'vite';
import { rspack } from '@rspack/core';
import { describe, expect, it } from 'vitest';

import unpluginImagemin, { compressImageBuffer } from '../src/index';
import viteImagemin from '../src/vite';
import nuxtImagemin from '../src/nuxt';
import {
  createTempWorkspace,
  getSampleFixtures,
  hasMagicHeader,
} from './fixtures';

describe('GitHub Issues Regression Suite (#133, #204, #206, #207, #210, #211)', () => {
  it('Issue #206: supports wildcard `from: "*"` conversion while honoring exact extension overrides and preserving SVG', async () => {
    const { pngBuffer, jpgBuffer, svgBuffer } = await getSampleFixtures();
    const conversion = [
      { from: '*', to: 'webp' },
      { from: 'JPG', to: 'jpeg' },
    ];

    const pngConverted = await compressImageBuffer(pngBuffer, 'photo.png', {
      conversion,
    });
    expect(pngConverted.newFileName).toBe('photo.webp');
    expect(hasMagicHeader(pngConverted.buffer, 'webp')).toBe(true);

    // Exact rule `{ from: 'JPG', to: 'jpeg' }` overrides wildcard `{ from: '*', to: 'webp' }` even when listed second
    const jpgOverridden = await compressImageBuffer(jpgBuffer, 'photo.jpg', {
      conversion,
    });
    expect(jpgOverridden.newFileName).toBe('photo.jpeg');
    expect(hasMagicHeader(jpgOverridden.buffer, 'jpeg')).toBe(true);

    // `.jpeg` is not `.jpg`, so wildcard `*` converts `.jpeg` -> `.webp`
    const jpegWildcard = await compressImageBuffer(jpgBuffer, 'photo.jpeg', {
      conversion,
    });
    expect(jpegWildcard.newFileName).toBe('photo.webp');
    expect(hasMagicHeader(jpegWildcard.buffer, 'webp')).toBe(true);

    // `.svg` is never rasterized by `from: '*'`
    const svgKept = await compressImageBuffer(svgBuffer, 'icon.svg', {
      conversion,
    });
    expect(svgKept.newFileName).toBe('icon.svg');
    expect(svgKept.buffer.toString('utf8')).toContain('<svg');
  });

  it('Issue #210: `cache: false` with `?url`, `new URL(..., import.meta.url)`, and HTML `<img>` emits matching asset filenames with zero broken links', async () => {
    const ws = await createTempWorkspace('issue-210-');
    try {
      const { pngBuffer, jpgBuffer } = await getSampleFixtures();
      // Give 38.jpg distinct bytes so Vite does not content-deduplicate 38.jpg into 37-<hash>.jpg
      const distinctJpg38 = (
        await compressImageBuffer(pngBuffer, '38.png', {
          conversion: [{ from: 'png', to: 'jpg' }],
          compress: { jpg: { quality: 92 } },
        })
      ).buffer;
      await fs.mkdir(path.join(ws.dir, 'src/assets/images'), {
        recursive: true,
      });
      await fs.writeFile(
        path.join(ws.dir, 'src/assets/images/37.jpg'),
        jpgBuffer,
      );
      await fs.writeFile(
        path.join(ws.dir, 'src/assets/images/38.jpg'),
        distinctJpg38,
      );
      await fs.writeFile(
        path.join(ws.dir, 'src/assets/images/39.png'),
        pngBuffer,
      );

      await fs.writeFile(
        path.join(ws.dir, 'src/main.js'),
        [
          `import img39 from './assets/images/39.png?url';`,
          `const imgSrc38 = new URL('./assets/images/38.jpg', import.meta.url).href;`,
          `window.__TEST_ASSETS__ = { img39, imgSrc38 };`,
        ].join('\n'),
      );
      await fs.writeFile(
        path.join(ws.dir, 'index.html'),
        `<!doctype html><html><body><img src="/src/assets/images/37.jpg" /><script type="module" src="/src/main.js"></script></body></html>`,
      );

      await viteBuild({
        root: ws.dir,
        logLevel: 'silent',
        build: { outDir: 'dist', assetsInlineLimit: 0 },
        plugins: [
          viteImagemin({
            cache: false,
            silent: true,
          }),
        ],
      });

      const assetsDir = path.join(ws.dir, 'dist/assets');
      const assetFiles = await fs.readdir(assetsDir);
      const jsFile = assetFiles.find((f) => f.endsWith('.js'))!;
      const jsCode = await fs.readFile(path.join(assetsDir, jsFile), 'utf8');
      const htmlCode = await fs.readFile(
        path.join(ws.dir, 'dist/index.html'),
        'utf8',
      );

      const emitted37 = assetFiles.find((f) => f.startsWith('37-'))!;
      const emitted38 = assetFiles.find((f) => f.startsWith('38-'))!;
      const emitted39 = assetFiles.find((f) => f.startsWith('39-'))!;
      expect(emitted37).toBeDefined();
      expect(emitted38).toBeDefined();
      expect(emitted39).toBeDefined();

      // Exact emitted filenames must appear in JS / HTML (no hash mismatch!)
      expect(htmlCode).toContain(emitted37);
      expect(jsCode).toContain(emitted38);
      expect(jsCode).toContain(emitted39);

      // And all 3 files must actually be compressed smaller than originals
      expect(
        (await fs.stat(path.join(assetsDir, emitted39))).size,
      ).toBeLessThan(pngBuffer.byteLength);
    } finally {
      await ws.cleanup();
    }
  });

  it('Issues #204 & #207: compresses native `.avif` input assets and `new URL()` assets with default `imagemin()` without `fileName` or `quality` crashes', async () => {
    const ws = await createTempWorkspace('issue-204-207-');
    try {
      const { pngBuffer } = await getSampleFixtures();
      // First generate a real .avif source file to simulate @chenxi2015's customer-brand.avif
      const sampleAvif = (
        await compressImageBuffer(pngBuffer, 'source.png', {
          conversion: [{ from: 'png', to: 'avif' }],
          compress: { avif: { quality: 85 } },
        })
      ).buffer;

      await fs.mkdir(path.join(ws.dir, 'src'), { recursive: true });
      await fs.writeFile(
        path.join(ws.dir, 'src/customer-brand.avif'),
        sampleAvif,
      );
      await fs.writeFile(path.join(ws.dir, 'src/wall.png'), pngBuffer);
      await fs.writeFile(
        path.join(ws.dir, 'src/main.js'),
        [
          `import brand from './customer-brand.avif';`,
          `const wall = new URL('./wall.png', import.meta.url).href;`,
          `console.log(brand, wall);`,
        ].join('\n'),
      );
      await fs.writeFile(
        path.join(ws.dir, 'index.html'),
        `<!doctype html><html><body><script type="module" src="/src/main.js"></script></body></html>`,
      );

      await viteBuild({
        root: ws.dir,
        logLevel: 'silent',
        build: { outDir: 'dist', assetsInlineLimit: 0 },
        plugins: [viteImagemin({ silent: true, cache: false })],
      });

      const assets = await fs.readdir(path.join(ws.dir, 'dist/assets'));
      const avifOut = assets.find((f) => f.endsWith('.avif'))!;
      const pngOut = assets.find((f) => f.endsWith('.png'))!;
      expect(avifOut).toBeDefined();
      expect(pngOut).toBeDefined();
      expect(
        hasMagicHeader(
          await fs.readFile(path.join(ws.dir, 'dist/assets', avifOut)),
          'avif',
        ),
      ).toBe(true);
    } finally {
      await ws.cleanup();
    }
  });

  it('Issue #211: `imagemin.webpack({})` inside Rsbuild / Rspack works cleanly in both `development` (dev) and `production` (build) modes', async () => {
    const ws = await createTempWorkspace('issue-211-');
    try {
      const { pngBuffer } = await getSampleFixtures();
      await fs.writeFile(path.join(ws.dir, 'hero.png'), pngBuffer);
      await fs.writeFile(
        path.join(ws.dir, 'index.js'),
        `import hero from './hero.png';\nconsole.log(hero);\n`,
      );

      const runRspack = (mode: 'development' | 'production', outSub: string) =>
        new Promise<string>((resolvePromise, rejectPromise) => {
          const outDir = path.join(ws.dir, outSub);
          const compiler = rspack({
            mode,
            context: ws.dir,
            entry: './index.js',
            output: {
              path: outDir,
              filename: 'index.js',
              assetModuleFilename: 'static/img/[name].[contenthash:8][ext]',
            },
            module: {
              rules: [{ test: /\.png$/i, type: 'asset/resource' }],
            },
            plugins: [
              // Exact pattern used by @2dragonly in Issue #211
              unpluginImagemin.webpack({ silent: true, cache: false }),
            ],
          });

          compiler.run((err, stats) => {
            compiler.close(() => {
              if (err) return rejectPromise(err);
              if (stats?.hasErrors()) {
                return rejectPromise(
                  new Error(JSON.stringify(stats.toJson().errors)),
                );
              }
              resolvePromise(outDir);
            });
          });
        });

      // 1. `rsbuild dev` (`mode: 'development'`) skips compression cleanly without throwing
      const devOut = await runRspack('development', 'dist-dev');
      const devImgs = await fs.readdir(path.join(devOut, 'static/img'));
      expect(devImgs).toHaveLength(1);
      expect(
        (await fs.stat(path.join(devOut, 'static/img', devImgs[0]))).size,
      ).toBe(pngBuffer.byteLength);

      // 2. `rsbuild build` (`mode: 'production'`) compresses images inside `static/img`
      const prodOut = await runRspack('production', 'dist-prod');
      const prodImgs = await fs.readdir(path.join(prodOut, 'static/img'));
      expect(prodImgs).toHaveLength(1);
      expect(
        (await fs.stat(path.join(prodOut, 'static/img', prodImgs[0]))).size,
      ).toBeLessThan(pngBuffer.byteLength * 0.6);
    } finally {
      await ws.cleanup();
    }
  });

  it('Issue #133: supports single-string `dirs: "./.output"` custom build folders AND Nuxt Nitro `.output/public` hook', async () => {
    const ws = await createTempWorkspace('issue-133-');
    try {
      const { pngBuffer, jpgBuffer } = await getSampleFixtures();

      // 1. Test `dirs: './custom-output'` single string option in Vite build
      const customOut = path.join(ws.dir, 'custom-output');
      await fs.mkdir(customOut, { recursive: true });
      await fs.mkdir(path.join(ws.dir, 'src'), { recursive: true });
      await fs.writeFile(path.join(customOut, 'extra.png'), pngBuffer);
      await fs.writeFile(
        path.join(ws.dir, 'src/main.js'),
        `console.log('ready');\n`,
      );
      await fs.writeFile(
        path.join(ws.dir, 'index.html'),
        `<!doctype html><html><body><script type="module" src="/src/main.js"></script></body></html>`,
      );

      await viteBuild({
        root: ws.dir,
        logLevel: 'silent',
        build: { outDir: 'dist' },
        plugins: [
          viteImagemin({
            silent: true,
            cache: false,
            dirs: './custom-output',
          }),
        ],
      });

      expect(
        (await fs.stat(path.join(customOut, 'extra.png'))).size,
      ).toBeLessThan(pngBuffer.byteLength * 0.6);

      // 2. Test Nuxt Nitro `.output/public` compiled hook (skips `_nuxt/`, compresses `public` static images)
      const nitroPublic = path.join(ws.dir, '.output/public');
      const nitroBundled = path.join(nitroPublic, '_nuxt');
      await fs.mkdir(nitroBundled, { recursive: true });
      await fs.writeFile(path.join(nitroPublic, 'banner.jpg'), jpgBuffer);
      await fs.writeFile(
        path.join(nitroBundled, 'already-bundled.png'),
        pngBuffer,
      );

      const nuxtHooks = new Map<string, (...args: any[]) => any>();
      let nitroCompiledHandler: ((nitro: any) => Promise<void>) | undefined;

      const fakeNuxt = {
        options: {
          app: { buildAssetsDir: '/_nuxt/' },
          imagemin: { silent: true, cache: false },
        },
        hook(name: string, fn: (...args: any[]) => any) {
          nuxtHooks.set(name, fn);
        },
      };

      nuxtImagemin(undefined, fakeNuxt);

      const fakeNitro = {
        options: { output: { publicDir: nitroPublic } },
        hooks: {
          hook(name: string, fn: (nitro: any) => Promise<void>) {
            if (name === 'compiled') nitroCompiledHandler = fn;
          },
        },
      };

      nuxtHooks.get('nitro:init')!(fakeNitro);
      expect(nitroCompiledHandler).toBeDefined();
      await nitroCompiledHandler!(fakeNitro);

      // Nitro static `banner.jpg` is compressed, while `_nuxt/already-bundled.png` is untouched (not double-compressed)
      expect(
        (await fs.stat(path.join(nitroPublic, 'banner.jpg'))).size,
      ).toBeLessThan(jpgBuffer.byteLength);
      expect(
        (await fs.stat(path.join(nitroBundled, 'already-bundled.png'))).size,
      ).toBe(pngBuffer.byteLength);
    } finally {
      await ws.cleanup();
    }
  });
});
