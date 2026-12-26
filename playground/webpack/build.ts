import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import webpack from 'webpack'
import legacy from '../../dist/webpack.js'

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
  webpack(
    {
      mode: 'production',
      context: root,
      entry: { index: './src/main.ts' },
      resolve: { extensions: ['.ts', '.js'] },
      // Webpack 5.114+ strips TypeScript natively via `experiments.typescript`.
      experiments: { typescript: true },
      module: {
        rules: [
          {
            test: /\.ts$/,
            // Extensionless imports in the example source.
            resolve: { fullySpecified: false }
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
