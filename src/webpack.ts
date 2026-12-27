/**
 * Webpack 5 plugin entry.
 *
 * @module
 */
import unplugin from './index';

const webpack = unplugin.webpack as typeof unplugin.webpack;
export default webpack;
