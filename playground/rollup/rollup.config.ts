import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { transform } from 'esbuild'
import type { OutputChunk, Plugin, RollupOptions } from 'rollup'
import legacy from '../../dist/rollup.js'

const root = path.dirname(fileURLToPath(import.meta.url))

/** Minimal TypeScript transform so the example has no extra Rollup plugins. */
function tsPlugin(): Plugin {
  return {
    name: 'playground-ts',
    resolveId(source, importer) {
      if (!importer || !source.startsWith('.')) return null
      const resolved = path.resolve(path.dirname(importer), source)
      for (const candidate of [resolved, `${resolved}.ts`]) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate
      }
      return null
    },
    async transform(code, id) {
      if (!id.endsWith('.ts')) return null
      const result = await transform(code, {
        loader: 'ts',
        format: 'esm',
        target: 'esnext',
        sourcefile: id
      })
      return { code: result.code, map: result.map || null }
    }
  }
}

/** Rollup has no built-in HTML entry, so emit `index.html` as an asset. */
function htmlPlugin(): Plugin {
  return {
    name: 'playground-html',
    generateBundle(_options, bundle) {
      const entry = Object.values(bundle).find(
        (item): item is OutputChunk => item.type === 'chunk' && item.isEntry
      )
      if (!entry) return
      const html = fs
        .readFileSync(path.join(root, 'index.html'), 'utf8')
        .replace('./src/main.ts', `./${entry.fileName}`)
      this.emitFile({ type: 'asset', fileName: 'index.html', source: html })
    }
  }
}

const config: RollupOptions = {
  input: path.join(root, 'src/main.ts'),
  plugins: [
    tsPlugin(),
    htmlPlugin(),
    legacy({
      targets: ['ie >= 11'],
      modernPolyfills: true,
      polyfills: true
    })
  ],
  output: {
    dir: path.join(root, 'dist'),
    format: 'es',
    entryFileNames: 'assets/[name]-[hash].js',
    chunkFileNames: 'assets/[name]-[hash].js'
  }
}

export default config
