import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import {
  detectPolyfills,
  needsEs5Lowering,
  replaceEnvMarkersInModernChunk,
  transformLegacyChunk
} from '../src/core/swc'
import { buildPolyfillChunk } from '../src/core/polyfills'
import { swcHelperVarPrefix, swcHelpers } from '../src/core/swc-helpers.generated'

const ie11 = ['ie >= 11']

describe('SWC lowering', () => {
  it('lowers modern syntax to ES5 and wraps in an IIFE', async () => {
    const code = `const f = user => (user?.name ?? 'world') + [1, 2].map(n => n ** 2).join(',');
export class Box { #n = 1; inc() { return ++this.#n; } }
console.log(f({}), __VITE_IS_LEGACY__, __VITE_IS_MODERN__);`
    const result = await transformLegacyChunk({
      code,
      filename: 'main.js',
      targets: ie11,
      assumptions: {}
    })
    expect(result.code.startsWith('(function(){')).toBe(true)
    expect(result.code.endsWith('})();')).toBe(true)
    expect(result.code).not.toContain('?.( ')
    expect(result.code).not.toContain('??')
    expect(result.code).not.toContain('**')
    expect(result.code).not.toContain('#n')
    expect(result.code).toContain('true') // __VITE_IS_LEGACY__
    expect(result.code).not.toContain('__VITE_IS_LEGACY__')
    expect(result.code).not.toContain('__VITE_IS_MODERN__')
  })

  it('collects usage-based core-js polyfills', async () => {
    const detected = new Set<string>()
    await detectPolyfills(
      'const p = Promise.resolve(1); console.log(Array.from(new Set([1, 2])), p);',
      ie11,
      {},
      detected
    )
    expect(detected.size).toBeGreaterThan(0)
    expect([...detected].some((i) => i.startsWith('core-js/modules/'))).toBe(true)
  })

  it('replaces env markers in modern chunks', () => {
    expect(
      replaceEnvMarkersInModernChunk('if (__VITE_IS_LEGACY__) console.log(__VITE_IS_MODERN__)')
    ).toBe('if (false) console.log(true)')
  })

  it('uses swc-next for non-ES5 targets and inlines helpers for SystemJS', async () => {
    expect(needsEs5Lowering(['ie >= 11'])).toBe(true)
    expect(needsEs5Lowering(['chrome >= 64'])).toBe(false)

    const helpers = new Set<string>()
    const polyfills = new Set<string>()
    const result = await transformLegacyChunk({
      code: `import { v } from './shared-abc.js';
const x = a ?? Object.fromEntries([]);
export class Box { #n = 1; inc() { return ++this.#n; } }
export async function load() { await Promise.resolve(); return new Box().inc(); }
console.log(x, v, __VITE_IS_LEGACY__);`,
      filename: 'next.js',
      targets: ['iOS >= 10', 'Android >= 5'],
      assumptions: { noDocumentAll: true },
      toSystemJS: true,
      polyfills,
      helpers
    })
    expect(result.code.trim().startsWith('System.register(')).toBe(true)
    expect(result.code).not.toContain('@swc/helpers/')
    expect(result.code).toContain(swcHelperVarPrefix)
    expect(result.code).not.toContain('??')
    expect(result.code).toContain('true')
    expect(result.code).not.toContain('__VITE_IS_LEGACY__')
    expect(result.code).toContain('./shared-abc.js')
    expect(helpers.size).toBe(0)
    expect([...polyfills].some((p) => p.includes('es.object.from-entries'))).toBe(true)
  })

  it('strips PURE annotations so Rolldown keeps SystemJS class exports', async () => {
    const result = await transformLegacyChunk({
      code: `export class Box { #n = 1; inc() { return ++this.#n; } }
console.log(new Box().inc());`,
      filename: 'box.js',
      targets: ie11,
      assumptions: {},
      toSystemJS: true
    })
    expect(result.code).not.toContain('#__PURE__')
    expect(result.code).not.toContain('@__PURE__')
    expect(result.code).toMatch(/_export\(["'][^"']+["']/)
    expect(result.code).toContain('function Box()')
  })

  it('does not put helper registrations in SystemJS polyfills (keeps global registry for Farm)', async () => {
    const helpers = new Set<string>(['@swc/helpers/_/_class_private_field_init'])
    const chunk = await buildPolyfillChunk({
      imports: new Set<string>(),
      helpers,
      format: 'iife',
      fileName: (hash) => `polyfills-legacy-${hash}.js`
    })
    expect(chunk).toBeDefined()
    expect(chunk!.code).not.toContain('System.register("@swc/helpers/')
    expect(chunk!.code).not.toContain('=>')

    const globalChunk = await buildPolyfillChunk({
      imports: new Set<string>(),
      helpers,
      helperMode: 'global',
      format: 'iife',
      excludeSystemJS: true,
      fileName: (hash) => `polyfills-legacy-${hash}.js`
    })
    expect(globalChunk!.code).toContain('__unpluginLegacyHelpers')
  })

  it('ships self-contained static snippets for every @swc/helpers entry', () => {
    const names = Object.keys(swcHelpers)
    expect(names.length).toBeGreaterThan(100)
    for (const name of names) {
      const context: Record<string, unknown> = {}
      vm.runInNewContext(swcHelpers[name], context)
      if (typeof context[`${swcHelperVarPrefix}${name}`] !== 'function') {
        throw new Error(`Static helper snippet is not callable: ${name}`)
      }
    }
  })

  it('runs statically inlined helpers with nested dependencies in SystemJS', async () => {
    const result = await transformLegacyChunk({
      code: `export async function load() { return { ...(await Promise.resolve({ a: 1 })) }; }
export class Box { #n = 1; inc() { return ++this.#n; } }`,
      filename: 'nested.js',
      targets: ['iOS >= 10', 'Android >= 5'],
      assumptions: {},
      toSystemJS: true
    })
    expect(result.code).not.toContain('@swc/helpers/')
    expect(result.code).toContain(`${swcHelperVarPrefix}_async_to_generator`)
    expect(result.code).toContain(`${swcHelperVarPrefix}_object_spread`)

    const exportsObj: Record<string, any> = {}
    const fakeSystem = {
      register(
        _deps: string[],
        declare: (
          setExport: (name: string | Record<string, unknown>, value?: unknown) => void,
          module: unknown
        ) => { execute?: () => void } | undefined
      ) {
        const declared = declare((name: string | Record<string, unknown>, value: unknown) => {
          if (typeof name === 'string') exportsObj[name] = value
          else Object.assign(exportsObj, name)
        }, {})
        declared?.execute?.()
      }
    }
    vm.runInNewContext(result.code, { System: fakeSystem, console })
    expect(await exportsObj.load()).toEqual({ a: 1 })
    expect(new exportsObj.Box().inc()).toBe(2)
  })
})
