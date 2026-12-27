/**
 * Nuxt 3 / Nuxt 4 module entry (zero runtime dependency on `@nuxt/kit`).
 *
 * @module
 */
import type { PluginOptions } from './core/types';
import vitePlugin from './vite';
import webpackPlugin from './webpack';

export interface NuxtImageminModule {
  (inlineOptions?: PluginOptions, nuxt?: any): void;
  meta: {
    name: string;
    configKey: string;
    compatibility: {
      nuxt: string;
    };
  };
}

const nuxtModule: NuxtImageminModule = Object.assign(
  (inlineOptions?: PluginOptions, nuxt?: any) => {
    const targetNuxt = nuxt;
    if (!targetNuxt || typeof targetNuxt.hook !== 'function') {
      return;
    }

    const mergedOptions: PluginOptions = {
      ...(targetNuxt.options?.imagemin || {}),
      ...(inlineOptions || {}),
    };

    targetNuxt.hook('vite:extendConfig', (config: any) => {
      config.plugins = config.plugins || [];
      config.plugins.push(vitePlugin(mergedOptions));
    });

    targetNuxt.hook('webpack:config', (configs: any[]) => {
      for (const config of configs) {
        config.plugins = config.plugins || [];
        config.plugins.push(webpackPlugin(mergedOptions));
      }
    });
  },
  {
    meta: {
      name: 'unplugin-imagemin',
      configKey: 'imagemin',
      compatibility: {
        nuxt: '>=3.0.0',
      },
    },
  },
);

export default nuxtModule;
