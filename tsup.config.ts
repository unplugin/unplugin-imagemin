import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['./src/*.ts', '!./src/nuxt-utils.ts'],
  format: ['esm', 'cjs'],
  target: 'node20',
  clean: true,
  dts: true,
  splitting: true,
  cjsInterop: true,
  shims: true,
  external: ['sharp', '@nuxt/kit', '@nuxt/schema'],
});
