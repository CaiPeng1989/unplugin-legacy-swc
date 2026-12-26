import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { describe, expect, it } from 'vitest'
import legacy from '../src/esbuild'

const dir = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(dir, '../playground/esbuild')
const outDir = path.join(root, 'dist-test')

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(full) : [full]
  })
}

describe('esbuild adapter', () => {
  it('emits legacy chunks, polyfills, and rewrites HTML script tags', async () => {
    fs.rmSync(outDir, { recursive: true, force: true })
    await build({
      absWorkingDir: root,
      entryPoints: ['src/main.ts', 'src/index.html'],
      outdir: 'dist-test',
      outbase: 'src',
      bundle: true,
      format: 'esm',
      splitting: true,
      entryNames: '[name]',
      chunkNames: 'assets/[name]-[hash]',
      loader: { '.html': 'copy' },
      minify: false,
      logLevel: 'silent',
      plugins: [
        legacy({
          targets: ['ie >= 11'],
          modernTargets: ['chrome >= 64'],
          modernPolyfills: true,
          polyfills: true
        })
      ]
    })

    const files = walk(outDir)
    const rel = files.map((file) => path.relative(outDir, file).replaceAll('\\', '/'))
    const legacyEntry = rel.find((file) => file === 'main-legacy.js')
    const legacyAsync = rel.find((file) => /^assets\/async-.*-legacy\.js$/.test(file))
    const legacyPolyfill = rel.find((file) => /^polyfills-legacy-.*\.js$/.test(file))
    const modernPolyfill = rel.find(
      (file) => /^polyfills-.*\.js$/.test(file) && !file.includes('legacy')
    )

    expect(rel).toContain('main.js')
    expect(legacyEntry).toBeDefined()
    expect(legacyAsync).toBeDefined()
    expect(legacyPolyfill).toBeDefined()
    expect(modernPolyfill).toBeDefined()

    const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8')
    expect(html).toContain('id="vite-legacy-polyfill"')
    expect(html).toContain('id="vite-legacy-entry"')
    expect(html).toContain('data-src="./main-legacy.js"')
    expect(html).toContain(modernPolyfill!)

    const legacyCode = fs.readFileSync(path.join(outDir, 'main-legacy.js'), 'utf8')
    expect(legacyCode).toContain('System.register(')
    expect(legacyCode).toMatch(/__LEGACY__\s*=\s*true/)
    expect(legacyCode).not.toContain('__VITE_IS_LEGACY__')
    const asyncBase = path.basename(legacyAsync!)
    expect(legacyCode).toContain(asyncBase)

    const modernCode = fs.readFileSync(path.join(outDir, 'main.js'), 'utf8')
    expect(modernCode).toMatch(/__LEGACY__\s*=\s*false/)
    expect(modernCode).not.toContain('__VITE_IS_LEGACY__')
    expect(modernCode).toContain('__vite_legacy_guard')
  })

  it('supports the public unplugin esbuild entry', async () => {
    expect(typeof legacy).toBe('function')
    const plugin = legacy({ targets: ['ie >= 11'] }) as { name?: string; setup?: unknown }
    expect(plugin.name).toBe('unplugin-legacy-swc')
    expect(typeof plugin.setup).toBe('function')
  })
})
