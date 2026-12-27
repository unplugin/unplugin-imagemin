import { defineConfig } from '@farmfe/core';
import vue from '@vitejs/plugin-vue';
import imagemin from 'unplugin-imagemin/farm';

export default defineConfig({
  plugins: [imagemin()],
  vitePlugins: [vue()],
});
