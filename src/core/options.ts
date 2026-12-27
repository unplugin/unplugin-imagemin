import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import { extname } from 'pathe';
import { createFilter } from '@rollup/pluginutils';
import type { Config as SvgoConfig } from 'svgo';

import type {
  AvifOptions,
  CompressMode,
  CompressTypeOptions,
  ConversionItemType,
  NormalizedConversion,
  NormalizedPluginOptions,
  OxiPngOptions,
  PluginOptions,
  PreprocessOptions,
  SquooshEncoderKey,
} from './types';

export const SQUOOSH_IMAGE_RE =
  /\.(?:png|jpe?g|webp|avif|jxl|wp2|svg)(?:$|\?)/i;
export const SHARP_IMAGE_RE =
  /\.(?:png|jpe?g|webp|avif|tiff?|gif|svg)(?:$|\?)/i;

const SQUOOSH_FORMATS = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'avif',
  'jxl',
  'wp2',
  'svg',
]);

const SHARP_FORMATS = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'avif',
  'tiff',
  'tif',
  'gif',
  'svg',
]);

export const DEFAULT_MOZJPEG_OPTIONS = {
  quality: 75,
  baseline: false,
  arithmetic: false,
  progressive: true,
  optimize_coding: true,
  smoothing: 0,
  color_space: 3,
  quant_table: 3,
  trellis_multipass: false,
  trellis_opt_zero: false,
  trellis_opt_table: false,
  trellis_loops: 1,
  auto_subsample: true,
  chroma_subsample: 2,
  separate_chroma_quality: false,
  chroma_quality: 75,
} as const;

export const DEFAULT_WEBP_OPTIONS = {
  quality: 75,
  target_size: 0,
  target_PSNR: 0,
  method: 4,
  sns_strength: 50,
  filter_strength: 60,
  filter_sharpness: 0,
  filter_type: 1,
  partitions: 0,
  segments: 4,
  pass: 1,
  show_compressed: 0,
  preprocessing: 0,
  autofilter: 0,
  partition_limit: 0,
  alpha_compression: 1,
  alpha_filtering: 1,
  alpha_quality: 100,
  lossless: 0,
  exact: 0,
  image_hint: 0,
  emulate_jpeg_size: 0,
  thread_level: 0,
  low_memory: 0,
  near_lossless: 100,
  use_delta_palette: 0,
  use_sharp_yuv: 0,
} as const;

export const DEFAULT_AVIF_OPTIONS = {
  quality: 50,
  qualityAlpha: -1,
  denoiseLevel: 0,
  tileColsLog2: 0,
  tileRowsLog2: 0,
  speed: 6,
  subsample: 1,
  chromaDeltaQ: false,
  sharpness: 0,
  tune: 0,
  enableSharpYUV: false,
  enableSharpDownsampling: false,
} as const;

export const DEFAULT_JXL_OPTIONS = {
  effort: 7,
  quality: 75,
  progressive: false,
  epf: -1,
  lossyPalette: false,
  decodingSpeedTier: 0,
  photonNoiseIso: 0,
  lossyModular: false,
} as const;

export const DEFAULT_WP2_OPTIONS = {
  quality: 75,
  alpha_quality: 75,
  effort: 5,
  pass: 1,
  sns: 50,
  uv_mode: 0,
  csp_type: 0,
  error_diffusion: 0,
  use_random_matrix: false,
} as const;

export const DEFAULT_OXIPNG_OPTIONS = {
  level: 2,
  interlace: false,
} as const;

export const DEFAULT_COMPRESS_OPTIONS: CompressTypeOptions = {
  jpg: { quality: 75 },
  jpeg: { quality: 75 },
  png: { quality: 75, level: 2 },
  webp: { quality: 75 },
  avif: { quality: 50 },
};

export function stripQueryAndHash(id: string): string {
  const qIdx = id.indexOf('?');
  const hIdx = id.indexOf('#');
  let cut = id.length;
  if (qIdx !== -1 && qIdx < cut) cut = qIdx;
  if (hIdx !== -1 && hIdx < cut) cut = hIdx;
  return id.slice(0, cut);
}

export function normalizeExt(extOrPath: string): string {
  const clean = stripQueryAndHash(extOrPath).trim();
  if (!clean) return '';
  if (clean === '*') return '*';
  const hasPathOrInnerDot =
    clean.includes('/') || clean.includes('\\') || clean.slice(1).includes('.');
  const extracted = hasPathOrInnerDot ? extname(clean) : clean;
  return extracted.replace(/^\.+/, '').toLowerCase();
}

export function isSupportedFormat(ext: string, mode: CompressMode): boolean {
  const normalized = normalizeExt(ext);
  return mode === 'sharp'
    ? SHARP_FORMATS.has(normalized)
    : SQUOOSH_FORMATS.has(normalized);
}

function isValidConversionPair(
  from: string,
  to: string,
  mode: CompressMode,
): boolean {
  if (!from || !to || from === 'svg' || to === 'svg' || to === '*') {
    return false;
  }
  const validFrom = from === '*' || isSupportedFormat(from, mode);
  return validFrom && isSupportedFormat(to, mode);
}

function normalizeConversions(
  rawConversions: ConversionItemType[] | undefined,
  mode: CompressMode,
): NormalizedConversion[] {
  if (!Array.isArray(rawConversions)) return [];

  const normalized: NormalizedConversion[] = [];
  for (const item of rawConversions) {
    if (item && typeof item.from === 'string' && typeof item.to === 'string') {
      const from = normalizeExt(item.from);
      const to = normalizeExt(item.to);
      if (isValidConversionPair(from, to, mode)) {
        normalized.push({ from, to });
      }
    }
  }
  return normalized;
}

function normalizeSvgoConfig(
  rawSvgo: PluginOptions['svgo'],
): false | SvgoConfig {
  if (rawSvgo === false) return false;
  if (rawSvgo && typeof rawSvgo === 'object') {
    return { multipass: true, ...rawSvgo };
  }
  return { multipass: true };
}

function mergeCompressDefaults(
  rawCompress?: CompressTypeOptions,
): CompressTypeOptions {
  return {
    ...DEFAULT_COMPRESS_OPTIONS,
    ...rawCompress,
    jpg: { ...DEFAULT_COMPRESS_OPTIONS.jpg, ...rawCompress?.jpg },
    jpeg: { ...DEFAULT_COMPRESS_OPTIONS.jpeg, ...rawCompress?.jpeg },
    png: { ...DEFAULT_COMPRESS_OPTIONS.png, ...rawCompress?.png },
    webp: { ...DEFAULT_COMPRESS_OPTIONS.webp, ...rawCompress?.webp },
    avif: { ...DEFAULT_COMPRESS_OPTIONS.avif, ...rawCompress?.avif },
  };
}

function normalizeDirs(rawDirs: PluginOptions['dirs']): string[] {
  if (typeof rawDirs === 'string') {
    const trimmed = rawDirs.trim();
    return trimmed ? [trimmed] : [];
  }
  if (Array.isArray(rawDirs)) {
    return rawDirs.map((d) => d.trim()).filter(Boolean);
  }
  return [];
}

export function normalizePluginOptions(
  raw: PluginOptions = {},
): NormalizedPluginOptions {
  const mode: CompressMode = raw.mode === 'sharp' ? 'sharp' : 'squoosh';
  const apply = raw.apply ?? 'build';
  const cpuCount = cpus().length || 4;
  const defaultConcurrency = Math.max(1, Math.min(cpuCount, 8));

  return {
    mode,
    apply,
    conversion: normalizeConversions(raw.conversion, mode),
    cache: raw.cache ?? true,
    cacheLocation: raw.cacheLocation,
    compress: mergeCompressDefaults(raw.compress),
    preprocess: raw.preprocess,
    svgo: normalizeSvgoConfig(raw.svgo),
    include: raw.include,
    exclude: raw.exclude ?? [/[\\/]node_modules[\\/]/, /[\\/]\.git[\\/]/],
    publicDir: raw.publicDir ?? true,
    dirs: normalizeDirs(raw.dirs),
    skipLarger: raw.skipLarger ?? true,
    keepOriginal: raw.keepOriginal ?? false,
    minSize: Math.max(0, raw.minSize ?? 0),
    concurrency: Math.max(1, Math.floor(raw.concurrency ?? defaultConcurrency)),
    verbose: raw.verbose ?? true,
    silent: raw.silent ?? false,
    onComplete: raw.onComplete,
  };
}

export function createAssetFilter(options: NormalizedPluginOptions) {
  const defaultInclude =
    options.mode === 'sharp' ? SHARP_IMAGE_RE : SQUOOSH_IMAGE_RE;
  const baseFilter = createFilter(
    options.include ?? defaultInclude,
    options.exclude,
  );

  return (idOrFileName: string): boolean => {
    const clean = stripQueryAndHash(idOrFileName);
    const ext = normalizeExt(clean);
    if (!isSupportedFormat(ext, options.mode)) {
      return false;
    }
    return baseFilter(clean);
  };
}

export function resolveTargetFormat(
  sourceExt: string,
  options: NormalizedPluginOptions,
): { sourceExt: string; targetExt: string; converted: boolean } {
  const normalizedSource = normalizeExt(sourceExt);
  if (normalizedSource === 'svg') {
    return { sourceExt: 'svg', targetExt: 'svg', converted: false };
  }

  const exactMatch = options.conversion.find(
    (rule) => rule.from === normalizedSource,
  );
  const wildcardMatch = exactMatch
    ? undefined
    : options.conversion.find((rule) => rule.from === '*');
  const matched = exactMatch ?? wildcardMatch;
  const targetExt = matched ? matched.to : normalizedSource;

  return {
    sourceExt: normalizedSource,
    targetExt,
    converted: targetExt !== normalizedSource,
  };
}

function omitNonCodecKeys(
  obj: Record<string, unknown> | undefined,
  extraOmit: string[] = [],
): Record<string, unknown> {
  if (!obj) return {};
  const omitSet = new Set(['extension', ...extraOmit]);
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!omitSet.has(k) && v !== undefined) {
      clean[k] = v;
    }
  }
  return clean;
}

function pickDefinedKeys(
  defaults: Record<string, unknown>,
  overrides: Record<string, unknown> | undefined,
  coerceBooleanToNumber = false,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...defaults };
  if (!overrides) return merged;

  for (const key of Object.keys(defaults)) {
    const val = overrides[key];
    if (val !== undefined) {
      if (coerceBooleanToNumber && typeof val === 'boolean') {
        merged[key] = val ? 1 : 0;
      } else {
        merged[key] = val;
      }
    }
  }
  return merged;
}

function cqLevelToQuality(cqLevel: number): number {
  const clamped = Math.max(0, Math.min(63, cqLevel));
  return Math.round(((63 - clamped) / 63) * 100);
}

function resolveAvifQuality(rawAvif: AvifOptions): number {
  if (typeof rawAvif.quality === 'number') return rawAvif.quality;
  if (typeof rawAvif.cqLevel === 'number')
    return cqLevelToQuality(rawAvif.cqLevel);
  return DEFAULT_AVIF_OPTIONS.quality;
}

function resolveAvifAlphaQuality(rawAvif: AvifOptions): number {
  if (typeof rawAvif.qualityAlpha === 'number') return rawAvif.qualityAlpha;
  if (typeof rawAvif.cqAlphaLevel === 'number') {
    if (rawAvif.cqAlphaLevel < 0) return -1;
    return cqLevelToQuality(rawAvif.cqAlphaLevel);
  }
  return DEFAULT_AVIF_OPTIONS.qualityAlpha;
}

export interface SquooshExecutionPlan {
  kind: 'squoosh';
  targetExt: string;
  encoderKey: SquooshEncoderKey;
  encoderOptions: Record<string, unknown>;
  preprocess?: PreprocessOptions;
  signature: string;
}

export interface SharpExecutionPlan {
  kind: 'sharp';
  targetExt: string;
  formatMethod: 'jpeg' | 'png' | 'webp' | 'avif' | 'tiff' | 'gif';
  formatOptions: Record<string, unknown>;
  preprocess?: PreprocessOptions;
  signature: string;
}

export interface SvgoExecutionPlan {
  kind: 'svgo';
  targetExt: 'svg';
  svgoConfig: false | SvgoConfig;
  signature: string;
}

export type ExecutionPlan =
  | SquooshExecutionPlan
  | SharpExecutionPlan
  | SvgoExecutionPlan;

function hashObject(payload: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('hex')
    .slice(0, 16);
}

interface SquooshCodecSpec {
  encoderKey: SquooshEncoderKey;
  encoderOptions: Record<string, unknown>;
  preprocess?: PreprocessOptions;
}

function buildSquooshJpegSpec(
  targetExt: string,
  compress: CompressTypeOptions,
  preprocess?: PreprocessOptions,
): SquooshCodecSpec {
  const specific =
    targetExt === 'jpg'
      ? { ...compress.jpeg, ...compress.jpg, ...compress.mozjpeg }
      : { ...compress.jpg, ...compress.jpeg, ...compress.mozjpeg };
  return {
    encoderKey: 'mozjpeg',
    encoderOptions: pickDefinedKeys(
      DEFAULT_MOZJPEG_OPTIONS,
      specific as Record<string, unknown>,
    ),
    preprocess,
  };
}

function buildSquooshPngSpec(
  compress: CompressTypeOptions,
  basePreprocess?: PreprocessOptions,
): SquooshCodecSpec {
  const pngOpts = compress.png ?? {};
  const oxiOpts: OxiPngOptions = {
    level:
      pngOpts.level ?? compress.oxipng?.level ?? DEFAULT_OXIPNG_OPTIONS.level,
    interlace:
      pngOpts.interlace ??
      compress.oxipng?.interlace ??
      DEFAULT_OXIPNG_OPTIONS.interlace,
  };
  const encoderOptions = {
    ...DEFAULT_OXIPNG_OPTIONS,
    ...omitNonCodecKeys(oxiOpts as Record<string, unknown>),
  };

  let preprocess = basePreprocess;
  const isLossless =
    pngOpts.lossless === true ||
    pngOpts.lossless === 1 ||
    (typeof pngOpts.quality === 'number' && pngOpts.quality >= 100);
  const wantsQuant =
    typeof pngOpts.quality === 'number' ||
    typeof pngOpts.numColors === 'number';

  if (!isLossless && !preprocess?.quant && wantsQuant) {
    const q = Math.max(1, Math.min(100, pngOpts.quality ?? 75));
    const numColors =
      pngOpts.numColors ??
      Math.max(16, Math.min(256, Math.round((q / 100) * 256)));
    const dither = pngOpts.dither ?? Number((0.5 + (q / 100) * 0.5).toFixed(2));
    preprocess = { ...preprocess, quant: { numColors, dither } };
  }

  return { encoderKey: 'oxipng', encoderOptions, preprocess };
}

function buildSquooshAvifSpec(
  compress: CompressTypeOptions,
  preprocess?: PreprocessOptions,
): SquooshCodecSpec {
  const rawAvif = compress.avif ?? {};
  const enableSharpYUV = Boolean(rawAvif.enableSharpYUV ?? false);
  const merged = pickDefinedKeys(
    DEFAULT_AVIF_OPTIONS,
    rawAvif as Record<string, unknown>,
  );

  return {
    encoderKey: 'avif',
    encoderOptions: {
      ...merged,
      quality: resolveAvifQuality(rawAvif),
      qualityAlpha: resolveAvifAlphaQuality(rawAvif),
      enableSharpYUV,
      enableSharpDownsampling:
        rawAvif.enableSharpDownsampling ?? enableSharpYUV,
    },
    preprocess,
  };
}

function resolveSquooshSpec(
  sourceExt: string,
  targetExt: string,
  options: NormalizedPluginOptions,
): SquooshCodecSpec {
  const { compress } = options;
  const preprocess = options.preprocess ? { ...options.preprocess } : undefined;

  switch (targetExt) {
    case 'jpg':
    case 'jpeg':
      return buildSquooshJpegSpec(targetExt, compress, preprocess);
    case 'png':
      return buildSquooshPngSpec(compress, preprocess);
    case 'webp':
      return {
        encoderKey: 'webp',
        encoderOptions: pickDefinedKeys(
          DEFAULT_WEBP_OPTIONS,
          compress.webp as Record<string, unknown> | undefined,
          true,
        ),
        preprocess,
      };
    case 'avif':
      return buildSquooshAvifSpec(compress, preprocess);
    case 'jxl':
      return {
        encoderKey: 'jxl',
        encoderOptions: pickDefinedKeys(
          DEFAULT_JXL_OPTIONS,
          compress.jxl as Record<string, unknown> | undefined,
        ),
        preprocess,
      };
    case 'wp2':
      return {
        encoderKey: 'wp2',
        encoderOptions: pickDefinedKeys(
          DEFAULT_WP2_OPTIONS,
          compress.wp2 as Record<string, unknown> | undefined,
        ),
        preprocess,
      };
    default:
      throw new Error(
        `[unplugin-imagemin] Unsupported Squoosh target format "${targetExt}" (from "${sourceExt}")`,
      );
  }
}

interface SharpCodecSpec {
  formatMethod: SharpExecutionPlan['formatMethod'];
  formatOptions: Record<string, unknown>;
}

function buildSharpJpegSpec(
  targetExt: string,
  compress: CompressTypeOptions,
): SharpCodecSpec {
  const src =
    targetExt === 'jpg'
      ? { ...compress.jpeg, ...compress.jpg }
      : { ...compress.jpg, ...compress.jpeg };
  const formatOptions: Record<string, unknown> = {
    quality: src.quality ?? 75,
    progressive: src.progressive ?? true,
    mozjpeg: src.mozjpeg ?? true,
  };
  if (src.chromaSubsampling) {
    formatOptions.chromaSubsampling = src.chromaSubsampling;
  }
  return { formatMethod: 'jpeg', formatOptions };
}

function buildSharpPngSpec(compress: CompressTypeOptions): SharpCodecSpec {
  const src = compress.png ?? {};
  const isLossless = Boolean(src.lossless);
  const formatOptions: Record<string, unknown> = {
    quality: src.quality ?? 75,
    compressionLevel: src.compressionLevel ?? 8,
    palette: isLossless ? false : src.palette ?? true,
    effort: src.effort ?? 6,
  };
  if (typeof src.dither === 'number') {
    formatOptions.dither = src.dither;
  }
  return { formatMethod: 'png', formatOptions };
}

function resolveSharpSpec(
  targetExt: string,
  compress: CompressTypeOptions,
): SharpCodecSpec {
  switch (targetExt) {
    case 'jpg':
    case 'jpeg':
      return buildSharpJpegSpec(targetExt, compress);
    case 'png':
      return buildSharpPngSpec(compress);
    case 'webp': {
      const src = compress.webp ?? {};
      return {
        formatMethod: 'webp',
        formatOptions: {
          quality: src.quality ?? 75,
          alphaQuality: src.alphaQuality ?? src.alpha_quality ?? 100,
          lossless: Boolean(src.lossless),
          nearLossless: Boolean(src.nearLossless),
          effort: src.effort ?? 4,
        },
      };
    }
    case 'avif': {
      const src = compress.avif ?? {};
      return {
        formatMethod: 'avif',
        formatOptions: {
          quality: resolveAvifQuality(src),
          lossless: Boolean(src.lossless),
          effort: src.effort ?? 4,
        },
      };
    }
    case 'tiff':
    case 'tif':
      return {
        formatMethod: 'tiff',
        formatOptions: {
          quality: 80,
          compression: 'jpeg',
          ...omitNonCodecKeys(
            compress.tiff as Record<string, unknown> | undefined,
          ),
        },
      };
    case 'gif':
      return {
        formatMethod: 'gif',
        formatOptions: {
          effort: 7,
          ...omitNonCodecKeys(
            compress.gif as Record<string, unknown> | undefined,
          ),
        },
      };
    default:
      throw new Error(
        `[unplugin-imagemin] Unsupported Sharp target format "${targetExt}"`,
      );
  }
}

export function buildExecutionPlan(
  sourceExt: string,
  targetExt: string,
  options: NormalizedPluginOptions,
): ExecutionPlan {
  if (targetExt === 'svg') {
    const svgoConfig = options.svgo;
    return {
      kind: 'svgo',
      targetExt: 'svg',
      svgoConfig,
      signature: hashObject({ v: 2, kind: 'svgo', svgoConfig }),
    };
  }

  if (options.mode === 'sharp') {
    const spec = resolveSharpSpec(targetExt, options.compress);
    return {
      kind: 'sharp',
      targetExt,
      formatMethod: spec.formatMethod,
      formatOptions: spec.formatOptions,
      preprocess: options.preprocess,
      signature: hashObject({
        v: 2,
        kind: 'sharp',
        targetExt,
        ...spec,
        preprocess: options.preprocess,
      }),
    };
  }

  const spec = resolveSquooshSpec(sourceExt, targetExt, options);
  return {
    kind: 'squoosh',
    targetExt,
    encoderKey: spec.encoderKey,
    encoderOptions: spec.encoderOptions,
    preprocess: spec.preprocess,
    signature: hashObject({
      v: 2,
      kind: 'squoosh',
      targetExt,
      ...spec,
    }),
  };
}
