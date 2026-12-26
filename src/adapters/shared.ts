import path from 'node:path'
import { legacySuffix, modulePreloadLinkRE } from '../constants'
import { toLegacyAssetName } from '../core/filename'
import {
  createLegacyHtmlTags,
  createModernChunkLegacyGuard,
  serializeLegacyTags
} from '../core/html'
import { buildPolyfillChunk } from '../core/polyfills'
import type { SwcTargets } from '../core/swc'
import {
  detectPolyfills,
  needsEs5Lowering,
  replaceEnvMarkersInModernChunk,
  transformLegacyChunk
} from '../core/swc'
import type { ResolvedOptions } from '../types'

export interface ModernChunkInput {
  fileName: string
  code: string
  isEntry: boolean
}

export interface DerivedPolyfill {
  fileName: string
  code: string
  map?: string
}

export interface DerivedLegacyAssets {
  legacyNames: Map<string, string>
  modernCode: Map<string, string>
  legacyCode: Map<string, string>
  modernPolyfill?: DerivedPolyfill
  legacyPolyfill?: DerivedPolyfill
}

export interface DeriveLegacyOptions {
  resolved: ResolvedOptions
  targets: SwcTargets
  assetsDir: string
  minify?: boolean
  sourceMaps?: boolean
  /**
   * `systemjs` (default) emits System.register modules with `@swc/helpers` inlined
   * into each chunk. `global` keeps the original script format (used by Farm, whose
   * runtime is not SystemJS) and exposes helpers as `window.__unpluginLegacyHelpers`.
   */
  helperMode?: 'systemjs' | 'global'
  log?: (...args: unknown[]) => void
}

/**
 * Derive the complete legacy asset graph (lowered chunks, modern/legacy polyfill
 * chunks and modern chunk post-processing) from modern ESM/script chunks.
 * Shared by the Rollup, Rolldown, esbuild and Farm adapters.
 */
export async function deriveLegacyAssets(
  chunks: ModernChunkInput[],
  opts: DeriveLegacyOptions
): Promise<DerivedLegacyAssets> {
  const {
    resolved,
    targets,
    assetsDir,
    minify = false,
    sourceMaps = false,
    helperMode = 'systemjs',
    log
  } = opts

  const legacyNames = new Map<string, string>()
  for (const chunk of chunks) {
    legacyNames.set(chunk.fileName, toLegacyAssetName(chunk.fileName))
  }

  const modernPolyfills = new Set<string>(resolved.modernPolyfillImports)
  const legacyPolyfills = new Set<string>(resolved.legacyPolyfills)
  const legacyHelpers = new Set<string>()

  if (resolved.detectModernPolyfills) {
    for (const chunk of chunks) {
      await detectPolyfills(
        chunk.code,
        resolved.modernTargets,
        resolved.assumptions,
        modernPolyfills
      )
    }
  }
  if (resolved.detectLegacyPolyfills) {
    // Non-ES5 SystemJS chunks collect polyfills during transformLegacyChunk's
    // first swc-next pass (usage-global), so skip the duplicate pre-scan here.
    const mergedInTransform = helperMode === 'systemjs' && !needsEs5Lowering(targets)
    if (!mergedInTransform) {
      for (const chunk of chunks) {
        await detectPolyfills(chunk.code, targets, resolved.assumptions, legacyPolyfills)
      }
    }
    if (helperMode === 'systemjs') {
      // SystemJS relies on Promise on IE11: https://github.com/systemjs/systemjs#ie11-support
      await detectPolyfills(
        'Promise.resolve(); Promise.all();',
        targets,
        resolved.assumptions,
        legacyPolyfills
      )
    }
  }

  log?.('modern polyfills:', modernPolyfills, 'legacy polyfills:', legacyPolyfills)

  let modernPolyfill: DerivedPolyfill | undefined
  let legacyPolyfill: DerivedPolyfill | undefined
  const legacyCode = new Map<string, string>()

  if (resolved.genModern && modernPolyfills.size) {
    const polyfill = await buildPolyfillChunk({
      imports: modernPolyfills,
      format: 'esm',
      excludeSystemJS: true,
      minify,
      sourceMaps,
      fileName: (hash) => path.posix.join(assetsDir, `polyfills-${hash}.js`)
    })
    if (polyfill) {
      modernPolyfill = {
        fileName: polyfill.fileName,
        code: resolved.genLegacy
          ? `${createModernChunkLegacyGuard(polyfill.fileName)}${polyfill.code}`
          : polyfill.code,
        map: polyfill.map
      }
    }
  }

  if (resolved.genLegacy) {
    for (const chunk of chunks) {
      const legacyFileName = legacyNames.get(chunk.fileName)!
      const lowered = await transformLegacyChunk({
        code: chunk.code,
        filename: legacyFileName,
        targets,
        assumptions: resolved.assumptions,
        sourceMaps,
        minify,
        toSystemJS: helperMode === 'systemjs',
        helperMode,
        polyfills: resolved.detectLegacyPolyfills ? legacyPolyfills : undefined,
        helpers: legacyHelpers
      })
      legacyCode.set(legacyFileName, rewriteChunkReferences(lowered.code, legacyNames))
    }

    const needsLegacyPolyfill =
      helperMode === 'systemjs'
        ? legacyPolyfills.size > 0 || !resolved.externalSystemJS
        : legacyPolyfills.size > 0 || legacyHelpers.size > 0

    if (needsLegacyPolyfill) {
      const polyfill = await buildPolyfillChunk({
        imports: legacyPolyfills,
        helpers: legacyHelpers,
        helperMode,
        format: 'iife',
        excludeSystemJS: helperMode === 'global' || resolved.externalSystemJS,
        minify,
        sourceMaps,
        fileName: (hash) => path.posix.join(assetsDir, `polyfills-legacy-${hash}.js`)
      })
      if (polyfill) {
        legacyPolyfill = {
          fileName: polyfill.fileName,
          code: polyfill.code,
          map: polyfill.map
        }
      }
    }
  }

  const modernCode = new Map<string, string>()
  for (const chunk of chunks) {
    let code = replaceEnvMarkersInModernChunk(chunk.code)
    if (resolved.genLegacy && chunk.isEntry) {
      code = `${createModernChunkLegacyGuard(chunk.fileName)}${code}`
    }
    modernCode.set(chunk.fileName, code)
  }

  return {
    legacyNames,
    modernCode,
    legacyCode,
    modernPolyfill,
    legacyPolyfill
  }
}

/** Rewrite static/dynamic imports and chunk references from modern names to `-legacy` names. */
export function rewriteChunkReferences(code: string, legacyNameMap: Map<string, string>): string {
  let result = code
  for (const [modernFile, legacyFile] of legacyNameMap) {
    const modernBase = path.posix.basename(modernFile)
    const legacyBase = path.posix.basename(legacyFile)
    if (modernBase === legacyBase) continue
    const escaped = modernBase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(`(["'\`])([^"'\`]*?/)?${escaped}(["'\`])`, 'g')
    result = result.replace(
      re,
      (_match, open: string, prefix: string = '', close: string) =>
        `${open}${prefix}${legacyBase}${close}`
    )
  }
  return result
}

export interface HtmlInjectionInput {
  genModern: boolean
  genLegacy: boolean
  modernChunks: Array<{ fileName: string; isEntry: boolean }>
  legacyNames: Map<string, string>
  modernPolyfillName?: string
  legacyPolyfillName?: string
}

/**
 * Inject legacy script tags into a raw HTML string. Works for bundlers without a
 * structured HTML transform API (Rollup, Rolldown, esbuild asset pass).
 */
export function injectLegacyHtmlTags(
  raw: string,
  htmlFileName: string,
  opts: HtmlInjectionInput
): string {
  const htmlDir = path.posix.dirname(htmlFileName)
  const scriptSrcs = [...raw.matchAll(/<script\b[^>]*\bsrc=(["'])([^"']+)\1[^>]*>/gi)].map(
    (match) => match[2]
  )
  const absoluteUrls = scriptSrcs.some((src) => src.startsWith('/'))

  const toUrl = (fileName: string): string => {
    if (absoluteUrls) return `/${fileName.replace(/^\/+/, '')}`
    const relative = path.posix.relative(htmlDir, fileName)
    return relative.startsWith('.') ? relative : `./${relative}`
  }

  let html = raw
  if (!opts.genModern) {
    html = html
      .replace(/<script\b[^>]*\btype=(["'])module\1[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(modulePreloadLinkRE, '')
  }

  let legacyEntryUrl: string | undefined
  if (opts.genLegacy) {
    const entrySrc = scriptSrcs.find((src) =>
      [...opts.legacyNames.keys()].some((file) => src.endsWith(path.posix.basename(file)))
    )
    if (entrySrc) {
      const modernFileName = [...opts.legacyNames.keys()].find((file) =>
        entrySrc.endsWith(path.posix.basename(file))
      )!
      const legacyFileName = opts.legacyNames.get(modernFileName)!
      const prefix = entrySrc.slice(0, entrySrc.lastIndexOf(path.posix.basename(modernFileName)))
      legacyEntryUrl = `${prefix}${path.posix.basename(legacyFileName)}`
    } else if (opts.genModern) {
      const entry = opts.modernChunks.find((chunk) => chunk.isEntry) ?? opts.modernChunks[0]
      legacyEntryUrl = entry ? toUrl(opts.legacyNames.get(entry.fileName)!) : undefined
    }
  }

  const modernPolyfillUrl =
    opts.genModern && opts.modernPolyfillName ? toUrl(opts.modernPolyfillName) : undefined
  const legacyPolyfillUrl =
    opts.genLegacy && opts.legacyPolyfillName ? toUrl(opts.legacyPolyfillName) : undefined

  const tags = createLegacyHtmlTags({
    genModern: opts.genModern,
    modernPolyfillUrl,
    legacyPolyfillUrl,
    legacyEntryUrl
  })
  return serializeLegacyTags(tags, html)
}

export function isLegacyFileName(fileName: string): boolean {
  return fileName.includes(legacySuffix)
}
