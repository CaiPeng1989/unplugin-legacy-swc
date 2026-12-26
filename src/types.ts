/**
 * Options aligned with `@vitejs/plugin-legacy`.
 * https://github.com/vitejs/vite/tree/main/packages/plugin-legacy
 */
export interface Options {
  /** Legacy browser targets (Browserslist query or object form). */
  targets?: string | string[] | Record<string, string>
  /** Modern browser targets used for polyfill detection and build target. */
  modernTargets?: string | string[]
  /** Auto-detect polyfills by usage, or provide explicit polyfill specifiers, or disable. Default: true */
  polyfills?: boolean | string[]
  additionalLegacyPolyfills?: string[]
  additionalModernPolyfills?: string[]
  /** Generate modern polyfills chunk. Default: false */
  modernPolyfills?: boolean | string[]
  /** Generate SystemJS legacy chunks. Default: true */
  renderLegacyChunks?: boolean
  /** Do not bundle SystemJS runtime into the legacy polyfill chunk. Default: false */
  externalSystemJS?: boolean
  /** Generate modern (ESM) chunks. Default: true */
  renderModernChunks?: boolean
  /** SWC compiler assumptions: https://swc.rs/docs/configuration/compilation#jscassumptions */
  assumptions?: Record<string, boolean>
}

export interface ResolvedOptions {
  targets: string | string[] | Record<string, string>
  modernTargets: string | string[]
  polyfills: boolean | string[]
  additionalLegacyPolyfills: string[]
  additionalModernPolyfills: string[]
  modernPolyfills: boolean | string[]
  renderLegacyChunks: boolean
  renderModernChunks: boolean
  externalSystemJS: boolean
  assumptions: Record<string, boolean>
  genLegacy: boolean
  genModern: boolean
  /** Explicitly requested legacy polyfill imports (normalized). */
  legacyPolyfills: Set<string>
  /** Explicitly requested modern polyfill imports (normalized). */
  modernPolyfillImports: Set<string>
  /** Whether to auto-detect polyfills for legacy chunks. */
  detectLegacyPolyfills: boolean
  /** Whether to auto-detect polyfills for modern chunks. */
  detectModernPolyfills: boolean
  debug: boolean
}

export interface LegacyTag {
  tag: 'script'
  attrs: Record<string, string | boolean>
  children?: string
  injectTo: 'head' | 'head-prepend' | 'body' | 'body-prepend'
}
