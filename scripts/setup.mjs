// Copies browser libraries and fonts into public/vendor, then creates the local D1 tables.
import { copyFileSync, mkdirSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'vendor');
mkdirSync(out, { recursive: true });
const copy = (from, to) => copyFileSync(join(root, 'node_modules', from), join(out, to));
copy('pdf-lib/dist/pdf-lib.esm.min.js', 'pdf-lib.js');
for (const w of [400, 500, 600, 700]) copy(`@fontsource/barlow/files/barlow-latin-${w}-normal.woff2`, `barlow-${w}.woff2`);
for (const w of [600, 700]) copy(`@fontsource/barlow-condensed/files/barlow-condensed-latin-${w}-normal.woff2`, `barlowc-${w}.woff2`);

const persist = process.env.PERSIST_TO ? ` --persist-to "${process.env.PERSIST_TO}"` : '';
execSync(`npx wrangler d1 execute flooring-demo --local --file schema.sql${persist}`, { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
console.log('Setup done: vendor files copied, local database ready.');
