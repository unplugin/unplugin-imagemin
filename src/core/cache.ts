import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import { dirname, join, resolve } from 'pathe';

interface StatIndexEntry {
  mtimeMs: number;
  size: number;
  planSignature: string;
  blobKey: string;
}

interface CacheIndexFile {
  version: 2;
  entries: Record<string, StatIndexEntry>;
}

export function sha256Buffer(buf: Buffer | Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex');
}

export function computeBlobKey(
  contentHash: string,
  planSignature: string,
): string {
  return createHash('sha256')
    .update(`${contentHash}:${planSignature}`)
    .digest('hex');
}

/**
 * Two-tier content-addressable binary disk cache:
 * - L1 (`index.json`): Maps `filePath::planSignature` -> `{ mtimeMs, size, blobKey }`
 *   so unchanged disk files skip reading/hashing multi-megabyte originals altogether.
 * - L2 (`blobs/<xx>/<blobKey>.bin`): Raw binary blobs keyed by `sha256(contentHash + planSignature)`
 *   so in-memory bundle assets, duplicate files, and fresh CI/git checkouts hit cache without JSON bloat.
 */
export class BinaryCache {
  public readonly cacheDir: string;

  private readonly indexPath: string;

  private readonly blobsDir: string;

  private indexMap = new Map<string, StatIndexEntry>();

  private initPromise: Promise<void> | null = null;

  private dirty = false;

  constructor(cacheDir: string) {
    this.cacheDir = resolve(cacheDir);
    this.indexPath = join(this.cacheDir, 'index.json');
    this.blobsDir = join(this.cacheDir, 'blobs');
  }

  async init(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.doInit();
    }
    return this.initPromise;
  }

  private async doInit(): Promise<void> {
    try {
      // Self-heal if legacy v0.6/v0.7 created a regular JSON file at `this.cacheDir`
      const stat = await fs.lstat(this.cacheDir).catch(() => null);
      if (stat && !stat.isDirectory()) {
        await fs.unlink(this.cacheDir).catch(() => {});
      }

      await fs.mkdir(this.blobsDir, { recursive: true });

      const raw = await fs.readFile(this.indexPath, 'utf8').catch(() => null);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<CacheIndexFile>;
        if (
          parsed.version === 2 &&
          parsed.entries &&
          typeof parsed.entries === 'object'
        ) {
          this.indexMap = new Map(Object.entries(parsed.entries));
        }
      }
    } catch {
      this.indexMap = new Map();
    }
  }

  private blobPath(blobKey: string): string {
    return join(this.blobsDir, blobKey.slice(0, 2), `${blobKey}.bin`);
  }

  private statIndexKey(filePath: string, planSignature: string): string {
    return `${resolve(filePath)}::${planSignature}`;
  }

  async getByFileStat(
    filePath: string,
    mtimeMs: number,
    size: number,
    planSignature: string,
  ): Promise<Buffer | null> {
    await this.init();
    const key = this.statIndexKey(filePath, planSignature);
    const entry = this.indexMap.get(key);
    if (
      !entry ||
      entry.mtimeMs !== mtimeMs ||
      entry.size !== size ||
      entry.planSignature !== planSignature
    ) {
      return null;
    }

    try {
      return await fs.readFile(this.blobPath(entry.blobKey));
    } catch {
      this.indexMap.delete(key);
      this.dirty = true;
      return null;
    }
  }

  async getByBlobKey(
    blobKey: string,
    statMeta?: {
      filePath: string;
      mtimeMs: number;
      size: number;
      planSignature: string;
    },
  ): Promise<Buffer | null> {
    await this.init();
    try {
      const data = await fs.readFile(this.blobPath(blobKey));
      if (statMeta) {
        this.indexMap.set(
          this.statIndexKey(statMeta.filePath, statMeta.planSignature),
          {
            mtimeMs: statMeta.mtimeMs,
            size: statMeta.size,
            planSignature: statMeta.planSignature,
            blobKey,
          },
        );
        this.dirty = true;
      }
      return data;
    } catch {
      return null;
    }
  }

  async set(
    blobKey: string,
    data: Buffer,
    statMeta?: {
      filePath: string;
      mtimeMs: number;
      size: number;
      planSignature: string;
    },
  ): Promise<void> {
    await this.init();
    const targetPath = this.blobPath(blobKey);
    const targetDir = dirname(targetPath);
    const tmpPath = `${targetPath}.${process.pid}.${randomBytes(4).toString(
      'hex',
    )}.tmp`;

    try {
      await fs.mkdir(targetDir, { recursive: true });
      await fs.writeFile(tmpPath, data);
      await fs.rename(tmpPath, targetPath);

      if (statMeta) {
        this.indexMap.set(
          this.statIndexKey(statMeta.filePath, statMeta.planSignature),
          {
            mtimeMs: statMeta.mtimeMs,
            size: statMeta.size,
            planSignature: statMeta.planSignature,
            blobKey,
          },
        );
        this.dirty = true;
      }
    } catch {
      await fs.unlink(tmpPath).catch(() => {});
    }
  }

  async flush(): Promise<void> {
    if (!this.dirty) return;
    await this.init();

    const tmpIndex = `${this.indexPath}.${process.pid}.${randomBytes(
      4,
    ).toString('hex')}.tmp`;
    try {
      const payload: CacheIndexFile = {
        version: 2,
        entries: Object.fromEntries(this.indexMap),
      };
      await fs.mkdir(this.cacheDir, { recursive: true });
      await fs.writeFile(tmpIndex, JSON.stringify(payload), 'utf8');
      await fs.rename(tmpIndex, this.indexPath);
      this.dirty = false;
    } catch {
      await fs.unlink(tmpIndex).catch(() => {});
    }
  }

  async clear(): Promise<void> {
    this.indexMap.clear();
    this.dirty = false;
    this.initPromise = null;
    await fs
      .rm(this.cacheDir, { recursive: true, force: true })
      .catch(() => {});
  }
}
