// Builds a self-contained demonstration page into preview/. Not part of the production application.
import { build } from 'esbuild';
import fs from 'node:fs';
fs.rmSync('preview', { recursive: true, force: true }); fs.cpSync('public', 'preview', { recursive: true }); fs.mkdirSync('preview/db');
for (const f of ['manifest.webmanifest', 'icon.svg', 'app.js.LEGAL.txt']) fs.rmSync('preview/' + f, { force: true });
fs.renameSync('preview/app.js', 'preview/screens.js');
const lib = 'node_modules/@electric-sql/pglite/dist/'; for (const [a, b] of [['pglite.wasm', 'pglite.wasm'], ['initdb.wasm', 'initdb.wasm']]) fs.copyFileSync(lib + a, 'preview/db/' + b);
fs.writeFileSync('preview/db/files.json', JSON.stringify(fs.readFileSync(lib + 'pglite.data').toString('base64')));
await build({ entryPoints: ['src/demo/preview.js'], outfile: 'preview/preview.js', bundle: true, minify: true, format: 'esm', target: ['safari16', 'chrome109'], loader: { '.sql': 'text' }, external: ['./screens.js'], legalComments: 'none',
  plugins: [{ name: 'no-node', setup(b) { b.onResolve({ filter: /^(node:.*|fs|path|url|module|fs\/promises|stream|zlib|crypto|util)$/ }, a => ({ path: a.path, namespace: 'none' })); b.onLoad({ filter: /.*/, namespace: 'none' }, () => ({ contents: 'module.exports = {}' })); } }] });
fs.writeFileSync('preview/.nojekyll', '');
fs.writeFileSync('preview/index.html', fs.readFileSync('web/index.html', 'utf8').replace(/<link rel="(manifest|icon)".*\n/g, '').replace('</title>', '</title>\n<meta name="robots" content="noindex">\n<meta name="claude:search" content="Working demonstration of a purchased material receiving and inventory app for an HVAC manufacturer. Find a purchase order, receive items into storage locations, preview A4 identification sheets, and browse fans, motors and coils by category, unit or rack. Navy sidebar, white cards, fictional sample data.">').replace('src="app.js"', 'src="preview.js"'));
