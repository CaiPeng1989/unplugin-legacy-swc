import path from 'node:path'
import { createRequire } from 'node:module'
import remapping from '@jridgewell/remapping'
import { transformSync as swcNextTransform } from '@swc-next/core'
import type { JsMinifyOptions, Output } from '@swc/core'
import browserslist from 'browserslist'
import MagicString from 'magic-string'
import { legacyEnvVarMarker, legacyHelpersGlobal, modernEnvVarMarker } from '../constants'
import { swcHelperVarPrefix, swcHelpers } from './swc-helpers.generated'

const require = createRequire(import.meta.url)

export type SwcTargets = string | string[] | Record<string, string>

let loadedSwcCore: Promise<typeof import('@swc/core')> | undefined
let coreJsVersion: string | undefined

/** Lazily load the optional `@swc/core` fallback for ES5 / IE11 targets. */
export function loadSwcCore() {
  return (loadedSwcCore ??= import('@swc/core'))
}

function getCoreJsVersion(): string {
  return (coreJsVersion ??= require('core-js/package.json').version as string)
}

/** Babel-compatible assumptions supported by @swc-next/core. */
const SWC_NEXT_ASSUMPTION_KEYS = [
  'constantSuper',
  'ignoreFunctionLength',
  'noDocumentAll',
  'objectRestNoSymbols',
  'privateFieldsAsProperties',
  'pureGetters',
  'setPublicClassFields',
  'setSpreadProperties'
] as const

function pickAssumptions(assumptions: Record<string, boolean>): Record<string, boolean> {
  const result: Record<string, boolean> = {}
  for (const key of SWC_NEXT_ASSUMPTION_KEYS) {
    if (assumptions[key] !== undefined) result[key] = assumptions[key]
  }
  return result
}

function toBrowserslistQueries(targets: SwcTargets): string[] {
  if (typeof targets === 'string') return [targets]
  if (Array.isArray(targets)) return targets
  return Object.entries(targets).map(([engine, version]) => `${engine} >= ${version}`)
}

const ES_EDITION_RE = /^es\d+$/i

/**
 * SWC Next's core transformer lowers ES2016–ES2022, but not ES2015 → ES5.
 * Detect whether any target browser lacks ES2015 class support, in which case
 * we fall back to `@swc/core` for true ES5 output.
 */
const es5LoweringCache = new Map<string, boolean>()

export function needsEs5Lowering(targets: SwcTargets): boolean {
  const key = JSON.stringify(toBrowserslistQueries(targets))
  const cached = es5LoweringCache.get(key)
  if (cached !== undefined) return cached
  let result: boolean
  if (typeof targets === 'string' && ES_EDITION_RE.test(targets)) {
    result = /^es3$|^es5$/i.test(targets)
  } else {
    try {
      result =
        browserslist([...toBrowserslistQueries(targets), 'not supports es6-class']).length > 0
    } catch {
      result = true
    }
  }
  es5LoweringCache.set(key, result)
  return result
}

function polyfillTarget(targets: SwcTargets): SwcTargets | undefined {
  if (typeof targets === 'string' && ES_EDITION_RE.test(targets)) return undefined
  return targets
}

const polyfillImportRE = /["']((?:core-js|regenerator-runtime)\/[^"']+)["']/g
const coreJsSideEffectImportRE = /^[ \t]*import[ \t]+["']core-js\/[^"']+["'];?[ \t]*\r?\n?/gm
const helperSpecifierRE = /["'](@swc\/helpers\/_\/[^"']+)["']/g
const helperImportRE =
  /^[ \t]*import[ \t]*\{[ \t]*_ as ([_$a-zA-Z][_$a-zA-Z0-9]*)[ \t]*\}[ \t]*from[ \t]*(["'])@swc\/helpers\/_\/([_a-zA-Z0-9]+)\2[ \t]*;?[ \t]*\r?\n?/gm

// Obsolete proposal modules forcefully replace standard Set methods; keep
// SWC's stable es.set.*.v2 polyfills instead (mirrors @vitejs/plugin-legacy).
const obsoleteSetProposalPolyfills = [
  'esnext.set.difference',
  'esnext.set.intersection',
  'esnext.set.is-disjoint-from',
  'esnext.set.is-subset-of',
  'esnext.set.is-superset-of',
  'esnext.set.symmetric-difference',
  'esnext.set.union'
]

/** Collect core-js / regenerator-runtime imports from swc-next's output. */
function collectPolyfills(code: string, list: Set<string>): void {
  for (const match of code.matchAll(polyfillImportRE)) {
    list.add(match[1])
  }
}

/** Strip the side-effect core-js imports injected by swc-next's usage-global mode. */
function stripCoreJsImports(code: string, collected: Set<string>): string {
  return code.replace(coreJsSideEffectImportRE, (line) => {
    const match = /["'](core-js\/[^"']+)["']/.exec(line)
    return match && collected.has(match[1]) ? '' : line
  })
}

function getHelpersDir(): string {
  return path.dirname(require.resolve('@swc/helpers/package.json'))
}

/**
 * Inline external `@swc/helpers/_/*` imports emitted by swc-next into the chunk
 * itself, keeping all other imports external so code-splitting references survive.
 *
 * Helper snippets are pre-bundled statically in `swc-helpers.generated.ts`, so
 * the common path is pure string substitution without bundling the whole chunk
 * with esbuild. Unknown helper names or unexpected import shapes fall back to
 * the esbuild bundler.
 */
async function inlineSwcHelpers(code: string, sourceMaps: boolean): Promise<string> {
  // A pre-existing identifier with the generated prefix would collide with the
  // static snippets; use the bundler fallback in that rare case.
  if (code.includes(swcHelperVarPrefix)) return inlineSwcHelpersWithEsbuild(code, sourceMaps)

  const snippets: string[] = []
  const seen = new Set<string>()
  const replaced = code.replace(
    helperImportRE,
    (line, local: string, _quote: string, name: string) => {
      const snippet = swcHelpers[name]
      if (!snippet) return line
      if (!seen.has(name)) {
        seen.add(name)
        snippets.push(snippet)
      }
      return `var ${local} = ${swcHelperVarPrefix}${name};`
    }
  )
  if (replaced.includes('@swc/helpers/')) return inlineSwcHelpersWithEsbuild(code, sourceMaps)
  return `${snippets.join('\n')}\n${replaced}`
}

/** Fallback for helper shapes not covered by the static map. */
async function inlineSwcHelpersWithEsbuild(code: string, sourceMaps: boolean): Promise<string> {
  const esbuild = await import('esbuild')
  const result = await esbuild.build({
    stdin: {
      contents: code,
      resolveDir: getHelpersDir(),
      sourcefile: 'legacy-chunk.js',
      loader: 'js'
    },
    bundle: true,
    write: false,
    format: 'esm',
    target: 'es2015',
    sourcemap: sourceMaps ? 'external' : false,
    legalComments: 'none',
    logLevel: 'silent',
    plugins: [
      {
        name: 'inline-swc-helpers-only',
        setup(build) {
          build.onResolve({ filter: /.*/ }, (args) => {
            if (args.path.startsWith('@swc/helpers/')) return undefined
            return { path: args.path, external: true }
          })
        }
      }
    ]
  })
  const output =
    result.outputFiles?.find((file) => file.path.endsWith('.js'))?.text ??
    result.outputFiles?.[0]?.text
  return (output ?? code).replace(/\/\/# sourceMappingURL=.*\s*$/, '')
}

/** Collect external `@swc/helpers/_/*` specifiers emitted by swc-next (script/global mode). */
function collectHelpers(code: string, list?: Set<string>): void {
  if (!list) return
  for (const match of code.matchAll(helperSpecifierRE)) {
    list.add(match[1])
  }
}

/** Detect actively used core-js polyfills for the given targets. */
export async function detectPolyfills(
  code: string,
  targets: SwcTargets,
  assumptions: Record<string, boolean>,
  list: Set<string>
): Promise<void> {
  const target = polyfillTarget(targets)
  if (!target) return
  if (needsEs5Lowering(targets)) {
    // ES5 targets already load `@swc/core`; reuse its `env.mode: 'usage'` so
    // swc-next does not have to be loaded as a second native engine.
    const swc = await loadSwcCore()
    const output = await swc.transform(code, {
      swcrc: false,
      configFile: false,
      env: {
        targets,
        bugfixes: true,
        loose: false,
        mode: 'usage',
        coreJs: getCoreJsVersion(),
        shippedProposals: true,
        exclude: obsoleteSetProposalPolyfills
      },
      jsc: { assumptions }
    })
    collectPolyfills(output.code, list)
    return
  }
  const output = swcNextTransform(code, {
    transformer: {
      target,
      assumptions: pickAssumptions(assumptions),
      polyfill: {
        mode: 'usage-global',
        coreJs: getCoreJsVersion(),
        target
      }
    }
  })
  collectPolyfills(output.code, list)
}

export interface TransformLegacyChunkOptions {
  code: string
  filename: string
  targets: SwcTargets
  assumptions: Record<string, boolean>
  sourceMaps?: boolean
  minify?: boolean
  minifyOptions?: JsMinifyOptions
  /** Convert ESM chunk to System.register (needed when bundler emits ESM for legacy output). */
  toSystemJS?: boolean
  /**
   * How `@swc/helpers/_/*` references are handled in the output.
   * `systemjs` inlines helpers into each chunk (no external System.register deps);
   * `global` rewrites `require("@swc/helpers/_/...")` to reads from the global
   * registry exposed by the legacy polyfill chunk (used by Farm).
   */
  helperMode?: 'systemjs' | 'global'
  /** Detect core-js polyfills from lowered code and add to `polyfills`. */
  polyfills?: Set<string>
  /** Collect `@swc/helpers/_/*` specifiers (only used in `global` helper mode). */
  helpers?: Set<string>
}

function replaceEnvMarkers(code: string): string {
  return code
    .replaceAll(legacyEnvVarMarker, 'true')
    .replaceAll(modernEnvVarMarker, 'false')
    .replaceAll('import.meta.env.LEGACY', 'true')
}

/**
 * Lower a modern chunk to legacy syntax and optionally convert it to SystemJS.
 * Script-format output is wrapped in an IIFE to isolate top-level helpers;
 * System.register output keeps its bare form (SWC places helpers inside the
 * `declare` closure, and Oxc's minifier would strip a redundant outer IIFE anyway).
 */
export async function transformLegacyChunk({
  code,
  filename,
  targets,
  assumptions,
  sourceMaps = false,
  minify = false,
  minifyOptions,
  toSystemJS = false,
  helperMode = 'systemjs',
  polyfills,
  helpers
}: TransformLegacyChunkOptions): Promise<Output> {
  const needsEs5 = needsEs5Lowering(targets)
  // ES5 path replaces env markers inside @swc/core via globals.vars; other paths
  // use JS-side replacement before swc-next.
  const prepared = needsEs5 ? code : replaceEnvMarkers(code)
  // SystemJS output discards intermediate maps, so avoid generating them at all.
  const emitSourceMaps = sourceMaps && !toSystemJS
  let loweredCode: string
  let loweredMap: unknown

  if (needsEs5) {
    // swc-next does not lower ES2015→ES5 yet; delegate to @swc/core (optional peer dep).
    let swc: typeof import('@swc/core')
    try {
      swc = await loadSwcCore()
    } catch {
      throw new Error(
        '[unplugin-legacy-swc] ES5 targets require `@swc/core` as an optional peer dependency ' +
          '(swc-next currently lowers ES2016–ES2022 only). Install `@swc/core` or raise `targets`.'
      )
    }
    const transformed = await swc.transform(prepared, {
      swcrc: false,
      configFile: false,
      filename,
      sourceMaps: emitSourceMaps,
      env: {
        targets,
        bugfixes: true,
        loose: false,
        mode: undefined,
        shippedProposals: true
      },
      ...(toSystemJS ? { module: { type: 'systemjs' } } : {}),
      jsc: {
        assumptions,
        transform: {
          optimizer: {
            globals: {
              vars: {
                [legacyEnvVarMarker]: 'true',
                [modernEnvVarMarker]: 'false',
                'import.meta.env.LEGACY': 'true'
              }
            }
          }
        },
        ...(minify
          ? {
              minify: {
                compress: {
                  dead_code: true,
                  keep_fargs: true,
                  passes: 1
                },
                mangle: true,
                safari10: true,
                ...minifyOptions
              }
            }
          : {})
      }
    })
    loweredCode = transformed.code
    loweredMap = transformed.map
  } else if (toSystemJS) {
    const polyfillTargetValue = polyfills ? polyfillTarget(targets) : undefined
    // 1. Lower syntax while keeping ESM so cross-chunk imports stay intact.
    //    When polyfill detection is enabled, piggyback on this pass via
    //    usage-global and strip the injected side-effect imports afterwards.
    const firstPass = swcNextTransform(prepared, {
      filename,
      sourceMap: emitSourceMaps,
      comments: 'none',
      parser: { sourceType: 'module', lang: 'js' },
      transformer: {
        target: targets,
        module: 'preserve',
        assumptions: pickAssumptions(assumptions),
        polyfill: polyfillTargetValue
          ? { mode: 'usage-global', coreJs: getCoreJsVersion(), target: polyfillTargetValue }
          : false
      }
    })
    let firstPassCode = firstPass.code
    if (polyfillTargetValue && polyfills) {
      collectPolyfills(firstPassCode, polyfills)
      firstPassCode = stripCoreJsImports(firstPassCode, polyfills)
    }
    // 2. Inline swc-next's external @swc/helpers imports into this chunk,
    //    skipping the esbuild round-trip entirely when no helpers are present.
    const inlined = firstPassCode.includes('@swc/helpers/')
      ? await inlineSwcHelpers(firstPassCode, emitSourceMaps)
      : firstPassCode
    // 3. Convert ESM to System.register without re-lowering syntax (no new helpers).
    const secondPass = swcNextTransform(inlined, {
      filename,
      sourceMap: emitSourceMaps,
      comments: 'none',
      parser: { sourceType: 'module', lang: 'js' },
      transformer: {
        target: 'esnext',
        module: 'systemjs',
        assumptions: pickAssumptions(assumptions),
        polyfill: false
      }
    })
    loweredCode = secondPass.code
    loweredMap = secondPass.map
  } else {
    // Script-format chunks (e.g. Farm) use global helpers via require(...) rewriting.
    const output = swcNextTransform(prepared, {
      filename,
      sourceMap: sourceMaps,
      comments: 'none',
      transformer: {
        target: targets,
        module: 'preserve',
        assumptions: pickAssumptions(assumptions),
        polyfill: false
      }
    })
    loweredCode = output.code
    loweredMap = output.map
  }

  // ES5 chunks are lowered by @swc/core, so polyfill detection remains a separate pass.
  // Non-ES5 SystemJS chunks collect polyfills during their first swc-next pass.
  if (needsEs5 && polyfills) {
    await detectPolyfills(loweredCode, targets, assumptions, polyfills)
  }

  // swc-next emits `require("@swc/helpers/_/...")` for script-format output
  // (no ESM wrapper). Point those lookups at the global helper registry that
  // the legacy polyfill chunk installs.
  if (helperMode === 'global') {
    collectHelpers(loweredCode, helpers)
    const requireRE = /require\((["'])(@swc\/helpers\/_[^"']+)\1\)/g
    loweredCode = loweredCode.replace(
      requireRE,
      (_match, _quote: string, specifier: string) =>
        `${legacyHelpersGlobal}[${JSON.stringify(specifier)}]`
    )
  }

  // SWC annotates lowered SystemJS `_export("x", ...)` calls with `/*#__PURE__*/`.
  // Rolldown's final tree-shaking pass drops those exports as pure expressions.
  // Blank the annotations with equal-length spaces to preserve source map columns.
  loweredCode = loweredCode
    .replace(/\/\*#__PURE__\*\//g, (match) => ' '.repeat(match.length))
    .replace(/\/\*\s*@__PURE__\s*\*\//g, (match) => ' '.repeat(match.length))

  if (minify && !needsEs5) {
    const esbuild = await import('esbuild')
    const minified = await esbuild.transform(loweredCode, {
      loader: 'js',
      minify: true,
      target: 'es2015',
      sourcemap: emitSourceMaps,
      sourcefile: filename
    })
    loweredCode = minified.code
    if (emitSourceMaps && minified.map) loweredMap = minified.map
  }

  // Only script-format chunks need an outer IIFE for scope isolation.
  let finalCode = loweredCode
  let wrappedMap: ReturnType<MagicString['generateMap']> | undefined
  if (!toSystemJS) {
    const ms = new MagicString(loweredCode)
    ms.prepend('(function(){')
    ms.append('})();')
    finalCode = ms.toString()
    wrappedMap = sourceMaps ? ms.generateMap({ hires: 'boundary', source: filename }) : undefined
  }
  const wrappedCode = finalCode

  if (wrappedMap && loweredMap) {
    const map = remapping([wrappedMap as never, loweredMap as never], () => null)
    return { code: wrappedCode, map: map.toString() }
  }
  return { code: wrappedCode, map: wrappedMap?.toString() }
}

/** Replace `__VITE_IS_LEGACY__` / `__VITE_IS_MODERN__` in a modern chunk. */
export function replaceEnvMarkersInModernChunk(code: string): string {
  if (
    !code.includes(legacyEnvVarMarker) &&
    !code.includes(modernEnvVarMarker) &&
    !code.includes('import.meta.env.LEGACY')
  ) {
    return code
  }
  return code
    .replaceAll(legacyEnvVarMarker, 'false')
    .replaceAll(modernEnvVarMarker, 'true')
    .replaceAll('import.meta.env.LEGACY', 'false')
}

export function resolveSwcMinifyOptions(
  terserOptions?: Record<string, unknown>
): JsMinifyOptions | undefined {
  if (!terserOptions) return undefined
  const { maxWorkers: _maxWorkers, ...rest } = terserOptions
  return rest as JsMinifyOptions
}
