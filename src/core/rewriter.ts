import { basename, extname } from 'pathe';

const REWRITABLE_TEXT_ASSET_RE =
  /\.(?:css|m?js|cjs|html?|json|webmanifest|map|svg)$/i;

export function swapExtension(filePath: string, newExt: string): string {
  const cleanExt = newExt.replace(/^\.+/, '');
  const currentExt = extname(filePath);
  if (!currentExt) {
    return `${filePath}.${cleanExt}`;
  }
  return `${filePath.slice(0, -currentExt.length)}.${cleanExt}`;
}

export function isRewritableTextFile(fileName: string): boolean {
  return REWRITABLE_TEXT_ASSET_RE.test(fileName);
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface CompiledRewriter {
  readonly hasMappings: boolean;
  rewrite(content: string): string;
}

/**
 * Compiles a single-pass O(N) string rewriter for converted asset filenames.
 * Handles both full relative paths (`assets/foo-1234.png` -> `assets/foo-1234.webp`)
 * and basenames (`foo-1234.png` -> `foo-1234.webp` for relative CSS `url(./foo-1234.png)`
 * and `new URL('foo-1234.png', import.meta.url)`).
 */
export function createReferenceRewriter(
  renameMap: ReadonlyMap<string, string>,
): CompiledRewriter {
  if (renameMap.size === 0) {
    return {
      hasMappings: false,
      rewrite: (content: string) => content,
    };
  }

  const lookup = new Map<string, string>();
  const basenameCandidates = new Map<string, Set<string>>();

  for (const [oldPath, newPath] of renameMap.entries()) {
    if (oldPath !== newPath) {
      const normalizedOld = oldPath.replace(/\\/g, '/');
      const normalizedNew = newPath.replace(/\\/g, '/');
      lookup.set(normalizedOld, normalizedNew);

      const encodedOld = encodeURI(normalizedOld);
      if (encodedOld !== normalizedOld) {
        lookup.set(encodedOld, encodeURI(normalizedNew));
      }

      const oldBase = basename(normalizedOld);
      const newBase = basename(normalizedNew);
      if (oldBase && oldBase !== newBase) {
        let set = basenameCandidates.get(oldBase);
        if (!set) {
          set = new Set();
          basenameCandidates.set(oldBase, set);
        }
        set.add(newBase);
      }
    }
  }

  // Register unambiguous basename replacements
  for (const [oldBase, newBases] of basenameCandidates.entries()) {
    if (newBases.size === 1 && !lookup.has(oldBase)) {
      const [onlyNewBase] = newBases;
      lookup.set(oldBase, onlyNewBase);
      const encodedOldBase = encodeURI(oldBase);
      if (encodedOldBase !== oldBase && !lookup.has(encodedOldBase)) {
        lookup.set(encodedOldBase, encodeURI(onlyNewBase));
      }
    }
  }

  if (lookup.size === 0) {
    return {
      hasMappings: false,
      rewrite: (content: string) => content,
    };
  }

  // Sort keys longest-first so full paths match before basenames
  const sortedKeys = Array.from(lookup.keys()).sort(
    (a, b) => b.length - a.length,
  );
  const pattern = new RegExp(sortedKeys.map(escapeRegExp).join('|'), 'g');

  return {
    hasMappings: true,
    rewrite(content: string): string {
      return content.replace(
        pattern,
        (matched) => lookup.get(matched) ?? matched,
      );
    },
  };
}
