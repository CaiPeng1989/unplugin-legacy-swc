import path from 'node:path'
import type { OutputAsset, OutputBundle, OutputChunk, Plugin } from 'rollup'
import { PLUGIN_NAME } from '../constants'
import { isLegacyBundle } from '../core/filename'
import { deriveLegacyAssets, injectLegacyHtmlTags } from './shared'
import { resolveLegacyTargets, resolveOptions } from '../options'
import type { Options } from '../types'

type Bundle = OutputBundle

/**
 * Native Rollup adapter. Derives a complete SystemJS legacy bundle (plus
 * modern/legacy polyfill chunks) from a modern ESM Rollup output in a single
 * pass, and injects the same script tags as `@vitejs/plugin-legacy` into any
 * `.html` assets present in the bundle.
 */
export function createRollupPlugin(options: Options = {}): Plugin {
  const resolved = resolveOptions(options)
  const targets = resolveLegacyTargets(process.cwd(), options.targets)
  const log = (...args: unknown[]) => {
    if (resolved.debug) console.log(`[${PLUGIN_NAME}:rollup]`, ...args)
  }

  return {
    name: PLUGIN_NAME,
    async generateBundle(outputOptions, bundle) {
      if (outputOptions.format !== 'es') {
        this.warn(
          `${PLUGIN_NAME} requires output.format to be 'es' (got '${outputOptions.format}'). ` +
            'Legacy SystemJS chunks cannot be derived from non-ESM output.'
        )
        return
      }
      if (isLegacyBundle(bundle)) return

      const modernChunks = Object.values(bundle).filter(
        (item): item is OutputChunk => item.type === 'chunk' && !item.fileName.includes('-legacy')
      )
      if (!modernChunks.length) return

      const assetsDir = path.posix.dirname(modernChunks[0]!.fileName)
      const derived = await deriveLegacyAssets(
        modernChunks.map((chunk) => ({
          fileName: chunk.fileName,
          code: chunk.code,
          isEntry: chunk.isEntry
        })),
        {
          resolved,
          targets,
          assetsDir,
          log
        }
      )

      const emitAsset = (fileName: string, code: string) => {
        this.emitFile({ type: 'asset', fileName, source: code })
      }

      if (derived.legacyPolyfill) {
        emitAsset(derived.legacyPolyfill.fileName, derived.legacyPolyfill.code)
      }
      for (const [fileName, code] of derived.legacyCode) {
        emitAsset(fileName, code)
      }
      if (derived.modernPolyfill) {
        emitAsset(derived.modernPolyfill.fileName, derived.modernPolyfill.code)
      }

      // Update modern chunks in place: resolve env markers and add the legacy guard.
      for (const chunk of modernChunks) {
        chunk.code = derived.modernCode.get(chunk.fileName) ?? chunk.code
      }

      if (!resolved.genModern) {
        for (const chunk of modernChunks) {
          delete bundle[chunk.fileName]
        }
        if (derived.modernPolyfill) delete bundle[derived.modernPolyfill.fileName]
      }

      injectHtmlAssets(bundle, {
        genModern: resolved.genModern,
        genLegacy: resolved.genLegacy,
        modernChunks,
        legacyNameMap: derived.legacyNames,
        modernPolyfillName: derived.modernPolyfill?.fileName,
        legacyPolyfillName: derived.legacyPolyfill?.fileName
      })
    }
  }
}

interface InjectHtmlOptions {
  genModern: boolean
  genLegacy: boolean
  modernChunks: OutputChunk[]
  legacyNameMap: Map<string, string>
  modernPolyfillName?: string
  legacyPolyfillName?: string
}

function injectHtmlAssets(bundle: Bundle, opts: InjectHtmlOptions): void {
  for (const item of Object.values(bundle)) {
    if (item.type !== 'asset' || !/\.html$/i.test(item.fileName)) continue
    const htmlAsset = item as OutputAsset
    const raw = assetSourceToString(htmlAsset.source)
    htmlAsset.source = injectLegacyHtmlTags(raw, htmlAsset.fileName, {
      genModern: opts.genModern,
      genLegacy: opts.genLegacy,
      modernChunks: opts.modernChunks.map((chunk) => ({
        fileName: chunk.fileName,
        isEntry: chunk.isEntry
      })),
      legacyNames: opts.legacyNameMap,
      modernPolyfillName: opts.modernPolyfillName,
      legacyPolyfillName: opts.legacyPolyfillName
    })
  }
}

function assetSourceToString(source: string | Uint8Array): string {
  return typeof source === 'string' ? source : new TextDecoder().decode(source)
}
