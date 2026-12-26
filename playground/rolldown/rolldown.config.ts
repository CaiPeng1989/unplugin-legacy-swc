import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { OutputChunk, Plugin, RolldownOptions } from 'rolldown'
import legacy from '../../dist/rolldown.js'

const root = path.dirname(fileURLToPath(import.meta.url))

/** Rolldown has no built-in HTML entry, so emit `index.html` as an asset. */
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

const config: RolldownOptions = {
  input: { main: path.join(root, 'src/main.ts') },
  plugins: [
    htmlPlugin(),
    legacy({
      targets: ['ie >= 11'],
      modernPolyfills: true,
      polyfills: true
    })
  ],
  output: {
    dir: path.join(root, 'dist'),
    format: 'esm',
    entryFileNames: 'assets/[name]-[hash].js',
    chunkFileNames: 'assets/[name]-[hash].js'
  }
}

export default config
