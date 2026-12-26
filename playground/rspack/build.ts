import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { rspack } from '@rspack/core'
import legacy from '../../dist/rspack.js'

const root = path.dirname(fileURLToPath(import.meta.url))
const outDir = path.join(root, 'dist')

/** Emit `index.html` after chunks are available, before legacy HTML injection. */
function htmlPlugin(): any {
  return {
    apply(compiler: any) {
      compiler.hooks.thisCompilation.tap('playground-html', (compilation: any) => {
        compilation.hooks.processAssets.tap({ name: 'playground-html', stage: 100 }, () => {
          const entry = Object.keys(compilation.assets).find((name) => name === 'index.js')
          if (!entry) return
          const html = fs
            .readFileSync(path.join(root, 'index.html'), 'utf8')
            .replace('./src/main.ts', `./${entry}`)
          compilation.emitAsset('index.html', new compiler.webpack.sources.RawSource(html))
        })
      })
    }
  }
}

const stats = await new Promise<any>((resolve, reject) => {
  rspack(
    {
      mode: 'production',
      context: root,
      entry: { index: './src/main.ts' },
      resolve: { extensions: ['.ts', '.js'] },
      module: {
        rules: [
          {
            test: /\.ts$/,
            use: {
              loader: 'builtin:swc-loader',
              options: { jsc: { parser: { syntax: 'typescript' } } }
            }
          }
        ]
      },
      output: {
        path: outDir,
        filename: '[name].js',
        chunkFilename: 'assets/[name].js',
        publicPath: '/',
        module: true
      },
      optimization: { minimize: false },
      plugins: [
        htmlPlugin(),
        legacy({
          targets: ['ie >= 11'],
          modernPolyfills: true,
          polyfills: true
        })
      ]
    },
    (error, stats) => {
      if (error) reject(error)
      else resolve(stats)
    }
  )
})

if (stats?.hasErrors()) {
  console.error(stats.toString({ all: false, errors: true }))
  process.exitCode = 1
}
