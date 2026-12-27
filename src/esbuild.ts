/**
 * Esbuild plugin entry.
 *
 * @module
 */
import unplugin from './index';

const esbuild = unplugin.esbuild as typeof unplugin.esbuild;
export default esbuild;
