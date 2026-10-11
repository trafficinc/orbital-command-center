import { build } from 'esbuild';
import { cp, mkdir } from 'node:fs/promises';

await mkdir('dist', { recursive: true });
await cp('frontend/public', 'dist', { recursive: true });
await build({
  entryPoints: ['frontend/src/main.tsx'],
  bundle: true,
  outfile: 'dist/app.js',
  minify: true,
  sourcemap: true,
  jsx: 'automatic',
  target: ['es2022'],
  define: { 'process.env.NODE_ENV': '"production"' },
});
console.log('Built Orbital Command Center into dist/');
