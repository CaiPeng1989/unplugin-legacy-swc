import browserslist from 'browserslist'
import { defaultLegacyTargets, modernTargetsBrowserslist } from './constants'
import type { Options, ResolvedOptions } from './types'

const { loadConfig: browserslistLoadConfig } = browserslist

/** Resolve legacy targets from options, browserslist config, or built-in default. */
export function resolveLegacyTargets(
  root: string,
  targets?: Options['targets']
): string | string[] | Record<string, string> {
  return targets || browserslistLoadConfig({ path: root }) || defaultLegacyTargets
}

// Lazy import: `browserslist-to-esbuild` is ESM-only and only needed for builds.
let browserslistToEsbuild: ((targets: string | string[]) => string[]) | undefined
async function loadBrowserslistToEsbuild() {
  if (!browserslistToEsbuild) {
    const mod = await import('browserslist-to-esbuild')
    browserslistToEsbuild = mod.default
  }
  return browserslistToEsbuild
}

export async function resolveEsbuildTargets(
  targets: string | string[] | Record<string, string>
): Promise<string[]> {
  const convert = await loadBrowserslistToEsbuild()
  return convert(targets as string | string[])
}

/** Normalize a Browserslist polyfill specifier to a concrete import path. */
export function normalizePolyfillSpecifier(specifier: string): string {
  if (specifier.startsWith('regenerator')) {
    return 'regenerator-runtime/runtime.js'
  }
  return specifier.includes('/') ? `core-js/${specifier}` : `core-js/modules/${specifier}.js`
}

export function resolveOptions(options: Options = {}): ResolvedOptions {
  const genLegacy = options.renderLegacyChunks !== false
  const genModern = options.renderModernChunks !== false
  if (!genLegacy && !genModern) {
    throw new Error('`renderLegacyChunks` and `renderModernChunks` cannot be both false')
  }

  const legacyPolyfills = new Set<string>()
  const modernPolyfillImports = new Set<string>()

  if (Array.isArray(options.polyfills)) {
    options.polyfills.forEach((i) => legacyPolyfills.add(normalizePolyfillSpecifier(i)))
  }
  options.additionalLegacyPolyfills?.forEach((i) => legacyPolyfills.add(i))

  if (Array.isArray(options.modernPolyfills) && genModern) {
    options.modernPolyfills.forEach((i) => modernPolyfillImports.add(normalizePolyfillSpecifier(i)))
  }
  options.additionalModernPolyfills?.forEach((i) => modernPolyfillImports.add(i))

  const debugFlags = (process.env.DEBUG || '').split(',')
  const debug =
    debugFlags.includes('vite:*') ||
    debugFlags.includes('vite:legacy') ||
    debugFlags.includes('unplugin:legacy')

  return {
    targets: defaultLegacyTargets,
    modernTargets: options.modernTargets || modernTargetsBrowserslist,
    polyfills: options.polyfills ?? true,
    additionalLegacyPolyfills: options.additionalLegacyPolyfills ?? [],
    additionalModernPolyfills: options.additionalModernPolyfills ?? [],
    modernPolyfills: options.modernPolyfills ?? false,
    renderLegacyChunks: options.renderLegacyChunks ?? true,
    renderModernChunks: options.renderModernChunks ?? true,
    externalSystemJS: options.externalSystemJS ?? false,
    assumptions: options.assumptions ?? {},
    genLegacy,
    genModern,
    legacyPolyfills,
    modernPolyfillImports,
    detectLegacyPolyfills: options.polyfills !== false && !Array.isArray(options.polyfills),
    detectModernPolyfills: Boolean(options.modernPolyfills) && genModern,
    debug
  }
}
