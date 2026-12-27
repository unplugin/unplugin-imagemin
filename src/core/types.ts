import type { FilterPattern } from '@rollup/pluginutils';
import type { Config as SvgoConfig } from 'svgo';

export type CompressMode = 'squoosh' | 'sharp';

export type RasterFormat =
  | 'png'
  | 'jpg'
  | 'jpeg'
  | 'webp'
  | 'avif'
  | 'jxl'
  | 'wp2'
  | 'tiff'
  | 'tif'
  | 'gif';

export type ImageFormat = RasterFormat | 'svg';

export type SquooshEncoderKey =
  | 'mozjpeg'
  | 'webp'
  | 'avif'
  | 'jxl'
  | 'wp2'
  | 'oxipng';

export interface MozJpegOptions {
  extension?: RegExp;
  quality?: number;
  baseline?: boolean;
  arithmetic?: boolean;
  progressive?: boolean;
  optimize_coding?: boolean;
  smoothing?: number;
  color_space?: number;
  quant_table?: number;
  trellis_multipass?: boolean;
  trellis_opt_zero?: boolean;
  trellis_opt_table?: boolean;
  trellis_loops?: number;
  auto_subsample?: boolean;
  chroma_subsample?: number;
  separate_chroma_quality?: boolean;
  chroma_quality?: number;
  // Optional Sharp JPEG fields when mode === 'sharp'
  chromaSubsampling?: string;
  trellisQuantisation?: boolean;
  overshootDeringing?: boolean;
  optimiseScans?: boolean;
  optimizeScans?: boolean;
  optimiseCoding?: boolean;
  optimizeCoding?: boolean;
  quantisationTable?: number;
  quantizationTable?: number;
  mozjpeg?: boolean;
  force?: boolean;
}

export interface PngOptions {
  extension?: RegExp;
  /**
   * Target visual quality (1-100). When < 100 and `lossless` is not set,
   * engages TinyPNG-style palette quantization (ImageQuant) + OxiPNG optimization.
   */
  quality?: number;
  /**
   * Palette size (2-256) when palette quantization is active.
   */
  numColors?: number;
  /**
   * Floyd-Steinberg dithering strength (0-1).
   */
  dither?: number;
  /**
   * OxiPNG optimization level (0-6).
   * @default 2
   */
  level?: number;
  /**
   * Adam7 PNG interlacing.
   * @default false
   */
  interlace?: boolean;
  /**
   * Force pure lossless OxiPNG optimization without palette quantization.
   */
  lossless?: boolean | number;
  // Optional Sharp PNG fields when mode === 'sharp'
  progressive?: boolean;
  compressionLevel?: number;
  adaptiveFiltering?: boolean;
  palette?: boolean;
  effort?: number;
  bitdepth?: 1 | 2 | 4 | 8 | 16;
  force?: boolean;
  // Legacy compatibility fields
  [key: string]: unknown;
}

export interface OxiPngOptions {
  extension?: RegExp;
  level?: number;
  interlace?: boolean;
}

export interface WebpOptions {
  extension?: RegExp;
  quality?: number;
  target_size?: number;
  target_PSNR?: number;
  method?: number;
  sns_strength?: number;
  filter_strength?: number;
  filter_sharpness?: number;
  filter_type?: number;
  partitions?: number;
  segments?: number;
  pass?: number;
  show_compressed?: number;
  preprocessing?: number;
  autofilter?: number;
  partition_limit?: number;
  alpha_compression?: number;
  alpha_filtering?: number;
  alpha_quality?: number;
  lossless?: number | boolean;
  exact?: number;
  image_hint?: number;
  emulate_jpeg_size?: number;
  thread_level?: number;
  low_memory?: number;
  near_lossless?: number | boolean;
  use_delta_palette?: number;
  use_sharp_yuv?: number;
  // Optional Sharp WebP fields when mode === 'sharp'
  alphaQuality?: number;
  nearLossless?: boolean;
  smartSubsample?: boolean;
  effort?: number;
  force?: boolean;
}

export interface AvifOptions {
  extension?: RegExp;
  /**
   * Quality (0-100, default 50).
   */
  quality?: number;
  /**
   * Alpha channel quality (-1 uses `quality`, or 0-100).
   */
  qualityAlpha?: number;
  denoiseLevel?: number;
  tileColsLog2?: number;
  tileRowsLog2?: number;
  speed?: number;
  subsample?: number;
  chromaDeltaQ?: boolean;
  sharpness?: number;
  tune?: number;
  enableSharpYUV?: boolean;
  enableSharpDownsampling?: boolean;
  /**
   * Legacy Squoosh v0.x quantization level (0-63, lower = higher quality).
   * Automatically mapped to `quality` if `quality` is omitted.
   */
  cqLevel?: number;
  /**
   * Legacy Squoosh v0.x alpha quantization level.
   */
  cqAlphaLevel?: number;
  // Optional Sharp AVIF fields when mode === 'sharp'
  lossless?: boolean;
  effort?: number;
  chromaSubsampling?: string;
}

export interface JxlOptions {
  extension?: RegExp;
  quality?: number;
  effort?: number;
  speed?: number;
  progressive?: boolean;
  epf?: number;
  lossyPalette?: boolean;
  decodingSpeedTier?: number;
  photonNoiseIso?: number;
  lossyModular?: boolean;
}

export interface Wp2Options {
  extension?: RegExp;
  quality?: number;
  alpha_quality?: number;
  effort?: number;
  pass?: number;
  sns?: number;
  uv_mode?: number;
  csp_type?: number;
  error_diffusion?: number;
  use_random_matrix?: boolean;
}

export interface SharpTiffOptions {
  quality?: number;
  compression?:
    | 'jpeg'
    | 'deflate'
    | 'packbits'
    | 'ccittfax4'
    | 'lzw'
    | 'webp'
    | 'zstd';
  predictor?: 'none' | 'horizontal' | 'float';
  pyramid?: boolean;
  bitdepth?: 1 | 2 | 4 | 8;
  tile?: boolean;
  tileWidth?: number;
  tileHeight?: number;
  xres?: number;
  yres?: number;
  resolutionUnit?: 'inch' | 'cm';
}

export interface SharpGifOptions {
  reoptimise?: boolean;
  reoptimize?: boolean;
  colours?: number;
  colors?: number;
  effort?: number;
  dither?: number;
  interFrameMaxError?: number;
  interPaletteMaxError?: number;
}

export interface CompressTypeOptions {
  mozjpeg?: MozJpegOptions;
  jpeg?: MozJpegOptions;
  jpg?: MozJpegOptions;
  png?: PngOptions;
  oxipng?: OxiPngOptions;
  webp?: WebpOptions;
  avif?: AvifOptions;
  jxl?: JxlOptions;
  wp2?: Wp2Options;
  tiff?: SharpTiffOptions;
  gif?: SharpGifOptions;
}

export type ImageMinifyOptions = CompressTypeOptions;

export type ApplyMode = 'build' | 'serve' | 'both';

export interface ConversionItemType {
  /**
   * Source image format extension (case-insensitive, e.g. `'png'`, `'JPG'`, `'.jpeg'`, or `'*'` for all raster formats).
   */
  from: string;
  /**
   * Target image format extension (case-insensitive, e.g. `'webp'`, `'avif'`, `'jpeg'`).
   */
  to: string;
}

export interface PreprocessOptions {
  resize?: {
    width?: number;
    height?: number;
    method?: 'triangle' | 'catrom' | 'mitchell' | 'lanczos3';
    premultiply?: boolean;
    linearRGB?: boolean;
  };
  quant?: {
    numColors?: number;
    dither?: number;
  };
  rotate?: {
    numRotations?: number;
  };
}

export interface CompressionRecord {
  fileName: string;
  newFileName: string;
  originalSize: number;
  compressedSize: number;
  cached: boolean;
  skipped: boolean;
  converted: boolean;
  durationMs: number;
}

export interface CompressionReport {
  mode: CompressMode;
  files: CompressionRecord[];
  totalFiles: number;
  compressedCount: number;
  cachedCount: number;
  skippedCount: number;
  convertedCount: number;
  originalBytes: number;
  compressedBytes: number;
  savedBytes: number;
  savedRatio: number;
  durationMs: number;
}

export interface PluginOptions {
  /**
   * Compression backend engine.
   * - `'squoosh'` (default): Pure WebAssembly (Squoosh + SVGO), zero native dependencies.
   * - `'sharp'`: Native libvips C/SIMD backend (requires optional `sharp` package installed).
   * @default 'squoosh'
   */
  mode?: CompressMode;
  /**
   * Format conversion rules applied at build time (case-insensitive).
   * Automatically rewrites asset filenames and JS/CSS/HTML/manifest references.
   * @default []
   */
  conversion?: ConversionItemType[];
  /**
   * Enable two-tier content-addressable binary disk cache.
   * @default true
   */
  cache?: boolean;
  /**
   * Directory path for the binary compression cache.
   * @default 'node_modules/.cache/unplugin-imagemin'
   */
  cacheLocation?: string;
  /**
   * Per-format compression parameters.
   */
  compress?: CompressTypeOptions;
  /**
   * Optional Squoosh image preprocessors (resize, palette quantization, rotation).
   */
  preprocess?: PreprocessOptions;
  /**
   * SVGO configuration for `.svg` optimization, or `false` to disable SVG optimization.
   * @default true
   */
  svgo?: boolean | SvgoConfig;
  /**
   * Rollup filter pattern of image assets to include.
   */
  include?: FilterPattern;
  /**
   * Rollup filter pattern of image assets to exclude.
   * @default [/[\\/]node_modules[\\/]/, /[\\/]\.git[\\/]/]
   */
  exclude?: FilterPattern;
  /**
   * When to run image compression.
   * - `'build'` (default): Run only during production builds (`vite build`, `rsbuild build`, `webpack --mode production`).
   * - `'serve'`: Run only during dev server.
   * - `'both'`: Run in both dev and production builds.
   * @default 'build'
   */
  apply?: ApplyMode;
  /**
   * Compress static images copied from Vite's `publicDir` (or Nuxt Nitro `.output/public`).
   * @default true
   */
  publicDir?: boolean;
  /**
   * Additional output folder(s) (relative to project root or absolute) to scan and compress (e.g. `'./.output'` or `['./.output/public']`).
   * @default []
   */
  dirs?: string | string[];
  /**
   * Keep original uncompressed bytes when same-format compression yields an equal or larger file.
   * @default true
   */
  skipLarger?: boolean;
  /**
   * Keep original image file alongside the converted file when `conversion` matches.
   * Useful for progressive `<picture>` fallbacks.
   * @default false
   */
  keepOriginal?: boolean;
  /**
   * Skip images strictly smaller than `minSize` bytes.
   * @default 0
   */
  minSize?: number;
  /**
   * Maximum concurrent image compression workers.
   * @default Math.min(os.cpus().length, 8)
   */
  concurrency?: number;
  /**
   * Print per-file and summary compression logs.
   * @default true
   */
  verbose?: boolean;
  /**
   * Suppress all console output (including warnings).
   * @default false
   */
  silent?: boolean;
  /**
   * Callback invoked with detailed compression statistics when a build pass completes.
   */
  onComplete?: (report: CompressionReport) => void | Promise<void>;
}

export interface NormalizedConversion {
  from: string;
  to: string;
}

export interface NormalizedPluginOptions {
  mode: CompressMode;
  apply: ApplyMode;
  conversion: NormalizedConversion[];
  cache: boolean;
  cacheLocation?: string;
  compress: CompressTypeOptions;
  preprocess?: PreprocessOptions;
  svgo: false | SvgoConfig;
  include?: FilterPattern;
  exclude: FilterPattern;
  publicDir: boolean;
  dirs: string[];
  skipLarger: boolean;
  keepOriginal: boolean;
  minSize: number;
  concurrency: number;
  verbose: boolean;
  silent: boolean;
  onComplete?: (report: CompressionReport) => void | Promise<void>;
}

export type ResolvedOptions = NormalizedPluginOptions;
