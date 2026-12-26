import { describe, expect, it } from 'vitest'
import {
  defaultLegacyTargets,
  legacyEnvVarMarker,
  modernTargetsBrowserslist
} from '../src/constants'
import { normalizePolyfillSpecifier, resolveOptions } from '../src/options'
import { cspHashes } from '../src/snippets'

describe('options', () => {
  it('aligns defaults with @vitejs/plugin-legacy', () => {
    const resolved = resolveOptions()
    expect(resolved.renderLegacyChunks).toBe(true)
    expect(resolved.renderModernChunks).toBe(true)
    expect(resolved.polyfills).toBe(true)
    expect(resolved.modernPolyfills).toBe(false)
    expect(resolved.externalSystemJS).toBe(false)
    expect(resolved.targets).toBe(defaultLegacyTargets)
    expect(resolved.modernTargets).toBe(modernTargetsBrowserslist)
    expect(resolved.detectLegacyPolyfills).toBe(true)
    expect(resolved.detectModernPolyfills).toBe(false)
  })

  it('normalizes polyfill specifiers like @vitejs/plugin-legacy', () => {
    expect(normalizePolyfillSpecifier('es/map')).toBe('core-js/es/map')
    expect(normalizePolyfillSpecifier('es.promise.finally')).toBe(
      'core-js/modules/es.promise.finally.js'
    )
    expect(normalizePolyfillSpecifier('regenerator-runtime')).toBe('regenerator-runtime/runtime.js')
  })

  it('collects explicit polyfills', () => {
    const resolved = resolveOptions({
      polyfills: ['es.promise.finally', 'es/map'],
      additionalLegacyPolyfills: ['whatwg-fetch'],
      modernPolyfills: ['es.symbol'],
      additionalModernPolyfills: ['my-polyfill']
    })
    expect([...resolved.legacyPolyfills]).toEqual([
      'core-js/modules/es.promise.finally.js',
      'core-js/es/map',
      'whatwg-fetch'
    ])
    expect([...resolved.modernPolyfillImports]).toEqual([
      'core-js/modules/es.symbol.js',
      'my-polyfill'
    ])
    expect(resolved.detectLegacyPolyfills).toBe(false)
    expect(resolved.detectModernPolyfills).toBe(true)
  })

  it('rejects disabling both legacy and modern chunks', () => {
    expect(() => resolveOptions({ renderLegacyChunks: false, renderModernChunks: false })).toThrow(
      /cannot be both false/
    )
  })
})

describe('snippets', () => {
  it('exports CSP hashes matching inline scripts', () => {
    expect(cspHashes).toHaveLength(4)
    expect(cspHashes.every((hash) => /^[A-Za-z0-9+/=]{44}$/.test(hash))).toBe(true)
  })

  it('uses stable legacy env marker', () => {
    expect(legacyEnvVarMarker).toBe('__VITE_IS_LEGACY__')
  })
})
