import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import legacy from '../../dist/esbuild.js'

const root = path.dirname(fileURLToPath(import.meta.url))

await build({
  absWorkingDir: root,
  entryPoints: ['src/main.ts', 'src/index.html'],
  outdir: 'dist',
  outbase: 'src',
  bundle: true,
  format: 'esm',
  splitting: true,
  entryNames: '[name]',
  chunkNames: 'assets/[name]-[hash]',
  loader: { '.html': 'copy' },
  minify: false,
  plugins: [
    legacy({
      targets: ['ie >= 11'],
      modernTargets: ['chrome >= 64'],
      modernPolyfills: true,
      polyfills: true
    })
  ]
})
