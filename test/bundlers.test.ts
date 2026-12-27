import { Buffer } from 'node:buffer';
import fs from 'node:fs/promises';
import path from 'node:path';
import { build as viteBuild } from 'vite';
import { rollup } from 'rollup';
import { rolldown } from 'rolldown';
import webpack from 'webpack';
import { rspack } from '@rspack/core';
import * as esbuild from 'esbuild';
import { describe, expect, it } from 'vitest';

import viteImagemin from '../src/vite';
import rollupImagemin from '../src/rollup';
import rolldownImagemin from '../src/rolldown';
import webpackImagemin from '../src/webpack';
import rspackImagemin from '../src/rspack';
import esbuildImagemin from '../src/esbuild';
import farmImagemin from '../src/farm';
import nuxtImagemin from '../src/nuxt';
import astroImagemin from '../src/astro';
import type { CompressionReport } from '../src/types';
import {
  createTempWorkspace,
  getSampleFixtures,
  hasMagicHeader,
} from './fixtures';

async function listFilesRecursive(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (e) => {
      const full = path.join(dir, e.name);
      return e.isDirectory() ? listFilesRecursive(full) : [full];
    }),
  );
  return nested.flat();
}

describe('Multi-Bundler Integration Suite', () => {
  it('Vite 8 (Rolldown + Environment API): compresses & converts JS imports, new URL(), CSS url(), HTML <img>, manifest, and publicDir', async () => {
    const ws = await createTempWorkspace('imagemin-vite8-');
    try {
      const { pngBuffer, jpgBuffer, svgString } = await getSampleFixtures();
      await fs.mkdir(path.join(ws.dir, 'src/assets'), { recursive: true });
      await fs.mkdir(path.join(ws.dir, 'public'), { recursive: true });

      await fs.writeFile(path.join(ws.dir, 'src/assets/logo.png'), pngBuffer);
      await fs.writeFile(path.join(ws.dir, 'src/assets/photo.JPG'), jpgBuffer);
      await fs.writeFile(path.join(ws.dir, 'src/assets/vector.svg'), svgString);
      await fs.writeFile(
        path.join(ws.dir, 'public/public-banner.jpg'),
        jpgBuffer,
      );
      await fs.writeFile(
        path.join(ws.dir, 'public/public-icon.svg'),
        svgString,
      );

      await fs.writeFile(
        path.join(ws.dir, 'src/style.css'),
        `.bg { background-image: url('./assets/logo.png'); }\n`,
      );
      await fs.writeFile(
        path.join(ws.dir, 'src/main.js'),
        [
          `import './style.css';`,
          `import logoUrl from './assets/logo.png';`,
          `import svgRaw from './assets/vector.svg?raw';`,
          `import svgUrl from './assets/vector.svg';`,
          `const dynamicPhoto = new URL('./assets/photo.JPG', import.meta.url).href;`,
          `console.log(logoUrl, dynamicPhoto, svgUrl, svgRaw);`,
        ].join('\n'),
      );
      await fs.writeFile(
        path.join(ws.dir, 'index.html'),
        `<!doctype html><html><body><img src="./src/assets/photo.JPG" /><script type="module" src="/src/main.js"></script></body></html>`,
      );

      const reports: CompressionReport[] = [];

      await viteBuild({
        root: ws.dir,
        base: './',
        logLevel: 'silent',
        build: {
          outDir: 'dist',
          assetsInlineLimit: 0,
          manifest: true,
        },
        plugins: [
          viteImagemin({
            silent: true,
            cache: true,
            cacheLocation: path.join(ws.dir, '.cache'),
            conversion: [
              { from: 'png', to: 'webp' },
              { from: 'JPG', to: 'avif' },
            ],
            onComplete(report) {
              reports.push(report);
            },
          }),
        ],
      });

      const distDir = path.join(ws.dir, 'dist');
      const allDistRel = (await listFilesRecursive(distDir)).map((f) =>
        path.relative(distDir, f).replace(/\\/g, '/'),
      );

      // PNG & JPG in assets/ must be converted to .webp & .avif (zero leftover .png / .JPG in assets/)
      const assetFiles = allDistRel.filter((f) => f.startsWith('assets/'));
      expect(assetFiles.some((f) => f.endsWith('.webp'))).toBe(true);
      expect(assetFiles.some((f) => f.endsWith('.avif'))).toBe(true);
      expect(assetFiles.some((f) => f.endsWith('.svg'))).toBe(true);
      expect(assetFiles.some((f) => /\.(png|jpg|jpeg)$/i.test(f))).toBe(false);

      // Verify converted binary headers are authentic WebP and AVIF
      const webpRel = assetFiles.find((f) => f.endsWith('.webp'))!;
      const avifRel = assetFiles.find((f) => f.endsWith('.avif'))!;
      expect(
        hasMagicHeader(await fs.readFile(path.join(distDir, webpRel)), 'webp'),
      ).toBe(true);
      expect(
        hasMagicHeader(await fs.readFile(path.join(distDir, avifRel)), 'avif'),
      ).toBe(true);

      // Verify JS, CSS, index.html, and manifest.json references were all updated cleanly
      const jsRel = assetFiles.find((f) => f.endsWith('.js'))!;
      const cssRel = assetFiles.find((f) => f.endsWith('.css'))!;
      const jsCode = await fs.readFile(path.join(distDir, jsRel), 'utf8');
      const cssCode = await fs.readFile(path.join(distDir, cssRel), 'utf8');
      const htmlCode = await fs.readFile(
        path.join(distDir, 'index.html'),
        'utf8',
      );
      const manifestCode = await fs.readFile(
        path.join(distDir, '.vite/manifest.json'),
        'utf8',
      );

      expect(jsCode).toContain(path.basename(webpRel));
      expect(jsCode).toContain(path.basename(avifRel));
      // `?raw` SVG import remained untouched as raw markup in JS
      expect(jsCode).toContain('Verbose comment block');

      expect(cssCode).toContain(path.basename(webpRel));
      expect(cssCode).not.toContain('.png');

      expect(htmlCode).toContain(path.basename(avifRel));
      expect(htmlCode).not.toContain('.JPG');

      expect(manifestCode).toContain(webpRel);
      expect(manifestCode).toContain(avifRel);

      // Verify publicDir images were also converted/compressed
      expect(allDistRel).toContain('public-banner.avif');
      expect(allDistRel).not.toContain('public-banner.jpg');
      const publicSvg = await fs.readFile(
        path.join(distDir, 'public-icon.svg'),
        'utf8',
      );
      expect(publicSvg).not.toContain('Verbose comment block');
      expect(reports.length).toBeGreaterThanOrEqual(2);
    } finally {
      await ws.cleanup();
    }
  });

  it('Vite 8: supports `keepOriginal: true` alongside converted assets and handles SSR builds cleanly', async () => {
    const ws = await createTempWorkspace('imagemin-vite8-keep-ssr-');
    try {
      const { pngBuffer } = await getSampleFixtures();
      await fs.mkdir(path.join(ws.dir, 'src'), { recursive: true });
      await fs.writeFile(path.join(ws.dir, 'src/hero.png'), pngBuffer);
      await fs.writeFile(
        path.join(ws.dir, 'src/entry.js'),
        `import hero from './hero.png';\nexport default hero;\n`,
      );
      await fs.writeFile(
        path.join(ws.dir, 'index.html'),
        `<!doctype html><html><body><script type="module" src="/src/entry.js"></script></body></html>`,
      );

      await viteBuild({
        root: ws.dir,
        logLevel: 'silent',
        build: {
          outDir: 'dist-client',
          assetsInlineLimit: 0,
        },
        plugins: [
          viteImagemin({
            silent: true,
            cache: false,
            keepOriginal: true,
            conversion: [{ from: 'png', to: 'webp' }],
          }),
        ],
      });

      const clientAssets = await fs.readdir(
        path.join(ws.dir, 'dist-client/assets'),
      );
      expect(clientAssets.some((f) => f.endsWith('.png'))).toBe(true);
      expect(clientAssets.some((f) => f.endsWith('.webp'))).toBe(true);

      // SSR build completes cleanly under Vite 8 Environment API
      await viteBuild({
        root: ws.dir,
        logLevel: 'silent',
        build: {
          ssr: 'src/entry.js',
          outDir: 'dist-ssr',
        },
        plugins: [
          viteImagemin({
            silent: true,
            cache: false,
            conversion: [{ from: 'png', to: 'webp' }],
          }),
        ],
      });

      const ssrFiles = await fs.readdir(path.join(ws.dir, 'dist-ssr'));
      expect(ssrFiles.some((f) => f.startsWith('entry.'))).toBe(true);
    } finally {
      await ws.cleanup();
    }
  });

  it('Rollup 4: compresses and converts emitted assets and rewrites chunk references', async () => {
    const ws = await createTempWorkspace('imagemin-rollup4-');
    try {
      const { pngBuffer, svgBuffer } = await getSampleFixtures();
      const entryPath = path.join(ws.dir, 'entry.js');
      await fs.writeFile(entryPath, 'export const ready = true;\n');

      const bundle = await rollup({
        input: entryPath,
        plugins: [
          {
            name: 'emit-test-assets',
            buildStart() {
              this.emitFile({
                type: 'asset',
                name: 'card.png',
                source: pngBuffer,
              });
              this.emitFile({
                type: 'asset',
                name: 'badge.svg',
                source: svgBuffer,
              });
              this.emitFile({
                type: 'asset',
                fileName: 'styles.css',
                source: '.card { background: url(assets/card.png); }',
              });
            },
            transform(code) {
              return `${code}\nexport const cardImg = "assets/card.png";\n`;
            },
          },
          rollupImagemin({
            silent: true,
            cache: false,
            conversion: [{ from: 'png', to: 'webp' }],
          }),
        ],
      });

      const { output } = await bundle.generate({
        dir: path.join(ws.dir, 'dist'),
        assetFileNames: 'assets/[name][extname]',
      });
      await bundle.close();

      const webpAsset = output.find(
        (o) => o.type === 'asset' && o.fileName === 'assets/card.webp',
      );
      expect(webpAsset).toBeDefined();
      expect(
        hasMagicHeader((webpAsset as any).source as Uint8Array, 'webp'),
      ).toBe(true);

      const svgAsset = output.find(
        (o) => o.type === 'asset' && o.fileName === 'assets/badge.svg',
      );
      expect(String((svgAsset as any).source)).not.toContain(
        'Verbose comment block',
      );

      const mainChunk = output.find((o) => o.type === 'chunk')!;
      expect(mainChunk.code).toContain('assets/card.webp');
      expect(mainChunk.code).not.toContain('assets/card.png');

      const cssAsset = output.find(
        (o) => o.type === 'asset' && o.fileName === 'styles.css',
      )!;
      expect(String((cssAsset as any).source)).toContain('assets/card.webp');
    } finally {
      await ws.cleanup();
    }
  });

  it('Rolldown (Native Rust): compresses and converts emitted assets cleanly', async () => {
    const ws = await createTempWorkspace('imagemin-rolldown-');
    try {
      const { pngBuffer } = await getSampleFixtures();
      const entryPath = path.join(ws.dir, 'entry.js');
      await fs.writeFile(
        entryPath,
        'export const assetPath = "assets/hero.png";\n',
      );

      const build = await rolldown({
        input: entryPath,
        plugins: [
          {
            name: 'emit-rolldown-asset',
            generateBundle() {
              this.emitFile({
                type: 'asset',
                fileName: 'assets/hero.png',
                source: pngBuffer,
              });
            },
          },
          rolldownImagemin({
            silent: true,
            cache: false,
            conversion: [{ from: 'png', to: 'webp' }],
          }),
        ],
      });

      const { output } = await build.generate({ format: 'esm' });
      await build.close();

      const webpAsset = output.find(
        (o) => o.type === 'asset' && o.fileName === 'assets/hero.webp',
      );
      expect(webpAsset).toBeDefined();
      expect(
        hasMagicHeader((webpAsset as any).source as Uint8Array, 'webp'),
      ).toBe(true);

      const chunk = output.find((o) => o.type === 'chunk')!;
      expect(chunk.code).toContain('assets/hero.webp');
    } finally {
      await ws.cleanup();
    }
  });

  it('Webpack 5: compresses and converts asset/resource modules and rewrites bundle references', async () => {
    const ws = await createTempWorkspace('imagemin-webpack5-');
    try {
      const { pngBuffer, svgBuffer } = await getSampleFixtures();
      await fs.writeFile(path.join(ws.dir, 'pic.png'), pngBuffer);
      await fs.writeFile(path.join(ws.dir, 'icon.svg'), svgBuffer);
      await fs.writeFile(
        path.join(ws.dir, 'index.js'),
        `import pic from './pic.png';\nimport icon from './icon.svg';\nconsole.log(pic, icon);\n`,
      );

      const outDir = path.join(ws.dir, 'dist');

      await new Promise<void>((resolvePromise, rejectPromise) => {
        const compiler = webpack({
          mode: 'production',
          context: ws.dir,
          entry: './index.js',
          output: {
            path: outDir,
            filename: 'bundle.js',
            assetModuleFilename: 'img/[name].[contenthash:6][ext]',
          },
          module: {
            rules: [
              {
                test: /\.(png|svg)$/i,
                type: 'asset/resource',
              },
            ],
          },
          plugins: [
            webpackImagemin({
              silent: true,
              cache: false,
              conversion: [{ from: 'png', to: 'webp' }],
            }),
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
            resolvePromise();
          });
        });
      });

      const imgFiles = await fs.readdir(path.join(outDir, 'img'));
      const webpFile = imgFiles.find((f) => f.endsWith('.webp'))!;
      const svgFile = imgFiles.find((f) => f.endsWith('.svg'))!;
      expect(webpFile).toBeDefined();
      expect(imgFiles.some((f) => f.endsWith('.png'))).toBe(false);
      expect(
        hasMagicHeader(
          await fs.readFile(path.join(outDir, 'img', webpFile)),
          'webp',
        ),
      ).toBe(true);

      const svgText = await fs.readFile(
        path.join(outDir, 'img', svgFile),
        'utf8',
      );
      expect(svgText).not.toContain('Verbose comment block');

      const bundleCode = await fs.readFile(
        path.join(outDir, 'bundle.js'),
        'utf8',
      );
      expect(bundleCode).toContain(webpFile);
      expect(bundleCode).not.toContain('.png');
    } finally {
      await ws.cleanup();
    }
  });

  it('Rspack: compresses and converts asset/resource modules natively in Rust compilation pipeline', async () => {
    const ws = await createTempWorkspace('imagemin-rspack-');
    try {
      const { pngBuffer, jpgBuffer } = await getSampleFixtures();
      await fs.writeFile(path.join(ws.dir, 'cover.png'), pngBuffer);
      await fs.writeFile(path.join(ws.dir, 'avatar.jpg'), jpgBuffer);
      await fs.writeFile(
        path.join(ws.dir, 'index.js'),
        `import cover from './cover.png';\nimport avatar from './avatar.jpg';\nconsole.log(cover, avatar);\n`,
      );

      const outDir = path.join(ws.dir, 'dist');

      await new Promise<void>((resolvePromise, rejectPromise) => {
        const compiler = rspack({
          mode: 'production',
          context: ws.dir,
          entry: './index.js',
          output: {
            path: outDir,
            filename: 'bundle.js',
            assetModuleFilename: 'media/[name].[contenthash:6][ext]',
          },
          module: {
            rules: [
              {
                test: /\.(png|jpe?g)$/i,
                type: 'asset/resource',
              },
            ],
          },
          plugins: [
            rspackImagemin({
              silent: true,
              cache: false,
              conversion: [
                { from: 'png', to: 'webp' },
                { from: 'jpg', to: 'avif' },
              ],
            }),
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
            resolvePromise();
          });
        });
      });

      const mediaFiles = await fs.readdir(path.join(outDir, 'media'));
      const webpFile = mediaFiles.find((f) => f.endsWith('.webp'))!;
      const avifFile = mediaFiles.find((f) => f.endsWith('.avif'))!;
      expect(webpFile).toBeDefined();
      expect(avifFile).toBeDefined();
      expect(
        hasMagicHeader(
          await fs.readFile(path.join(outDir, 'media', webpFile)),
          'webp',
        ),
      ).toBe(true);
      expect(
        hasMagicHeader(
          await fs.readFile(path.join(outDir, 'media', avifFile)),
          'avif',
        ),
      ).toBe(true);

      const bundleCode = await fs.readFile(
        path.join(outDir, 'bundle.js'),
        'utf8',
      );
      expect(bundleCode).toContain(webpFile);
      expect(bundleCode).toContain(avifFile);
    } finally {
      await ws.cleanup();
    }
  });

  it('Esbuild: supports both in-memory (`write: false`) and on-disk (`write: true`) compression & conversion', async () => {
    const ws = await createTempWorkspace('imagemin-esbuild-');
    try {
      const { pngBuffer, svgBuffer } = await getSampleFixtures();
      await fs.writeFile(path.join(ws.dir, 'hero.png'), pngBuffer);
      await fs.writeFile(path.join(ws.dir, 'mark.svg'), svgBuffer);
      await fs.writeFile(
        path.join(ws.dir, 'app.js'),
        `import hero from './hero.png';\nimport mark from './mark.svg';\nconsole.log(hero, mark);\n`,
      );

      // 1) In-memory write: false
      const memOutDir = path.join(ws.dir, 'out-mem');
      const memRes = await esbuild.build({
        absWorkingDir: ws.dir,
        entryPoints: ['app.js'],
        bundle: true,
        outdir: memOutDir,
        write: false,
        loader: { '.png': 'file', '.svg': 'file' },
        plugins: [
          esbuildImagemin({
            silent: true,
            cache: false,
            conversion: [{ from: 'png', to: 'webp' }],
          }),
        ],
      });

      const webpMem = memRes.outputFiles.find((f) => f.path.endsWith('.webp'))!;
      const jsMem = memRes.outputFiles.find((f) => f.path.endsWith('.js'))!;
      expect(webpMem).toBeDefined();
      expect(hasMagicHeader(webpMem.contents, 'webp')).toBe(true);
      expect(Buffer.from(jsMem.contents).toString('utf8')).toContain(
        path.basename(webpMem.path),
      );

      // 2) On-disk write: true
      const diskOutDir = path.join(ws.dir, 'out-disk');
      await esbuild.build({
        absWorkingDir: ws.dir,
        entryPoints: ['app.js'],
        bundle: true,
        outdir: diskOutDir,
        write: true,
        loader: { '.png': 'file', '.svg': 'file' },
        plugins: [
          esbuildImagemin({
            silent: true,
            cache: false,
            conversion: [{ from: 'png', to: 'webp' }],
          }),
        ],
      });

      const diskFiles = await fs.readdir(diskOutDir);
      const webpDisk = diskFiles.find((f) => f.endsWith('.webp'))!;
      expect(webpDisk).toBeDefined();
      expect(diskFiles.some((f) => f.endsWith('.png'))).toBe(false);
      const diskJs = await fs.readFile(path.join(diskOutDir, 'app.js'), 'utf8');
      expect(diskJs).toContain(webpDisk);
    } finally {
      await ws.cleanup();
    }
  });

  it('Farm, Nuxt, and Astro adapters: transform Farm resourcesMap and register Nuxt & Astro hooks cleanly', async () => {
    const { pngBuffer } = await getSampleFixtures();

    // Farm finalizeResources hook verification
    const farmPlugin = farmImagemin({
      silent: true,
      cache: false,
      conversion: [{ from: 'png', to: 'webp' }],
    }) as any;

    const resourcesMap: Record<string, any> = {
      'logo.1234.png': {
        name: 'logo.1234.png',
        bytes: Array.from(pngBuffer),
        emitted: false,
        resourceType: 'png',
        origin: { type: 'Module', value: 'logo.png' },
      },
      'index.js': {
        name: 'index.js',
        bytes: Array.from(Buffer.from('const img = "/logo.1234.png";', 'utf8')),
        emitted: false,
        resourceType: 'js',
        origin: { type: 'ResourcePot', value: 'index' },
      },
    };

    const updatedMap = await farmPlugin.finalizeResources.executor({
      resourcesMap,
      config: { root: process.cwd() },
    });

    expect(updatedMap['logo.1234.png']).toBeUndefined();
    expect(updatedMap['logo.1234.webp']).toBeDefined();
    expect(
      hasMagicHeader(Buffer.from(updatedMap['logo.1234.webp'].bytes), 'webp'),
    ).toBe(true);
    expect(
      Buffer.from(updatedMap['index.js'].bytes).toString('utf8'),
    ).toContain('logo.1234.webp');

    // Nuxt module verification
    const hooks = new Map<string, (...args: any[]) => void>();
    const fakeNuxt = {
      options: { imagemin: { cache: true } },
      hook(name: string, fn: (...args: any[]) => void) {
        hooks.set(name, fn);
      },
    };
    nuxtImagemin({ silent: true }, fakeNuxt);
    expect(nuxtImagemin.meta.configKey).toBe('imagemin');
    const viteCfg: { plugins: any[] } = { plugins: [] };
    hooks.get('vite:extendConfig')!(viteCfg);
    expect(viteCfg.plugins).toHaveLength(1);
    expect(viteCfg.plugins[0].name).toBe('unplugin-imagemin');

    // Astro integration verification
    let astroViteConfig: any = null;
    const astroIntegration = astroImagemin({ silent: true });
    expect(astroIntegration.name).toBe('unplugin-imagemin');
    astroIntegration.hooks['astro:config:setup']({
      updateConfig(cfg) {
        astroViteConfig = cfg;
      },
    });
    expect(astroViteConfig.vite.plugins[0].name).toBe('unplugin-imagemin');
  });
});
