import type { CompressionRecord, CompressionReport } from './types';

const isColorEnabled =
  !('NO_COLOR' in process.env) &&
  ('FORCE_COLOR' in process.env || Boolean(process.stdout?.isTTY));

function wrap(open: string, close: string) {
  return (text: string): string =>
    isColorEnabled ? `\x1b[${open}m${text}\x1b[${close}m` : text;
}

export const colors = {
  bold: wrap('1', '22'),
  dim: wrap('2', '22'),
  green: wrap('32', '39'),
  yellow: wrap('33', '39'),
  blue: wrap('34', '39'),
  magenta: wrap('35', '39'),
  cyan: wrap('36', '39'),
  gray: wrap('90', '39'),
};

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(2)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

export function formatDeltaPercent(
  originalBytes: number,
  compressedBytes: number,
): string {
  if (originalBytes <= 0) return '0.0%';
  const diff = compressedBytes - originalBytes;
  const pct = ((diff / originalBytes) * 100).toFixed(1);
  return diff <= 0 ? `${pct}%` : `+${pct}%`;
}

export class PluginLogger {
  private readonly verbose: boolean;

  private readonly silent: boolean;

  constructor(options: { verbose: boolean; silent: boolean }) {
    this.verbose = options.verbose;
    this.silent = options.silent;
  }

  private get canInfo(): boolean {
    return !this.silent && this.verbose;
  }

  warn(message: string): void {
    if (this.silent) return;
    console.warn(
      `${colors.bold(colors.yellow('[unplugin-imagemin]'))} ${colors.yellow(
        message,
      )}`,
    );
  }

  logRecord(record: CompressionRecord): void {
    if (!this.canInfo || record.skipped) return;

    const badge = record.cached
      ? colors.cyan('[cache]')
      : colors.green('[compressed]');
    const displayPath = record.converted
      ? `${record.fileName} -> ${record.newFileName}`
      : record.newFileName;
    const ratio = formatDeltaPercent(
      record.originalSize,
      record.compressedSize,
    );

    console.log(
      `${colors.bold(
        colors.cyan('[unplugin-imagemin]'),
      )} ${badge} ${colors.blue(displayPath)} ${colors.yellow(
        formatBytes(record.originalSize),
      )} -> ${colors.green(formatBytes(record.compressedSize))} ${colors.dim(
        `(${ratio})`,
      )} ${colors.magenta(`${Math.round(record.durationMs)}ms`)}`,
    );
  }

  logSummary(report: CompressionReport): void {
    if (!this.canInfo || report.totalFiles === 0) return;
    if (report.compressedCount === 0 && report.cachedCount === 0) return;

    const ratio = formatDeltaPercent(
      report.originalBytes,
      report.compressedBytes,
    );

    console.log(
      `${colors.bold(colors.cyan('[unplugin-imagemin]'))} ${colors.bold(
        colors.green('Done'),
      )} [${report.mode}] ` +
        `${report.compressedCount} compressed, ${report.cachedCount} cached${
          report.convertedCount > 0
            ? `, ${report.convertedCount} converted`
            : ''
        } | ${colors.yellow(
          formatBytes(report.originalBytes),
        )} -> ${colors.green(formatBytes(report.compressedBytes))} ` +
        `${colors.bold(
          colors.green(
            `(${ratio} / -${formatBytes(Math.max(0, report.savedBytes))})`,
          ),
        )} ` +
        `in ${colors.magenta(`${Math.round(report.durationMs)}ms`)}`,
    );
  }
}
