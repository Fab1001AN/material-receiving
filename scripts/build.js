// Bundles the interface into public/. Run once before starting the server.
import { build } from 'esbuild';
import fs from 'node:fs';
fs.rmSync('public', { recursive: true, force: true }); fs.cpSync('web', 'public', { recursive: true, filter: s => !/web[\\/]src/.test(s) });
await build({ entryPoints: ['web/src/app.jsx'], outfile: 'public/app.js', bundle: true, minify: true, format: 'esm', target: ['safari16', 'chrome109'], define: { 'process.env.NODE_ENV': '"production"' }, jsx: 'transform', legalComments: 'linked' });
console.log('Built', Math.round(fs.statSync('public/app.js').size / 1024), 'KB');
