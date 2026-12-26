import { describe, expect, it } from 'vitest'
import { legacyEntryId, legacyPolyfillId } from '../src/constants'
import { createLegacyHtmlTags, serializeLegacyTags } from '../src/core/html'

describe('HTML injection', () => {
  it('produces the same tag order as @vitejs/plugin-legacy', () => {
    const tags = createLegacyHtmlTags({
      genModern: true,
      modernPolyfillUrl: '/polyfills.js',
      legacyPolyfillUrl: '/polyfills-legacy.js',
      legacyEntryUrl: '/main-legacy.js'
    })
    expect(tags.map((t) => t.injectTo)).toEqual([
      'head-prepend', // modern polyfills
      'body', // safari10 nomodule fix
      'body', // legacy polyfills
      'body', // legacy entry
      'head-prepend', // modern browser detector
      'head-prepend' // dynamic fallback
    ])
    expect(tags.find((t) => t.attrs.id === legacyPolyfillId)?.attrs.nomodule).toBe(true)
    expect(tags.find((t) => t.attrs.id === legacyEntryId)?.attrs['data-src']).toBe(
      '/main-legacy.js'
    )
  })

  it('serializes head-prepend and body tags into HTML', () => {
    const tags = createLegacyHtmlTags({
      genModern: true,
      modernPolyfillUrl: '/polyfills.js',
      legacyPolyfillUrl: '/polyfills-legacy.js',
      legacyEntryUrl: '/main-legacy.js'
    })
    const html = serializeLegacyTags(
      tags,
      '<html><head><title>x</title></head><body><div id="app"></div></body></html>'
    )
    expect(html.indexOf('/polyfills.js')).toBeLessThan(html.indexOf('<title>'))
    expect(html).toContain(`id="${legacyPolyfillId}"`)
    expect(html).toContain(`data-src="/main-legacy.js"`)
    expect(html.indexOf('</body>')).toBeGreaterThan(html.indexOf(legacyEntryId))
  })

  it('supports legacy-only mode (renderModernChunks: false)', () => {
    const tags = createLegacyHtmlTags({
      genModern: false,
      legacyPolyfillUrl: '/polyfills-legacy.js',
      legacyEntryUrl: '/main-legacy.js'
    })
    expect(tags.some((t) => t.children?.includes('__vite_is_modern_browser'))).toBe(false)
    expect(tags.some((t) => t.attrs.nomodule === true)).toBe(false)
  })
})
