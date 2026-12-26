import path from 'node:path'
import type { OutputBundle, OutputChunk, Plugin as RolldownPlugin } from 'rolldown'
import { PLUGIN_NAME } from '../constants'
import { isLegacyBundle } from '../core/filename'
import { createModernChunkLegacyGuard } from '../core/html'
import { replaceEnvMarkersInModernChunk } from '../core/swc'
import { deriveLegacyAssets, injectLegacyHtmlTags } from './shared'
import { resolveLegacyTargets, resolveOptions } from '../options'
import type { Options } from '../types'

interface RenderedChunkLike {
  fileName: string
  isEntry: boolean
  facadeModuleId?: string | null
  moduleIds?: string[]
}

function isEsmFormat(format: string | undefined): boolean {
  return format === 'es' || format === 'esm'
}

/**
 * Replace Rolldown's preliminary hash placeholders (`name-!~{001}~.js`) in the
 * captured chunk source with the final emitted file names.
 */
function resolveChunkPlaceholders(
  code: string,
  chunks: Array<{ preliminaryFileName?: string; fileName: string }>
): string {
  let result = code
  for (const chunk of chunks) {
    if (!chunk.preliminaryFileName) continue
    const preliminary = path.posix.basename(chunk.preliminaryFileName)
    if (preliminary === path.posix.basename(chunk.fileName)) continue
    if (!result.includes(preliminary)) continue
    result = result.replaceAll(preliminary, path.posix.basename(chunk.fileName))
  }
  return result
}

/**
 * Native Rolldown adapter. Rolldown exposes `OutputChunk.code` as a read-only
 * getter, so modern-chunk post-processing happens in `renderChunk` while the
 * original chunk sources are captured there and used to derive the SystemJS
 * legacy bundle in `generateBundle`.
 */
export function createRolldownPlugin(options: Options = {}): RolldownPlugin {
  const resolved = resolveOptions(options)
  const targets = resolveLegacyTargets(process.cwd(), options.targets)
  const log = (...args: unknown[]) => {
    if (resolved.debug) console.log(`[${PLUGIN_NAME}:rolldown]`, ...args)
  }

  const rawByFileName = new Map<string, string>()

  const plugin: any = {
    name: PLUGIN_NAME,
    buildStart() {
      rawByFileName.clear()
    },
    renderChunk(code: string, chunk: RenderedChunkLike, outputOptions?: { format?: string }) {
      if (outputOptions && !isEsmFormat(outputOptions.format)) return null

      rawByFileName.set(chunk.fileName, code)

      let modern = replaceEnvMarkersInModernChunk(code)
      if (resolved.genLegacy && chunk.isEntry) {
        modern = `${createModernChunkLegacyGuard(chunk.fileName)}${modern}`
      }
      return modern === code ? null : modern
    },
    async generateBundle(outputOptions: { format?: string }, bundle: OutputBundle) {
      if (!isEsmFormat(outputOptions.format)) {
        this.warn(
          `${PLUGIN_NAME} requires an ESM output format (got '${outputOptions.format}'). ` +
            'Legacy SystemJS chunks cannot be derived from non-ESM output.'
        )
        return
      }
      if (
        isLegacyBundle(
          bundle as Record<string, { type: string; isEntry?: boolean; fileName: string }>
        )
      )
        return

      const allChunks = Object.values(bundle).filter(
        (item): item is OutputChunk => item.type === 'chunk'
      ) as unknown as Array<OutputChunk & RenderedChunkLike & { preliminaryFileName?: string }>
      const modernChunks = allChunks.filter((chunk) => !chunk.fileName.includes('-legacy'))
      if (!modernChunks.length) return

      const chunks = modernChunks.map((chunk) => {
        // Rolldown hash placeholders are only resolved in the final bundle; the
        // raw source captured in `renderChunk` still uses preliminary file names.
        const raw = rawByFileName.get(chunk.preliminaryFileName ?? chunk.fileName) ?? chunk.code
        return {
          fileName: chunk.fileName,
          code: resolveChunkPlaceholders(raw, allChunks),
          isEntry: chunk.isEntry
        }
      })

      const assetsDir = path.posix.dirname(modernChunks[0]!.fileName)
      const derived = await deriveLegacyAssets(chunks, {
        resolved,
        targets,
        assetsDir,
        log
      })

      const emitAsset = (fileName: string, source: string) => {
        this.emitFile({ type: 'asset', fileName, source })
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

      if (!resolved.genModern) {
        for (const chunk of modernChunks) {
          delete (bundle as Record<string, unknown>)[chunk.fileName]
        }
        if (derived.modernPolyfill)
          delete (bundle as Record<string, unknown>)[derived.modernPolyfill.fileName]
      }

      // HTML assets cannot have `source` replaced reliably across Rolldown versions;
      // re-emitting after removal works consistently.
      for (const item of Object.values(bundle)) {
        if (item.type !== 'asset' || !/\.html$/i.test(item.fileName)) continue
        const raw =
          typeof item.source === 'string' ? item.source : new TextDecoder().decode(item.source)
        const html = injectLegacyHtmlTags(raw, item.fileName, {
          genModern: resolved.genModern,
          genLegacy: resolved.genLegacy,
          modernChunks: modernChunks.map((chunk) => ({
            fileName: chunk.fileName,
            isEntry: chunk.isEntry
          })),
          legacyNames: derived.legacyNames,
          modernPolyfillName: derived.modernPolyfill?.fileName,
          legacyPolyfillName: derived.legacyPolyfill?.fileName
        })
        if (html === raw) continue
        const fileName = item.fileName
        delete (bundle as Record<string, unknown>)[fileName]
        emitAsset(fileName, html)
      }
    }
  }

  return plugin as RolldownPlugin
}
