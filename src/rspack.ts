/**
 * Rspack / Rsbuild plugin entry.
 *
 * @module
 */
import unplugin from './index';

const rspack = unplugin.rspack as typeof unplugin.rspack;
export default rspack;
