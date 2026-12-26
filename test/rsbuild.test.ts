import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRsbuild } from '@rsbuild/core'
import { describe, expect, it } from 'vitest'
import legacy from '../src/rspack'

const dir = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(dir, '../playground/rsbuild')

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(full) : [full]
  })
}

describe('Rsbuild adapter', () => {
  it('emits SystemJS legacy chunks, polyfills, and nomodule tags', async () => {
    const rsbuild = await createRsbuild({
      cwd: root,
      rsbuildConfig: {
        tools: {
          rspack: {
            plugins: [legacy({ targets: ['ie >= 11'] })]
          }
        },
        output: {
          distPath: { root: 'dist-test' },
          minify: false
        }
      }
    })
    await rsbuild.build()

    const outDir = path.join(root, 'dist-test')
    const files = walk(outDir)
    const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8')
    const legacyEntry = files.find((f) => /index(\..*)?-legacy\.js$/.test(f))
    const legacyPolyfill = files.find((f) => /polyfills-legacy-.*\.js$/.test(f))
    const modernEntry = files.find(
      (f) => /index(\..*)?\.js$/.test(f) && !path.basename(f).includes('-legacy')
    )
    const asyncLegacy = files.find((f) => /async.*-legacy\.js$/.test(f))

    expect(legacyEntry).toBeDefined()
    expect(legacyPolyfill).toBeDefined()
    expect(modernEntry).toBeDefined()
    expect(asyncLegacy).toBeDefined()

    expect(html).toContain(`id="vite-legacy-polyfill"`)
    expect(html).toContain(`id="vite-legacy-entry"`)
    expect(html).toContain('__vite_is_modern_browser')
    expect(html).toContain(path.basename(legacyEntry!))

    const legacyCode = fs.readFileSync(legacyEntry!, 'utf8')
    expect(legacyCode).toContain('System.register(')
    expect(legacyCode).toMatch(/legacy=", true/)
    expect(legacyCode).not.toContain('__VITE_IS_LEGACY__')
    expect(legacyCode).toMatch(/"static\/js\/async\/".concat\(chunkId, "[^"]*-legacy\.js"\)/)
    expect(legacyCode).not.toContain('__VITE_IS_LEGACY__')

    const modernCode = fs.readFileSync(modernEntry!, 'utf8')
    expect(modernCode).toMatch(/legacy=\$\{false\}/)
  }, 30_000)
})
