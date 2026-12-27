/**
 * Vite plugin entry (supports Vite 5, 6, 7, and Vite 8 + Rolldown + Environment API).
 *
 * @module
 */
import unplugin from './index';

const vite = unplugin.vite as typeof unplugin.vite;
export default vite;
