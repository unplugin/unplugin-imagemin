/**
 * Astro integration entry.
 *
 * @module
 */
import type { PluginOptions } from './core/types';
import vitePlugin from './vite';

export interface AstroIntegrationLike {
  name: string;
  hooks: {
    'astro:config:setup': (options: {
      updateConfig: (newConfig: Record<string, unknown>) => void;
    }) => void;
  };
}

function astro(options?: PluginOptions): AstroIntegrationLike {
  return {
    name: 'unplugin-imagemin',
    hooks: {
      'astro:config:setup': ({ updateConfig }) => {
        updateConfig({
          vite: {
            plugins: [vitePlugin(options)],
          },
        });
      },
    },
  };
}

export default astro;
