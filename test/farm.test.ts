import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from '@farmfe/core'
import { describe, expect, it } from 'vitest'
import legacy from '../src/farm'

const dir = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(dir, '../playground/farm')
const outDir = path.join(root, 'dist-test')

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(full) : [full]
  })
}

describe('Farm adapter', () => {
  it('emits legacy resources, polyfills, and rewrites HTML script tags', async () => {
    fs.rmSync(outDir, { recursive: true, force: true })
    await build({
      root,
      configFile: false,
      mode: 'production',
      logLevel: 'silent',
      compilation: {
        input: { index: './index.html' },
        output: { path: outDir, targetEnv: 'browser' },
        persistentCache: false,
        minify: false
      },
      plugins: [
        legacy({
          targets: ['ie >= 11'],
          modernTargets: ['chrome >= 64'],
          modernPolyfills: true,
          polyfills: true
        })
      ]
    } as any)

    const files = walk(outDir)
    const rel = files.map((file) => path.relative(outDir, file).replaceAll('\\', '/'))
    const jsFiles = rel.filter((file) => file.endsWith('.js'))
    const legacyChunks = jsFiles.filter(
      (file) => file.includes('-legacy') && !file.startsWith('polyfills-legacy')
    )
    const legacyPolyfill = jsFiles.find((file) => /^polyfills-legacy-.*\.js$/.test(file))
    const modernPolyfill = jsFiles.find(
      (file) => /^polyfills-.*\.js$/.test(file) && !file.includes('legacy')
    )

    expect(legacyChunks.length).toBeGreaterThanOrEqual(2)
    expect(legacyPolyfill).toBeDefined()
    expect(modernPolyfill).toBeDefined()

    const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8')
    const legacyEntry = legacyChunks.find((file) => file.startsWith('index'))!
    expect(html).toContain('type="module"')
    expect(html).toContain('nomodule')
    expect(html).toContain(modernPolyfill!)
    expect(html).toContain(legacyPolyfill!)
    expect(html).toContain(path.basename(legacyEntry))
    expect(html).toContain(`/${legacyEntry}`)

    const legacyCode = fs.readFileSync(path.join(outDir, legacyEntry), 'utf8')
    const legacyAsync = jsFiles.find((file) => /^async\..*-legacy\.js$/.test(file))!
    expect(legacyAsync).toBeDefined()
    expect(legacyCode).not.toContain('System.register(')
    expect(legacyCode).not.toMatch(/require\(["']@swc\/helpers/)

    // Farm's runtime metadata maps dynamic module ids to chunk paths; legacy
    // copies must point at the legacy chunks.
    const legacyRuntime = jsFiles
      .filter((file) => file.includes('-legacy'))
      .map((file) => fs.readFileSync(path.join(outDir, file), 'utf8'))
      .join('\n')
    expect(legacyRuntime).toContain(legacyAsync)
    expect(legacyRuntime).not.toContain(legacyAsync.replace('-legacy.js', '.js'))

    const legacyPolyfillCode = fs.readFileSync(path.join(outDir, legacyPolyfill!), 'utf8')
    expect(legacyPolyfillCode).toBeTruthy()
  }, 60_000)
})
