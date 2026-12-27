import { basename, dirname, resolve } from 'node:path';
import { promises as fs } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fg from 'fast-glob';

const __dirname = dirname(fileURLToPath(import.meta.url));

async function run() {
  const files = await fg('*.js', {
    ignore: ['chunk-*'],
    absolute: true,
    cwd: resolve(__dirname, '../dist'),
  });

  await Promise.all(
    files.map(async (file) => {
      let code = await fs.readFile(file, 'utf8');
      if (
        code.includes('exports.default =') &&
        !code.includes('module.exports = exports.default')
      ) {
        if (basename(file) === 'index.js') {
          code +=
            '\nif (exports.default) { Object.assign(exports.default, exports); module.exports = exports.default; }\n';
        } else {
          code = code.replace('exports.default =', 'module.exports =');
          code += '\nexports.default = module.exports;\n';
        }
        await fs.writeFile(file, code);
      }
    }),
  );
}

run();
