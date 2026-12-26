export const PLUGIN_NAME = 'unplugin-legacy-swc'

export const legacyEnvVarMarker = '__VITE_IS_LEGACY__'
export const modernEnvVarMarker = '__VITE_IS_MODERN__'

export const defaultLegacyTargets = 'last 2 versions and not dead, > 0.3%, Firefox ESR'

/** Browsers supporting dynamic import + import.meta.resolve + async generator (esbuild syntax). */
export const modernTargetsEsbuild = [
  'es2020',
  'edge105',
  'firefox106',
  'chrome105',
  'safari16.4',
  'ios16.4'
]

/** Same set as `modernTargetsEsbuild` expressed in Browserslist syntax for SWC. */
export const modernTargetsBrowserslist =
  'edge>=105, firefox>=106, chrome>=105, safari>=16.4, chromeAndroid>=105, iOS>=16.4'

/** Prefixed CSS syntax fallbacks for object-form browserslist `targets`. */
export const legacyCssFallbackTargets = [
  'chrome4',
  'edge12',
  'firefox3.6',
  'ie10',
  'ios8.1',
  'opera9',
  'safari3.1'
]

export const legacySuffix = '-legacy'
export const legacyPolyfillId = 'vite-legacy-polyfill'
export const legacyEntryId = 'vite-legacy-entry'
export const polyfillVirtualId = '\0unplugin-legacy/polyfills'
/** Global registry exposing swc-next helpers to lowered script-format chunks (Farm). */
export const legacyHelpersGlobal = '__unpluginLegacyHelpers'

export const modulePreloadLinkRE = /<link(?![\w-])[^>]*?\srel=(['"])modulepreload\1[^>]*>/g

export const nonLeadingHashInFileNameRE = /[^/]+\[hash(?::\d+)?\]/
export const prefixedHashInFileNameRE = /\W?\[hash(?::\d+)?\]/
