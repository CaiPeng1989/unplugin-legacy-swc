import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { describe, expect, it } from 'vitest'
import legacy from '../src/vite'

const dir = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(dir, '../playground/vite')
const outDir = path.resolve(root, 'dist-test')

describe('Vite adapter', () => {
  it('emits modern + SystemJS legacy chunks, polyfills, and HTML tags', async () => {
    await build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [legacy({ targets: ['ie >= 11'], modernPolyfills: true })],
      build: { outDir, emptyOutDir: true, minify: false }
    })

    const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8')
    const assets = fs.readdirSync(path.join(outDir, 'assets'))
    const legacyEntry = assets.find((f) => /^index-legacy-.*\.js$/.test(f))
    const legacyPolyfill = assets.find((f) => /^polyfills-legacy-.*\.js$/.test(f))
    const modernPolyfill = assets.find(
      (f) => /^polyfills-.*\.js$/.test(f) && !f.includes('-legacy')
    )
    const modernEntry = assets.find((f) => /^index-.*\.js$/.test(f) && !f.includes('-legacy'))

    expect(legacyEntry).toBeDefined()
    expect(legacyPolyfill).toBeDefined()
    expect(modernPolyfill).toBeDefined()
    expect(modernEntry).toBeDefined()

    expect(html).toContain(`id="vite-legacy-polyfill"`)
    expect(html).toContain(`id="vite-legacy-entry"`)
    expect(html).toContain(`data-src="/assets/${legacyEntry}"`)
    expect(html).toContain('__vite_is_modern_browser')
    expect(html.indexOf(`/assets/${modernPolyfill}`)).toBeLessThan(
      html.indexOf(`/assets/${modernEntry}`)
    )

    const legacyCode = fs.readFileSync(path.join(outDir, 'assets', legacyEntry!), 'utf8')
    expect(legacyCode).toContain('System.register(')
    expect(legacyCode).not.toContain('__VITE_IS_LEGACY__')
    expect(legacyCode).toMatch(/legacy=", true/)
    expect(legacyCode).toContain('async-legacy-')

    const modernCode = fs.readFileSync(path.join(outDir, 'assets', modernEntry!), 'utf8')
    expect(modernCode).toMatch(/legacy=false/)
    expect(modernCode).not.toContain('__VITE_IS_LEGACY__')
  })
})
