import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { rspack } from '@rspack/core'
import webpack from 'webpack'
import { describe, expect, it } from 'vitest'
import legacyRspack from '../src/rspack'
import legacyWebpack from '../src/webpack'

const dir = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(dir, '../playground/rsbuild')

function run(compiler: any): Promise<void> {
  return new Promise((resolve, reject) => {
    compiler.run((error: Error | null, stats: any) => {
      compiler.close(() => {
        if (error) reject(error)
        else if (stats?.hasErrors()) reject(new Error(stats.toString({ all: false, errors: true })))
        else resolve()
      })
    })
  })
}

describe('Rspack / Webpack adapters', () => {
  it('emits -legacy SystemJS chunks via @rspack/core', async () => {
    const outDir = path.join(root, 'dist-rspack-test')
    await run(
      rspack({
        mode: 'production',
        context: root,
        entry: { index: './src/index.ts' },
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
        output: { path: outDir, filename: '[name].js', chunkFilename: '[name].js', module: true },
        optimization: { minimize: false },
        plugins: [legacyRspack({ targets: ['ie >= 11'] })]
      } as any)
    )

    const files = fs.readdirSync(outDir)
    const legacyEntry = files.find((f) => f === 'index-legacy.js')
    expect(legacyEntry).toBeDefined()
    const code = fs.readFileSync(path.join(outDir, legacyEntry!), 'utf8')
    expect(code).toContain('System.register(')
    expect(code).toMatch(/legacy=[^\n]*true/)
  }, 30_000)

  it('emits -legacy SystemJS chunks via webpack', async () => {
    const outDir = path.join(root, 'dist-webpack-test')
    await run(
      webpack({
        mode: 'production',
        context: root,
        entry: { index: './src/index.ts' },
        resolve: { extensions: ['.ts', '.js'] },
        // Webpack 5.114+ has native TypeScript stripping via `experiments.typescript`.
        experiments: { typescript: true },
        module: {
          rules: [
            {
              test: /\.ts$/,
              // Extensionless imports in the shared playground fixture.
              resolve: { fullySpecified: false }
            }
          ]
        },
        output: { path: outDir, filename: '[name].js', chunkFilename: '[name].js', module: true },
        optimization: { minimize: false },
        plugins: [legacyWebpack({ targets: ['ie >= 11'] })]
      })
    )

    const files = fs.readdirSync(outDir)
    const legacyEntry = files.find((f) => f === 'index-legacy.js')
    expect(legacyEntry).toBeDefined()
    const code = fs.readFileSync(path.join(outDir, legacyEntry!), 'utf8')
    expect(code).toContain('System.register(')
    expect(code).toMatch(/legacy=[^\n]*true/)
  }, 30_000)
})
