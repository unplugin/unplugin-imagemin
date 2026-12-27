# 📦 unplugin-imagemin

[![NPM version](https://img.shields.io/npm/v/unplugin-imagemin?color=a1b858&label=)](https://www.npmjs.com/package/unplugin-imagemin)

High-performance universal build-time image compression and format conversion plugin powered by [`squoosh-next`](https://github.com/ErKeLost/squoosh-node-latest) (pure WebAssembly), [`svgo`](https://github.com/svg/svgo), and optional [`sharp`](https://sharp.pixelplumbing.com/) (`libvips` C/SIMD).

Built on [`unplugin` v3](https://github.com/unjs/unplugin) with first-class support for **Vite (5 / 6 / 7 / 8 + Rolldown + Environment API)**, **Rollup 4**, **Rolldown**, **Webpack 5**, **Rspack / Rsbuild**, **Esbuild**, **Farm**, **Nuxt 3 / 4**, and **Astro**.

## ✨ Highlights

- **Universal Bundler Pipeline**: Works across Vite (Rollup & Rolldown), Rollup, Rolldown, Webpack, Rspack / Rsbuild, Esbuild, Farm, Nuxt, and Astro without hijacking native asset loaders (`?raw`, `?inline`, `?url`, `assetsInlineLimit`, `new URL(..., import.meta.url)`, CSS `url()`, HTML `<img>`, and `manifest.json` all work natively).
- **Dual Engine (`squoosh` + optional `sharp`)**:
  - `mode: 'squoosh'` (default): Zero native binary dependencies — pure WebAssembly (`MozJPEG`, `OxiPNG`, `ImageQuant`, `WebP`, `AVIF`, `JPEG-XL`, `WP2`) + `SVGO` v4.
  - `mode: 'sharp'`: Optional native `libvips` C/SIMD fast path when `sharp` is installed.
- **Two-Tier Content-Addressable Binary Disk Cache**:
  - **L1 Stat Index** (`index.json`) skips reading/hashing multi-megabyte originals on local incremental builds (< 2ms cache hits).
  - **L2 Content-Hash Binary Store** (`blobs/<sha256>.bin`) delivers instant binary cache hits across CI checkouts, branch switches, and duplicate assets with zero JSON bloat.
- **Format Conversion & Reference Rewriting**: Convert between `png`, `jpg`/`jpeg`, `webp`, `avif`, `jxl`, and `wp2` at build time (case-insensitive) while automatically rewriting JS chunks, CSS `url()`, HTML, and asset manifests.
- **Static `publicDir` & Extra Directories**: Automatically optimizes static images copied from Vite's `publicDir` as well as custom `dirs`.

## 📦 Installation

```bash
pnpm add -D unplugin-imagemin
```

*(Optional)* For native `libvips` speed with `mode: 'sharp'`:

```bash
pnpm add -D sharp
```

## 🚀 Usage

### Vite (Vite 5 / 6 / 7 / 8 + Rolldown)

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import imagemin from 'unplugin-imagemin/vite';

export default defineConfig({
  plugins: [
    imagemin({
      mode: 'squoosh', // or 'sharp'
      cache: true,
      compress: {
        jpg: { quality: 75 },
        jpeg: { quality: 75 },
        png: { quality: 75 }, // TinyPNG-style ImageQuant + OxiPNG (set `lossless: true` for pure lossless)
        webp: { quality: 75 },
        avif: { quality: 50 },
      },
      conversion: [
        { from: 'png', to: 'webp' },
        { from: 'jpeg', to: 'webp' },
      ],
    }),
  ],
});
```

### Rollup / Rolldown

```ts
// rollup.config.js / rolldown.config.ts
import imagemin from 'unplugin-imagemin/rollup'; // or 'unplugin-imagemin/rolldown'

export default {
  plugins: [imagemin()],
};
```

### Webpack 5

```js
// webpack.config.js
const imagemin = require('unplugin-imagemin/webpack');

module.exports = {
  plugins: [imagemin()],
};
```

### Rspack / Rsbuild

```ts
// rsbuild.config.ts
import { defineConfig } from '@rsbuild/core';
import imagemin from 'unplugin-imagemin/rspack';

export default defineConfig({
  tools: {
    rspack: {
      plugins: [imagemin()],
    },
  },
});
```

### Esbuild

```ts
import { build } from 'esbuild';
import imagemin from 'unplugin-imagemin/esbuild';

await build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  outdir: 'dist',
  loader: { '.png': 'file', '.jpg': 'file', '.svg': 'file' },
  plugins: [imagemin()],
});
```

### Farm

```ts
// farm.config.ts
import { defineConfig } from '@farmfe/core';
import imagemin from 'unplugin-imagemin/farm';

export default defineConfig({
  plugins: [imagemin()],
});
```

### Nuxt 3 / 4

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ['unplugin-imagemin/nuxt'],
  imagemin: {
    conversion: [{ from: 'png', to: 'webp' }],
  },
});
```

### Astro

```ts
// astro.config.mjs
import { defineConfig } from 'astro/config';
import imagemin from 'unplugin-imagemin/astro';

export default defineConfig({
  integrations: [imagemin()],
});
```

## ⚙️ Configuration (`PluginOptions`)

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `mode` | `'squoosh' \| 'sharp'` | `'squoosh'` | Compression backend (`'squoosh'` WASM or optional `'sharp'` native). |
| `apply` | `'build' \| 'serve' \| 'both'` | `'build'` | Run only during production build (`'build'`), dev server (`'serve'`), or `'both'`. |
| `compress` | `CompressTypeOptions` | `{ jpg, jpeg, png, webp: 75, avif: 50 }` | Per-format encoder settings (`jpg`, `jpeg`, `mozjpeg`, `png`, `oxipng`, `webp`, `avif`, `jxl`, `wp2`, `tiff`, `gif`). |
| `conversion` | `{ from: string; to: string }[]` | `[]` | Build-time format conversions (case-insensitive; supports `from: '*'` wildcard) with automatic reference rewriting. |
| `preprocess` | `PreprocessOptions` | `undefined` | Optional `resize`, `quant` (palette quantization), and `rotate` preprocessors. |
| `svgo` | `boolean \| SvgoConfig` | `true` | SVGO v4 options for `.svg` optimization, or `false` to disable. |
| `cache` | `boolean` | `true` | Enable two-tier content-addressable binary disk cache. |
| `cacheLocation` | `string` | `'node_modules/.cache/unplugin-imagemin'` | Custom cache directory path. |
| `include` | `FilterPattern` | Image extensions | Files to include for optimization. |
| `exclude` | `FilterPattern` | `[/node_modules/, /\.git/]` | Files to exclude from optimization. |
| `publicDir` | `boolean` | `true` | Optimize static images copied from Vite's `publicDir` or Nuxt Nitro `.output/public`. |
| `dirs` | `string \| string[]` | `[]` | Extra static output folder(s) (e.g. `'./.output'`) to optimize. |
| `skipLarger` | `boolean` | `true` | Keep original bytes when same-format output is not smaller than input. |
| `keepOriginal` | `boolean` | `false` | Emit converted image while also keeping the original asset in output. |
| `minSize` | `number` | `0` | Skip files strictly smaller than `minSize` bytes. |
| `concurrency` | `number` | `Math.min(cpus, 8)` | Maximum concurrent compression workers. |
| `verbose` | `boolean` | `true` | Log per-asset and summary compression metrics. |
| `silent` | `boolean` | `false` | Suppress all console logs and warnings. |
| `onComplete` | `(report: CompressionReport) => void` | `undefined` | Callback receiving detailed compression statistics after each batch. |

## 🛠️ Programmatic API

```ts
import fs from 'node:fs/promises';
import { compressImageBuffer } from 'unplugin-imagemin';

const input = await fs.readFile('banner.png');
const { buffer, newFileName, record } = await compressImageBuffer(
  input,
  'banner.png',
  {
    conversion: [{ from: 'png', to: 'webp' }],
    compress: { webp: { quality: 80 } },
  },
);
```

## License

MIT
