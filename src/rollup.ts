/**
 * Rollup plugin entry (supports Rollup 3 & 4).
 *
 * @module
 */
import unplugin from './index';

const rollup = unplugin.rollup as typeof unplugin.rollup;
export default rollup;
