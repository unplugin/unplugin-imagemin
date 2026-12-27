import { Buffer } from 'node:buffer';
import fs from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { optimize as optimizeSvg } from 'svgo';
import * as SquooshModule from 'squoosh-next';

import { BinaryCache, computeBlobKey, sha256Buffer } from './cache';
import { PluginLogger } from './logger';
import {
  buildExecutionPlan,
  normalizeExt,
  resolveTargetFormat,
  type ExecutionPlan,
  type SharpExecutionPlan,
  type SquooshExecutionPlan,
  type SvgoExecutionPlan,
} from './options';
import { swapExtension } from './rewriter';
import type {
  CompressionRecord,
  CompressionReport,
  NormalizedPluginOptions,
  PluginOptions,
} from './types';

interface SquooshLikePool {
  ingestImage(file: Uint8Array | ArrayBuffer): {
    decoded?: Promise<unknown>;
    preprocess(opts?: Record<string, unknown>): Promise<void>;
    encode(
      opts: Record<string, unknown>,
    ): Promise<Record<string, { binary: Uint8Array; size: number }>>;
    encodedWith: Record<
      string,
      | Promise<{ binary: Uint8Array; size: number }>
      | { binary: Uint8Array; size: number }
    >;
  };
  process?: (params: {
    file: Uint8Array;
    preprocess?: Record<string, unknown>;
    encode: Record<string, unknown>;
  }) => Promise<Record<string, { binary: Uint8Array; size: number }>>;
  close(): Promise<void>;
}

function resolveImagePoolConstructor(): new (
  threads: number,
) => SquooshLikePool {
  const mod = SquooshModule as unknown as {
    ImagePool?: new (threads: number) => SquooshLikePool;
    default?: { ImagePool?: new (threads: number) => SquooshLikePool };
  };
  const ctor = mod.ImagePool ?? mod.default?.ImagePool;
  if (!ctor) {
    throw new Error(
      '[unplugin-imagemin] Failed to resolve ImagePool from squoosh-next',
    );
  }
  return ctor;
}

function createLimiter(concurrency: number) {
  let active = 0;
  const queue: Array<() => void> = [];

  const next = () => {
    active -= 1;
    const fn = queue.shift();
    if (fn) fn();
  };

  return async function limit<T>(task: () => Promise<T>): Promise<T> {
    if (active >= concurrency) {
      await new Promise<void>((resolve) => {
        queue.push(resolve);
      });
    }
    active += 1;
    try {
      return await task();
    } finally {
      next();
    }
  };
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const JPG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const WP2_MAGIC = Buffer.from([0xf4, 0xff, 0x6f]);
const JXL_CONTAINER_PREFIX = Buffer.from([0x00, 0x00, 0x00, 0x0c]);

const RASTER_HEADER_VALIDATORS: Record<string, (buf: Buffer) => boolean> = {
  png: (buf) => buf.byteLength >= 8 && buf.subarray(0, 4).equals(PNG_MAGIC),
  jpg: (buf) => buf.subarray(0, 3).equals(JPG_MAGIC),
  jpeg: (buf) => buf.subarray(0, 3).equals(JPG_MAGIC),
  webp: (buf) =>
    buf.byteLength >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP',
  avif: (buf) =>
    buf.byteLength >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp',
  jxl: (buf) =>
    (buf[0] === 0xff && buf[1] === 0x0a) ||
    (buf.byteLength >= 12 &&
      buf.subarray(0, 4).equals(JXL_CONTAINER_PREFIX) &&
      buf.subarray(4, 8).toString('ascii') === 'JXL '),
  wp2: (buf) => buf.subarray(0, 3).equals(WP2_MAGIC),
  gif: (buf) => buf.subarray(0, 3).toString('ascii') === 'GIF',
  tiff: (buf) =>
    (buf[0] === 0x49 && buf[1] === 0x49) ||
    (buf[0] === 0x4d && buf[1] === 0x4d),
  tif: (buf) =>
    (buf[0] === 0x49 && buf[1] === 0x49) ||
    (buf[0] === 0x4d && buf[1] === 0x4d),
};

function looksLikeValidRasterHeader(buf: Buffer, ext: string): boolean {
  if (buf.byteLength < 4) return false;
  const validator = RASTER_HEADER_VALIDATORS[ext];
  return validator ? validator(buf) : true;
}

export interface CompressAssetInput {
  fileName: string;
  source?: Buffer | Uint8Array | string;
  diskPath?: string;
}

export interface CompressAssetOutput {
  fileName: string;
  newFileName: string;
  buffer: Buffer;
  record: CompressionRecord;
}

interface DiskStatInfo {
  mtimeMs: number;
  size: number;
}

export class CompressionEngine {
  public readonly options: NormalizedPluginOptions;

  public readonly logger: PluginLogger;

  private readonly cache: BinaryCache | null;

  private readonly limit: <T>(fn: () => Promise<T>) => Promise<T>;

  private readonly inflight = new Map<string, Promise<Buffer>>();

  private squooshPool: SquooshLikePool | null = null;

  private sharpFactoryPromise: Promise<(input?: Buffer) => any> | null = null;

  private expectedPoolSize = 1;

  constructor(options: NormalizedPluginOptions, cacheDir: string) {
    this.options = options;
    this.logger = new PluginLogger({
      verbose: options.verbose,
      silent: options.silent,
    });
    this.cache = options.cache ? new BinaryCache(cacheDir) : null;
    this.limit = createLimiter(options.concurrency);
  }

  private getSquooshPool(): SquooshLikePool {
    if (!this.squooshPool) {
      const ImagePool = resolveImagePoolConstructor();
      const threads = Math.max(
        1,
        Math.min(this.expectedPoolSize, this.options.concurrency),
      );
      this.squooshPool = new ImagePool(threads);
    }
    return this.squooshPool;
  }

  private async getSharp(): Promise<(input?: Buffer) => any> {
    if (!this.sharpFactoryPromise) {
      this.sharpFactoryPromise = import('sharp')
        .then((mod: any) => mod.default ?? mod)
        .catch(() => {
          this.sharpFactoryPromise = null;
          throw new Error(
            '[unplugin-imagemin] `mode: "sharp"` requires the optional `sharp` package. Install it via `pnpm add -D sharp` or use the default `mode: "squoosh"`.',
          );
        });
    }
    return this.sharpFactoryPromise;
  }

  async compressBatch(
    items: CompressAssetInput[],
  ): Promise<{ outputs: CompressAssetOutput[]; report: CompressionReport }> {
    const batchStart = performance.now();
    this.expectedPoolSize = Math.max(1, items.length);

    try {
      const outputs = await Promise.all(
        items.map((item) => this.limit(() => this.compressOne(item))),
      );
      await this.cache?.flush();

      const report = this.buildBatchReport(
        outputs.map((o) => o.record),
        batchStart,
      );
      this.logger.logSummary(report);
      if (this.options.onComplete) {
        await this.options.onComplete(report);
      }

      return { outputs, report };
    } finally {
      await this.dispose();
    }
  }

  private buildBatchReport(
    records: CompressionRecord[],
    batchStart: number,
  ): CompressionReport {
    let compressedCount = 0;
    let cachedCount = 0;
    let skippedCount = 0;
    let convertedCount = 0;
    let originalBytes = 0;
    let compressedBytes = 0;

    for (const rec of records) {
      originalBytes += rec.originalSize;
      compressedBytes += rec.compressedSize;
      if (rec.skipped) {
        skippedCount += 1;
      } else {
        if (rec.cached) {
          cachedCount += 1;
        } else {
          compressedCount += 1;
        }
        if (rec.converted) convertedCount += 1;
      }
      this.logger.logRecord(rec);
    }

    const savedBytes = originalBytes - compressedBytes;
    return {
      mode: this.options.mode,
      files: records,
      totalFiles: records.length,
      compressedCount,
      cachedCount,
      skippedCount,
      convertedCount,
      originalBytes,
      compressedBytes,
      savedBytes,
      savedRatio: originalBytes > 0 ? savedBytes / originalBytes : 0,
      durationMs: performance.now() - batchStart,
    };
  }

  private selectEffectiveBuffer(
    candidate: Buffer,
    fallbackSource: Buffer,
    converted: boolean,
  ): Buffer {
    if (
      !converted &&
      this.options.skipLarger &&
      candidate.byteLength >= fallbackSource.byteLength
    ) {
      return fallbackSource;
    }
    return candidate;
  }

  private async readDiskStat(diskPath?: string): Promise<DiskStatInfo | null> {
    if (!diskPath) return null;
    const st = await fs.stat(diskPath).catch(() => null);
    if (!st || !st.isFile()) return null;
    return { mtimeMs: st.mtimeMs, size: st.size };
  }

  private async tryL1StatCache(
    item: CompressAssetInput,
    diskStat: DiskStatInfo | null,
    planSignature: string,
    newFileName: string,
    converted: boolean,
    itemStart: number,
  ): Promise<CompressAssetOutput | null> {
    if (!this.cache || !item.diskPath || !diskStat) return null;

    const l1Hit = await this.cache.getByFileStat(
      item.diskPath,
      diskStat.mtimeMs,
      diskStat.size,
      planSignature,
    );
    if (!l1Hit) return null;

    const shouldKeepOriginal =
      !converted &&
      this.options.skipLarger &&
      l1Hit.byteLength >= diskStat.size;
    const finalBuf = shouldKeepOriginal
      ? await this.readInputBuffer(item)
      : l1Hit;

    return this.buildCompletedOutput({
      fileName: item.fileName,
      newFileName,
      buffer: finalBuf,
      originalSize: diskStat.size,
      cached: true,
      converted,
      startMs: itemStart,
    });
  }

  async compressOne(item: CompressAssetInput): Promise<CompressAssetOutput> {
    const itemStart = performance.now();
    const sourceExt = normalizeExt(item.fileName);
    if (sourceExt === 'svg' && this.options.svgo === false) {
      const rawBuf = await this.readInputBuffer(item);
      return this.makeSkippedOutput(item.fileName, rawBuf, itemStart);
    }

    const { targetExt, converted } = resolveTargetFormat(
      sourceExt,
      this.options,
    );
    const newFileName = converted
      ? swapExtension(item.fileName, targetExt)
      : item.fileName;
    const plan = buildExecutionPlan(sourceExt, targetExt, this.options);
    const diskStat = await this.readDiskStat(item.diskPath);

    if (!item.source && diskStat && diskStat.size < this.options.minSize) {
      const rawBuf = await this.readInputBuffer(item);
      return this.makeSkippedOutput(item.fileName, rawBuf, itemStart);
    }

    const l1Result = await this.tryL1StatCache(
      item,
      diskStat,
      plan.signature,
      newFileName,
      converted,
      itemStart,
    );
    if (l1Result) return l1Result;

    const sourceBuffer = await this.readInputBuffer(item);
    if (!this.validateSourceBuffer(sourceBuffer, sourceExt, item.fileName)) {
      return this.makeSkippedOutput(item.fileName, sourceBuffer, itemStart);
    }

    return this.compressBufferWithCache({
      item,
      sourceBuffer,
      diskStat,
      plan,
      newFileName,
      converted,
      itemStart,
    });
  }

  private validateSourceBuffer(
    sourceBuffer: Buffer,
    sourceExt: string,
    fileName: string,
  ): boolean {
    const len = sourceBuffer.byteLength;
    if (len === 0 || len < this.options.minSize) return false;
    if (
      sourceExt !== 'svg' &&
      !looksLikeValidRasterHeader(sourceBuffer, sourceExt)
    ) {
      this.logger.warn(
        `Skipping "${fileName}": file bytes do not match valid ${sourceExt.toUpperCase()} header`,
      );
      return false;
    }
    return true;
  }

  private async compressBufferWithCache(params: {
    item: CompressAssetInput;
    sourceBuffer: Buffer;
    diskStat: DiskStatInfo | null;
    plan: ExecutionPlan;
    newFileName: string;
    converted: boolean;
    itemStart: number;
  }): Promise<CompressAssetOutput> {
    const {
      item,
      sourceBuffer,
      diskStat,
      plan,
      newFileName,
      converted,
      itemStart,
    } = params;
    const blobKey = computeBlobKey(sha256Buffer(sourceBuffer), plan.signature);
    const statMeta =
      item.diskPath && diskStat
        ? {
            filePath: item.diskPath,
            mtimeMs: diskStat.mtimeMs,
            size: diskStat.size,
            planSignature: plan.signature,
          }
        : undefined;

    if (this.cache) {
      const l2Hit = await this.cache.getByBlobKey(blobKey, statMeta);
      if (l2Hit) {
        return this.buildCompletedOutput({
          fileName: item.fileName,
          newFileName,
          buffer: this.selectEffectiveBuffer(l2Hit, sourceBuffer, converted),
          originalSize: sourceBuffer.byteLength,
          cached: true,
          converted,
          startMs: itemStart,
        });
      }
    }

    const encoded = await this.runDeduplicated(
      blobKey,
      sourceBuffer,
      plan,
      item.fileName,
    );
    if (!encoded.buffer) {
      return this.makeSkippedOutput(item.fileName, sourceBuffer, itemStart);
    }

    const finalBuffer = this.selectEffectiveBuffer(
      encoded.buffer,
      sourceBuffer,
      converted,
    );
    if (this.cache) {
      await this.cache.set(blobKey, finalBuffer, statMeta);
    }

    return this.buildCompletedOutput({
      fileName: item.fileName,
      newFileName,
      buffer: finalBuffer,
      originalSize: sourceBuffer.byteLength,
      cached: encoded.reusedInflight,
      converted,
      startMs: itemStart,
    });
  }

  private async runDeduplicated(
    blobKey: string,
    sourceBuffer: Buffer,
    plan: ExecutionPlan,
    fileName: string,
  ): Promise<{ buffer: Buffer | null; reusedInflight: boolean }> {
    let pending = this.inflight.get(blobKey);
    const reusedInflight = Boolean(pending);
    if (!pending) {
      pending = this.executePlan(sourceBuffer, plan, fileName).finally(() => {
        this.inflight.delete(blobKey);
      });
      this.inflight.set(blobKey, pending);
    }

    try {
      return { buffer: await pending, reusedInflight };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Failed to compress "${fileName}": ${msg}`);
      return { buffer: null, reusedInflight: false };
    }
  }

  private buildCompletedOutput(params: {
    fileName: string;
    newFileName: string;
    buffer: Buffer;
    originalSize: number;
    cached: boolean;
    converted: boolean;
    startMs: number;
  }): CompressAssetOutput {
    return {
      fileName: params.fileName,
      newFileName: params.newFileName,
      buffer: params.buffer,
      record: {
        fileName: params.fileName,
        newFileName: params.newFileName,
        originalSize: params.originalSize,
        compressedSize: params.buffer.byteLength,
        cached: params.cached,
        skipped: false,
        converted: params.converted,
        durationMs: performance.now() - params.startMs,
      },
    };
  }

  private async readInputBuffer(item: CompressAssetInput): Promise<Buffer> {
    if (item.source !== undefined) {
      if (Buffer.isBuffer(item.source)) return item.source;
      if (typeof item.source === 'string') {
        return Buffer.from(item.source, 'utf8');
      }
      return Buffer.from(
        item.source.buffer,
        item.source.byteOffset,
        item.source.byteLength,
      );
    }
    if (item.diskPath) {
      return fs.readFile(item.diskPath);
    }
    throw new Error(
      `[unplugin-imagemin] Neither in-memory source nor diskPath provided for "${item.fileName}"`,
    );
  }

  private makeSkippedOutput(
    fileName: string,
    buffer: Buffer,
    startMs: number,
  ): CompressAssetOutput {
    return {
      fileName,
      newFileName: fileName,
      buffer,
      record: {
        fileName,
        newFileName: fileName,
        originalSize: buffer.byteLength,
        compressedSize: buffer.byteLength,
        cached: false,
        skipped: true,
        converted: false,
        durationMs: performance.now() - startMs,
      },
    };
  }

  private async executePlan(
    sourceBuffer: Buffer,
    plan: ExecutionPlan,
    fileName: string,
  ): Promise<Buffer> {
    switch (plan.kind) {
      case 'svgo':
        return this.runSvgo(sourceBuffer, plan, fileName);
      case 'sharp':
        return this.runSharp(sourceBuffer, plan);
      case 'squoosh':
      default:
        return this.runSquoosh(sourceBuffer, plan);
    }
  }

  private runSvgo(
    sourceBuffer: Buffer,
    plan: SvgoExecutionPlan,
    fileName: string,
  ): Buffer {
    if (plan.svgoConfig === false) {
      return sourceBuffer;
    }
    const svgText = sourceBuffer.toString('utf8');
    if (!svgText.trimStart().startsWith('<')) {
      throw new Error('Invalid SVG markup');
    }
    const optimized = optimizeSvg(svgText, {
      path: fileName,
      ...plan.svgoConfig,
    });
    return Buffer.from(optimized.data, 'utf8');
  }

  private async runSquoosh(
    sourceBuffer: Buffer,
    plan: SquooshExecutionPlan,
  ): Promise<Buffer> {
    const pool = this.getSquooshPool();
    const inputView = new Uint8Array(
      sourceBuffer.buffer,
      sourceBuffer.byteOffset,
      sourceBuffer.byteLength,
    );

    if (typeof pool.process === 'function') {
      const processed = await pool.process({
        file: inputView,
        preprocess: plan.preprocess as Record<string, unknown> | undefined,
        encode: { [plan.encoderKey]: plan.encoderOptions },
      });
      const out = processed[plan.encoderKey];
      if (!out?.binary) {
        throw new Error(`Squoosh returned empty result for ${plan.encoderKey}`);
      }
      return Buffer.from(
        out.binary.buffer,
        out.binary.byteOffset,
        out.binary.byteLength,
      );
    }

    const image = pool.ingestImage(inputView);
    image.decoded?.catch(() => {});
    if (plan.preprocess) {
      await image.preprocess(plan.preprocess as Record<string, unknown>);
    }
    await image.encode({ [plan.encoderKey]: plan.encoderOptions });
    const out = await image.encodedWith[plan.encoderKey];
    if (!out?.binary) {
      throw new Error(`Squoosh returned empty result for ${plan.encoderKey}`);
    }
    return Buffer.from(
      out.binary.buffer,
      out.binary.byteOffset,
      out.binary.byteLength,
    );
  }

  private async runSharp(
    sourceBuffer: Buffer,
    plan: SharpExecutionPlan,
  ): Promise<Buffer> {
    const sharp = await this.getSharp();
    let pipeline = sharp(sourceBuffer);

    if (plan.preprocess?.rotate?.numRotations) {
      const angle =
        (((plan.preprocess.rotate.numRotations * 90) % 360) + 360) % 360;
      if (angle !== 0) {
        pipeline = pipeline.rotate(angle);
      }
    }

    if (plan.preprocess?.resize) {
      const { width, height } = plan.preprocess.resize;
      if (width || height) {
        pipeline = pipeline.resize({
          width,
          height,
          fit: width && height ? 'fill' : 'inside',
        });
      }
    }

    pipeline = pipeline[plan.formatMethod](plan.formatOptions);
    return pipeline.toBuffer();
  }

  async dispose(): Promise<void> {
    if (this.squooshPool) {
      const pool = this.squooshPool;
      this.squooshPool = null;
      await pool.close().catch(() => {});
    }
  }
}

/**
 * Standalone programmatic helper to compress or convert a single image Buffer.
 */
export async function compressImageBuffer(
  buffer: Buffer | Uint8Array,
  fileName: string,
  rawOptions?: PluginOptions,
): Promise<CompressAssetOutput> {
  const { normalizePluginOptions } = await import('./options');
  const normalized = normalizePluginOptions({
    cache: false,
    verbose: false,
    ...rawOptions,
  });
  const cacheDir =
    normalized.cacheLocation ??
    `${process.cwd()}/node_modules/.cache/unplugin-imagemin`;
  const engine = new CompressionEngine(normalized, cacheDir);
  try {
    const { outputs } = await engine.compressBatch([
      { fileName, source: buffer },
    ]);
    return outputs[0];
  } finally {
    await engine.dispose();
  }
}
