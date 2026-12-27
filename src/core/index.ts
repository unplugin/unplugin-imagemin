import { Buffer } from 'node:buffer';
import fs from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'pathe';
import { createUnplugin } from 'unplugin';

import {
  CompressionEngine,
  compressImageBuffer,
  type CompressAssetInput,
  type CompressAssetOutput,
} from './engine';
import { createAssetFilter, normalizePluginOptions } from './options';
import {
  createReferenceRewriter,
  isRewritableTextFile,
  type CompiledRewriter,
} from './rewriter';
import type { NormalizedPluginOptions, PluginOptions } from './types';

interface BundleAssetLike {
  type: 'asset';
  fileName: string;
  name?: string;
  names?: string[];
  originalFileName?: string | null;
  originalFileNames?: string[];
  source: string | Uint8Array;
}

interface BundleChunkLike {
  type: 'chunk';
  fileName: string;
  code: string;
  viteMetadata?: {
    importedAssets?: Set<string>;
  };
}

type BundleItemLike = BundleAssetLike | BundleChunkLike;

interface RuntimeContext {
  root: string;
  outDir: string;
  publicDir: string | false;
  copyPublicDir: boolean;
  isSsr: boolean;
  cacheDir: string;
  emittedBundleFiles: Set<string>;
}

interface RollupPluginContextLike {
  emitFile?: (emittedFile: {
    type: 'asset';
    fileName: string;
    name?: string;
    originalFileName?: string;
    source: string | Uint8Array;
  }) => string;
  environment?: {
    name?: string;
    config?: {
      consumer?: string;
    };
  };
}

function safeReadConfigProp<T>(reader: () => T, fallback: T): T {
  try {
    const val = reader();
    return val === undefined ? fallback : val;
  } catch {
    return fallback;
  }
}
function resolveCacheDir(
  root: string,
  options: NormalizedPluginOptions,
): string {
  if (options.cacheLocation) {
    return resolve(root, options.cacheLocation);
  }
  return join(root, 'node_modules', '.cache', 'unplugin-imagemin');
}

function resolveRollupOutputDir(root: string, outputOptions: any): string {
  if (outputOptions?.dir) {
    return resolve(root, outputOptions.dir);
  }
  if (outputOptions?.file) {
    return dirname(resolve(root, outputOptions.file));
  }
  return resolve(root, 'dist');
}

async function collectFilesFromDir(dir: string): Promise<string[]> {
  const results: string[] = [];
  const entries = await fs
    .readdir(dir, { withFileTypes: true })
    .catch(() => null);
  if (!entries) return results;

  await Promise.all(
    entries.map(async (entry) => {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        const nested = await collectFilesFromDir(fullPath);
        results.push(...nested);
      } else if (entry.isFile()) {
        results.push(fullPath);
      }
    }),
  );

  return results;
}

function collectRollupInputs(
  bundle: Record<string, BundleItemLike>,
  filter: (id: string) => boolean,
  runtime: RuntimeContext,
) {
  const inputs: CompressAssetInput[] = [];
  const assetKeyByFileName = new Map<
    string,
    { key: string; asset: BundleAssetLike }
  >();

  for (const [key, item] of Object.entries(bundle)) {
    runtime.emittedBundleFiles.add(key.replace(/\\/g, '/'));
    if (item.type === 'asset') {
      const fileName = item.fileName || key;
      if (filter(fileName)) {
        const origFile =
          item.originalFileNames?.[0] ?? item.originalFileName ?? undefined;
        inputs.push({
          fileName,
          source: item.source,
          diskPath: origFile ? resolve(runtime.root, origFile) : undefined,
        });
        assetKeyByFileName.set(fileName, { key, asset: item });
      }
    }
  }

  return { inputs, assetKeyByFileName };
}

function emitConvertedRollupAsset(
  pluginContext: RollupPluginContextLike | undefined,
  bundle: Record<string, BundleItemLike>,
  bundleKey: string,
  asset: BundleAssetLike,
  newFileName: string,
  nextSource: string | Uint8Array,
  keepOriginal: boolean,
): void {
  if (!keepOriginal) {
    delete bundle[bundleKey];
  }

  if (typeof pluginContext?.emitFile === 'function') {
    pluginContext.emitFile({
      type: 'asset',
      fileName: newFileName,
      name: asset.name,
      originalFileName:
        asset.originalFileNames?.[0] ?? asset.originalFileName ?? undefined,
      source: nextSource,
    });
  } else {
    bundle[newFileName] = {
      ...asset,
      fileName: newFileName,
      source: nextSource,
    };
  }
}

function rewriteBundleItem(
  item: BundleItemLike,
  rewriter: CompiledRewriter,
  renameMap: ReadonlyMap<string, string>,
): void {
  if (item.type === 'chunk') {
    item.code = rewriter.rewrite(item.code);
    if (item.viteMetadata?.importedAssets) {
      const updatedSet = new Set<string>();
      for (const imported of item.viteMetadata.importedAssets) {
        updatedSet.add(renameMap.get(imported) ?? imported);
      }
      item.viteMetadata.importedAssets = updatedSet;
    }
    return;
  }

  if (isRewritableTextFile(item.fileName)) {
    const text =
      typeof item.source === 'string'
        ? item.source
        : Buffer.from(item.source).toString('utf8');
    const rewritten = rewriter.rewrite(text);
    if (rewritten !== text) {
      item.source = rewritten;
    }
  }
}

async function processRollupLikeBundle(
  pluginContext: RollupPluginContextLike | undefined,
  bundle: Record<string, BundleItemLike>,
  options: NormalizedPluginOptions,
  filter: (id: string) => boolean,
  runtime: RuntimeContext,
): Promise<void> {
  const { inputs, assetKeyByFileName } = collectRollupInputs(
    bundle,
    filter,
    runtime,
  );
  if (inputs.length === 0) return;

  const engine = new CompressionEngine(options, runtime.cacheDir);
  const { outputs } = await engine.compressBatch(inputs);
  const renameMap = new Map<string, string>();

  for (const out of outputs) {
    const found = !out.record.skipped
      ? assetKeyByFileName.get(out.fileName)
      : undefined;
    if (found) {
      const nextSource = out.newFileName.endsWith('.svg')
        ? out.buffer.toString('utf8')
        : new Uint8Array(
            out.buffer.buffer,
            out.buffer.byteOffset,
            out.buffer.byteLength,
          );

      if (out.newFileName !== out.fileName) {
        renameMap.set(out.fileName, out.newFileName);
        runtime.emittedBundleFiles.add(out.newFileName.replace(/\\/g, '/'));
        emitConvertedRollupAsset(
          pluginContext,
          bundle,
          found.key,
          found.asset,
          out.newFileName,
          nextSource,
          options.keepOriginal,
        );
      } else {
        found.asset.source = nextSource;
      }
    }
  }

  if (renameMap.size > 0) {
    const rewriter = createReferenceRewriter(renameMap);
    for (const item of Object.values(bundle)) {
      rewriteBundleItem(item, rewriter, renameMap);
    }
  }
}

async function collectDiskDirectoryInputs(
  targetDir: string,
  sourceOriginDir: string | null,
  filter: (id: string) => boolean,
  runtime: RuntimeContext,
): Promise<Array<CompressAssetInput & { outFilePath: string }>> {
  const scanBase = sourceOriginDir ?? targetDir;
  const discoveredFiles = await collectFilesFromDir(scanBase);
  if (discoveredFiles.length === 0) return [];

  const candidates = await Promise.all(
    discoveredFiles.map(async (srcFile) => {
      const relPath = relative(scanBase, srcFile).replace(/\\/g, '/');
      if (runtime.emittedBundleFiles.has(relPath) || !filter(relPath)) {
        return null;
      }
      const outFilePath = resolve(targetDir, relPath);
      const outExists = await fs
        .stat(outFilePath)
        .then((s) => s.isFile())
        .catch(() => false);
      if (!outExists) return null;

      return {
        fileName: relPath,
        diskPath: sourceOriginDir ? srcFile : outFilePath,
        outFilePath,
      };
    }),
  );

  return candidates.filter((c): c is NonNullable<typeof c> => c !== null);
}

async function processStaticDiskDirectory(
  targetDir: string,
  sourceOriginDir: string | null,
  options: NormalizedPluginOptions,
  filter: (id: string) => boolean,
  runtime: RuntimeContext,
  rewriteRootDir?: string,
): Promise<void> {
  const inputs = await collectDiskDirectoryInputs(
    targetDir,
    sourceOriginDir,
    filter,
    runtime,
  );
  if (inputs.length === 0) return;

  const engine = new CompressionEngine(options, runtime.cacheDir);
  const { outputs } = await engine.compressBatch(inputs);
  const outPathByFileName = new Map(
    inputs.map((i) => [i.fileName, i.outFilePath]),
  );
  const renameMap = new Map<string, string>();

  await Promise.all(
    outputs.map(async (out) => {
      const oldDiskPath = !out.record.skipped
        ? outPathByFileName.get(out.fileName)
        : undefined;
      if (!oldDiskPath) return;

      if (out.newFileName !== out.fileName) {
        const newDiskPath = resolve(targetDir, out.newFileName);
        await fs.mkdir(dirname(newDiskPath), { recursive: true });
        await fs.writeFile(newDiskPath, out.buffer);
        if (!options.keepOriginal) {
          await fs.unlink(oldDiskPath).catch(() => {});
        }
        renameMap.set(out.fileName, out.newFileName);
      } else {
        await fs.writeFile(oldDiskPath, out.buffer);
      }
    }),
  );

  if (renameMap.size > 0 && rewriteRootDir) {
    const rewriter = createReferenceRewriter(renameMap);
    const allOutFiles = await collectFilesFromDir(rewriteRootDir);
    await Promise.all(
      allOutFiles
        .filter((f) => isRewritableTextFile(f))
        .map(async (textFile) => {
          const content = await fs.readFile(textFile, 'utf8').catch(() => null);
          if (content) {
            const updated = rewriter.rewrite(content);
            if (updated !== content) {
              await fs.writeFile(textFile, updated, 'utf8');
            }
          }
        }),
    );
  }
}

function extractWebpackAssetBuffer(sourceObj: any): Buffer {
  if (typeof sourceObj.buffer === 'function') {
    return sourceObj.buffer();
  }
  const raw = sourceObj.source();
  return Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), 'utf8');
}

function applyWebpackOutput(
  compilation: any,
  RawSourceCtor: new (buf: Buffer | string) => any,
  out: CompressAssetOutput,
  keepOriginal: boolean,
  renameMap: Map<string, string>,
): void {
  const payload = out.newFileName.endsWith('.svg')
    ? out.buffer.toString('utf8')
    : out.buffer;
  const newSource = new RawSourceCtor(payload);

  if (out.newFileName === out.fileName) {
    compilation.updateAsset(out.fileName, newSource);
    return;
  }

  renameMap.set(out.fileName, out.newFileName);
  if (keepOriginal) {
    compilation.emitAsset(out.newFileName, newSource);
  } else if (typeof compilation.renameAsset === 'function') {
    compilation.updateAsset(out.fileName, newSource);
    compilation.renameAsset(out.fileName, out.newFileName);
  } else {
    compilation.emitAsset(out.newFileName, newSource);
    compilation.deleteAsset(out.fileName);
  }
}

function rewriteWebpackAssets(
  compilation: any,
  RawSourceCtor: new (buf: Buffer | string) => any,
  renameMap: ReadonlyMap<string, string>,
): void {
  if (renameMap.size === 0 || typeof compilation.getAssets !== 'function') {
    return;
  }
  const rewriter = createReferenceRewriter(renameMap);
  const currentAssets: Array<{ name: string; source: any }> =
    compilation.getAssets();

  for (const asset of currentAssets) {
    if (isRewritableTextFile(asset.name)) {
      const raw = asset.source.source();
      const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
      const updated = rewriter.rewrite(text);
      if (updated !== text) {
        compilation.updateAsset(
          asset.name,
          new RawSourceCtor(Buffer.from(updated, 'utf8')),
        );
      }
    }
  }
}

function createRawSourceConstructor(compiler: any) {
  if (compiler.webpack?.sources?.RawSource) {
    return compiler.webpack.sources.RawSource;
  }
  return class FallbackRawSource {
    private readonly _buf: Buffer;

    constructor(buf: Buffer | string) {
      this._buf = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
    }

    source() {
      return this._buf;
    }

    buffer() {
      return this._buf;
    }

    size() {
      return this._buf.byteLength;
    }
  };
}

function shouldRunForWebpackMode(
  compilerMode: string | undefined,
  apply: NormalizedPluginOptions['apply'],
): boolean {
  if (apply === 'both') return true;
  const isDev = compilerMode === 'development';
  return apply === 'serve' ? isDev : !isDev;
}

async function processConfiguredExtraDirs(
  options: NormalizedPluginOptions,
  filter: (id: string) => boolean,
  runtime: RuntimeContext,
): Promise<void> {
  if (options.dirs.length === 0) return;
  await Promise.all(
    options.dirs.map((extraDir) =>
      processStaticDiskDirectory(
        resolve(runtime.root, extraDir),
        null,
        options,
        filter,
        runtime,
        runtime.outDir,
      ),
    ),
  );
}

/**
 * Programmatically compress/convert all matching images inside an output directory on disk.
 */
export async function compressDirectory(
  targetDir: string,
  rawOptions: PluginOptions = {},
): Promise<void> {
  const options = normalizePluginOptions(rawOptions);
  const filter = createAssetFilter(options);
  const resolvedDir = resolve(process.cwd(), targetDir);
  const runtime: RuntimeContext = {
    root: process.cwd(),
    outDir: resolvedDir,
    publicDir: false,
    copyPublicDir: false,
    isSsr: false,
    cacheDir: resolveCacheDir(process.cwd(), options),
    emittedBundleFiles: new Set<string>(),
  };
  await processStaticDiskDirectory(
    resolvedDir,
    null,
    options,
    filter,
    runtime,
    resolvedDir,
  );
}

function setupWebpackLikeCompiler(
  compiler: any,
  options: NormalizedPluginOptions,
  filter: (id: string) => boolean,
): void {
  const PLUGIN_NAME = 'unplugin-imagemin';
  if (!shouldRunForWebpackMode(compiler.options?.mode, options.apply)) {
    return;
  }

  const root = compiler.context || process.cwd();
  const outDir = compiler.options?.output?.path
    ? resolve(root, compiler.options.output.path)
    : resolve(root, 'dist');
  const cacheDir = resolveCacheDir(root, options);
  const RawSourceCtor = createRawSourceConstructor(compiler);
  const emittedSet = new Set<string>();

  compiler.hooks.thisCompilation.tap(PLUGIN_NAME, (compilation: any) => {
    const stage =
      compiler.webpack?.Compilation?.PROCESS_ASSETS_STAGE_OPTIMIZE_SIZE ??
      compilation.constructor?.PROCESS_ASSETS_STAGE_OPTIMIZE_SIZE ??
      400;

    compilation.hooks.processAssets.tapPromise(
      { name: PLUGIN_NAME, stage },
      async () => {
        const assets: Array<{ name: string; source: any; info?: any }> =
          typeof compilation.getAssets === 'function'
            ? compilation.getAssets()
            : Object.entries(compilation.assets || {}).map(
                ([name, source]) => ({ name, source }),
              );

        const inputs: CompressAssetInput[] = [];
        for (const asset of assets) {
          if (filter(asset.name)) {
            inputs.push({
              fileName: asset.name,
              source: extractWebpackAssetBuffer(asset.source),
              diskPath: asset.info?.sourceFilename
                ? resolve(root, asset.info.sourceFilename)
                : undefined,
            });
          }
        }

        if (inputs.length === 0) return;

        const engine = new CompressionEngine(options, cacheDir);
        const { outputs } = await engine.compressBatch(inputs);
        const renameMap = new Map<string, string>();

        for (const out of outputs) {
          emittedSet.add(out.newFileName.replace(/\\/g, '/'));
          if (!out.record.skipped) {
            applyWebpackOutput(
              compilation,
              RawSourceCtor,
              out,
              options.keepOriginal,
              renameMap,
            );
          }
        }

        rewriteWebpackAssets(compilation, RawSourceCtor, renameMap);
      },
    );
  });

  if (options.dirs.length > 0 && compiler.hooks?.afterEmit) {
    compiler.hooks.afterEmit.tapPromise(PLUGIN_NAME, async () => {
      const runtime: RuntimeContext = {
        root,
        outDir,
        publicDir: false,
        copyPublicDir: false,
        isSsr: false,
        cacheDir,
        emittedBundleFiles: emittedSet,
      };
      await processConfiguredExtraDirs(options, filter, runtime);
    });
  }
}

function resolveEsbuildOutDir(
  root: string,
  initialOptions: any,
): string | null {
  if (initialOptions.outdir) {
    return resolve(root, initialOptions.outdir);
  }
  if (initialOptions.outfile) {
    return dirname(resolve(root, initialOptions.outfile));
  }
  return null;
}

async function processEsbuildMemoryFiles(
  outputFiles: Array<{ path: string; contents: Uint8Array; text: string }>,
  outDir: string,
  cacheDir: string,
  options: NormalizedPluginOptions,
  filter: (id: string) => boolean,
): Promise<void> {
  const inputs: CompressAssetInput[] = [];
  const fileByRel = new Map<string, (typeof outputFiles)[number]>();

  for (const outFile of outputFiles) {
    const rel = relative(outDir, outFile.path).replace(/\\/g, '/');
    if (filter(rel)) {
      inputs.push({ fileName: rel, source: outFile.contents });
      fileByRel.set(rel, outFile);
    }
  }
  if (inputs.length === 0) return;

  const engine = new CompressionEngine(options, cacheDir);
  const { outputs } = await engine.compressBatch(inputs);
  const renameMap = new Map<string, string>();

  for (const out of outputs) {
    const entry = !out.record.skipped ? fileByRel.get(out.fileName) : undefined;
    if (entry) {
      const nextBytes = new Uint8Array(
        out.buffer.buffer,
        out.buffer.byteOffset,
        out.buffer.byteLength,
      );
      if (out.newFileName !== out.fileName) {
        renameMap.set(out.fileName, out.newFileName);
        const newAbsPath = resolve(outDir, out.newFileName);
        if (options.keepOriginal) {
          outputFiles.push({
            ...entry,
            path: newAbsPath,
            contents: nextBytes,
            get text() {
              return Buffer.from(nextBytes).toString('utf8');
            },
          });
        } else {
          entry.path = newAbsPath;
          entry.contents = nextBytes;
        }
      } else {
        entry.contents = nextBytes;
      }
    }
  }

  if (renameMap.size > 0) {
    const rewriter = createReferenceRewriter(renameMap);
    for (const outFile of outputFiles) {
      if (isRewritableTextFile(outFile.path)) {
        const text = Buffer.from(outFile.contents).toString('utf8');
        const updated = rewriter.rewrite(text);
        if (updated !== text) {
          outFile.contents = new Uint8Array(Buffer.from(updated, 'utf8'));
        }
      }
    }
  }
}

async function processFarmResources(
  param: any,
  options: NormalizedPluginOptions,
  filter: (id: string) => boolean,
) {
  const resourcesMap = param?.resourcesMap;
  if (!resourcesMap) return {};

  const root = param.config?.root || process.cwd();
  const cacheDir = resolveCacheDir(root, options);
  const inputs: CompressAssetInput[] = [];

  for (const [key, resource] of Object.entries<any>(resourcesMap)) {
    const name = resource.name || key;
    if (!resource.emitted && filter(name)) {
      inputs.push({ fileName: name, source: Buffer.from(resource.bytes) });
    }
  }
  if (inputs.length === 0) return resourcesMap;

  const engine = new CompressionEngine(options, cacheDir);
  const { outputs } = await engine.compressBatch(inputs);
  const renameMap = new Map<string, string>();

  for (const out of outputs) {
    const resource = !out.record.skipped
      ? resourcesMap[out.fileName]
      : undefined;
    if (resource) {
      const nextBytes = Array.from(out.buffer);
      if (out.newFileName !== out.fileName) {
        renameMap.set(out.fileName, out.newFileName);
        if (!options.keepOriginal) {
          delete resourcesMap[out.fileName];
        }
        resourcesMap[out.newFileName] = {
          ...resource,
          name: out.newFileName,
          bytes: nextBytes,
          resourceType:
            out.newFileName.split('.').pop() || resource.resourceType,
        };
      } else {
        resource.bytes = nextBytes;
      }
    }
  }

  if (renameMap.size > 0) {
    const rewriter = createReferenceRewriter(renameMap);
    for (const resource of Object.values<any>(resourcesMap)) {
      if (isRewritableTextFile(resource.name)) {
        const text = Buffer.from(resource.bytes).toString('utf8');
        const updated = rewriter.rewrite(text);
        if (updated !== text) {
          resource.bytes = Array.from(Buffer.from(updated, 'utf8'));
        }
      }
    }
  }

  return resourcesMap;
}

export const plugin = createUnplugin<PluginOptions | undefined, false>(
  (rawOptions = {}) => {
    const options = normalizePluginOptions(rawOptions);
    const filter = createAssetFilter(options);

    const createDefaultRuntime = (root = process.cwd()): RuntimeContext => ({
      root,
      outDir: resolve(root, 'dist'),
      publicDir: false,
      copyPublicDir: false,
      isSsr: false,
      cacheDir: resolveCacheDir(root, options),
      emittedBundleFiles: new Set<string>(),
    });

    let viteRuntime = createDefaultRuntime();
    let rollupRuntime = createDefaultRuntime();

    return {
      name: 'unplugin-imagemin',

      vite: {
        apply: options.apply === 'both' ? undefined : options.apply,
        enforce: 'post',
        configResolved(config: any) {
          const root =
            safeReadConfigProp(() => config.root, '') || process.cwd();
          const rawOutDir =
            safeReadConfigProp(() => config.build?.outDir, 'dist') || 'dist';
          const outDir = resolve(root, rawOutDir);
          const publicDir = safeReadConfigProp(
            () => config.publicDir || false,
            false as string | false,
          );
          const copyPublicDir = safeReadConfigProp(
            () => config.build?.copyPublicDir !== false,
            true,
          );
          const isSsr = safeReadConfigProp(
            () => Boolean(config.build?.ssr),
            false,
          );
          viteRuntime = {
            root,
            outDir,
            publicDir,
            copyPublicDir,
            isSsr,
            cacheDir: resolveCacheDir(root, options),
            emittedBundleFiles: new Set<string>(),
          };
        },
        generateBundle: {
          order: 'post',
          async handler(_outputOptions: any, bundle: any) {
            const ctx = this as unknown as RollupPluginContextLike;
            if (ctx?.environment?.config?.consumer === 'server') return;
            await processRollupLikeBundle(
              ctx,
              bundle as Record<string, BundleItemLike>,
              options,
              filter,
              viteRuntime,
            );
          },
        },
        closeBundle: {
          order: 'post',
          async handler() {
            const envConsumer = (this as any)?.environment?.config?.consumer;
            if (envConsumer === 'server' || viteRuntime.isSsr) return;

            if (
              options.publicDir &&
              viteRuntime.copyPublicDir &&
              viteRuntime.publicDir
            ) {
              await processStaticDiskDirectory(
                viteRuntime.outDir,
                viteRuntime.publicDir,
                options,
                filter,
                viteRuntime,
                viteRuntime.outDir,
              );
            }

            await processConfiguredExtraDirs(options, filter, viteRuntime);
          },
        },
      },

      rollup: {
        generateBundle: {
          order: 'post',
          async handler(outputOptions: any, bundle: any) {
            const root = process.cwd();
            rollupRuntime = {
              ...createDefaultRuntime(root),
              outDir: resolveRollupOutputDir(root, outputOptions),
            };
            await processRollupLikeBundle(
              this as unknown as RollupPluginContextLike,
              bundle as Record<string, BundleItemLike>,
              options,
              filter,
              rollupRuntime,
            );
          },
        },
        async writeBundle() {
          await processConfiguredExtraDirs(options, filter, rollupRuntime);
        },
      },

      rolldown: {
        generateBundle: {
          order: 'post',
          async handler(outputOptions: any, bundle: any) {
            const root = process.cwd();
            rollupRuntime = {
              ...createDefaultRuntime(root),
              outDir: resolveRollupOutputDir(root, outputOptions),
            };
            await processRollupLikeBundle(
              this as unknown as RollupPluginContextLike,
              bundle as Record<string, BundleItemLike>,
              options,
              filter,
              rollupRuntime,
            );
          },
        },
        async writeBundle() {
          await processConfiguredExtraDirs(options, filter, rollupRuntime);
        },
      },

      webpack(compiler) {
        setupWebpackLikeCompiler(compiler, options, filter);
      },

      rspack(compiler) {
        setupWebpackLikeCompiler(compiler, options, filter);
      },

      esbuild: {
        setup(build) {
          const root = build.initialOptions.absWorkingDir || process.cwd();
          const cacheDir = resolveCacheDir(root, options);

          build.onEnd(async (result) => {
            if (result.errors && result.errors.length > 0) return;

            if (
              build.initialOptions.write === false &&
              Array.isArray(result.outputFiles)
            ) {
              const outDir =
                resolveEsbuildOutDir(root, build.initialOptions) ??
                resolve(root, 'dist');
              await processEsbuildMemoryFiles(
                result.outputFiles,
                outDir,
                cacheDir,
                options,
                filter,
              );
              return;
            }

            const targetOutDir = resolveEsbuildOutDir(
              root,
              build.initialOptions,
            );
            if (!targetOutDir) return;

            const runtime = {
              ...createDefaultRuntime(root),
              outDir: targetOutDir,
              cacheDir,
            };
            await processStaticDiskDirectory(
              targetOutDir,
              null,
              options,
              filter,
              runtime,
              targetOutDir,
            );
          });
        },
      },

      farm: {
        finalizeResources: {
          executor(param) {
            return processFarmResources(param, options, filter);
          },
        },
      },
    };
  },
);

export { compressImageBuffer, CompressionEngine };
export * from './types';
