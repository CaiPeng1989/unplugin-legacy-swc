import path from 'node:path'
import { legacyEnvVarMarker, PLUGIN_NAME } from '../constants'
import { isLegacyChunk, toLegacyAssetName } from '../core/filename'
import { createLegacyHtmlTags, serializeLegacyTags } from '../core/html'
import { buildPolyfillChunk } from '../core/polyfills'
import { detectPolyfills, transformLegacyChunk } from '../core/swc'
import { resolveLegacyTargets, resolveOptions } from '../options'
import type { Options } from '../types'

/** Structural subset of webpack / rspack Compiler shared by both implementations. */
export interface CompilerLike {
  options: any
  webpack?: any
  hooks: {
    thisCompilation: { tap: (name: string, fn: (compilation: CompilationLike) => void) => void }
  }
}

export interface CompilationLike {
  hooks: {
    processAssets: {
      tapPromise: (options: any, fn: (assets: Record<string, any>) => Promise<void>) => void
    }
  }
  emitAsset: (name: string, source: any) => void
  updateAsset?: (name: string, source: any) => void
  getAsset: (name: string) => any
  deleteAsset: (name: string) => void
  assets: Record<string, any>
  warnings?: unknown[]
  outputOptions?: { publicPath?: string }
}

/**
 * Attach legacy generation to a webpack / rspack compiler.
 * Works by lowering every emitted modern ESM chunk into a `-legacy` SystemJS
 * chunk with SWC, building a polyfill chunk, and injecting `<script nomodule>`
 * tags into generated HTML.
 */
export function attachCompilerPlugin(compiler: CompilerLike, options: Options = {}): void {
  const resolved = resolveOptions(options)
  if (compiler.options.mode === 'development') return

  const output = compiler.options.output ?? (compiler.options.output = {})
  if (!output.module) {
    // SystemJS output is produced from the modern ESM chunks.
    output.module = true
  }

  // Define `import.meta.env.LEGACY` as a marker string so modern and legacy
  // outputs can resolve it independently during processAssets.
  defineValue(compiler, 'import.meta.env.LEGACY', legacyEnvVarMarker)

  compiler.hooks.thisCompilation.tap(PLUGIN_NAME, (compilation) => {
    const conflicts = findConflictingOutputOptions(output)
    if (conflicts.length) {
      pushWarning(
        compilation,
        `output.module was enabled for legacy SystemJS chunks, but conflicting non-ESM output options are set (${conflicts.join(', ')}); legacy chunks may fail to load.`
      )
    }

    const assetMap = new Map<string, string>()
    const assetNames: string[] = []
    const state: {
      legacyPolyfillName?: string
      modernPolyfillName?: string
      publicPath: string
    } = { publicPath: '' }
    const legacyHelpers = new Set<string>()

    const makeRawSource = (source: string) => {
      const RawSource = compiler.webpack?.sources?.RawSource
      return RawSource ? new RawSource(source) : { source: () => source, size: () => source.length }
    }

    const transformHtml = (html: string) => {
      const tags = createLegacyHtmlTags({
        genModern: resolved.genModern,
        modernPolyfillUrl: state.modernPolyfillName
          ? withPublicPath(state.publicPath, state.modernPolyfillName)
          : undefined,
        legacyPolyfillUrl: state.legacyPolyfillName
          ? withPublicPath(state.publicPath, state.legacyPolyfillName)
          : undefined,
        legacyEntryUrl: resolveLegacyEntryForHtml(html, assetNames, state.publicPath)
      })
      return serializeLegacyTags(tags, html)
    }

    // Rewrite emitted HTML assets late in processAssets, independent of which
    // HTML plugin (Rspack native, Rsbuild's bundled copy, HtmlWebpackPlugin)
    // generated them.
    compilation.hooks.processAssets.tapPromise(
      {
        name: `${PLUGIN_NAME}:html-injection`,
        stage: CompilationStageReport - 1
      },
      async (assets) => {
        for (const name of Object.keys(assets)) {
          if (!name.endsWith('.html')) continue
          const html = String(assets[name].source())
          const updated = transformHtml(html)
          if (updated === html) continue
          if (compilation.updateAsset) {
            compilation.updateAsset(name, makeRawSource(updated))
          } else {
            compilation.emitAsset(name, makeRawSource(updated))
          }
        }
      }
    )

    compilation.hooks.processAssets.tapPromise(
      {
        name: PLUGIN_NAME,
        // Run before HTML plugins collect assets, but after regular chunks are emitted.
        stage: CompilationStageAdditional
      },
      async (assets) => {
        assetMap.clear()
        assetNames.length = 0
        for (const name of Object.keys(assets)) {
          if (name.endsWith('.js') && !isLegacyChunk(name)) {
            assetNames.push(name)
            assetMap.set(name, String(assets[name].source()))
          }
        }
        if (!assetNames.length) {
          pushWarning(
            compilation,
            `no .js assets found; legacy chunks are skipped. Set output.filename / output.chunkFilename to '.js' (Webpack's default '.mjs' is not scanned).`
          )
          return
        }

        const targets = resolveLegacyTargets(
          compiler.options.context ?? process.cwd(),
          options.targets
        )
        const modernPolyfills = new Set(resolved.modernPolyfillImports)
        const legacyPolyfills = new Set(resolved.legacyPolyfills)
        const sourceMaps = Boolean(compiler.options.devtool)
        const minimize = Boolean(compiler.options.optimization?.minimize)
        const publicPath = resolvePublicPath(compiler, compilation)
        state.publicPath = publicPath
        const assetsDir = assetNames
          .map((name) => path.posix.dirname(name))
          .sort((a, b) => a.split('/').length - b.split('/').length)[0]

        // Resolve the `__VITE_IS_LEGACY__` marker per output, mirroring Vite's define.
        const markerLiteral = JSON.stringify(legacyEnvVarMarker)
        const legacyInputMap = new Map<string, string>()
        for (const name of assetNames) {
          const rawCode = assetMap.get(name)!
          const normalized = rawCode
            .replaceAll(markerLiteral, legacyEnvVarMarker)
            .replaceAll(`'${legacyEnvVarMarker}'`, legacyEnvVarMarker)
          if (!normalized.includes(legacyEnvVarMarker)) {
            legacyInputMap.set(name, normalized)
            continue
          }
          const modernCode = normalized.replaceAll(legacyEnvVarMarker, 'false')
          if (compilation.updateAsset) {
            compilation.updateAsset(name, makeRawSource(modernCode))
          } else {
            compilation.emitAsset(name, makeRawSource(modernCode))
          }
          assetMap.set(name, modernCode)
          legacyInputMap.set(name, normalized)
        }

        if (resolved.genLegacy) {
          for (const name of assetNames) {
            const result = await transformLegacyChunk({
              code: legacyInputMap.get(name)!,
              filename: name,
              targets,
              assumptions: resolved.assumptions,
              sourceMaps,
              minify: minimize,
              toSystemJS: true,
              polyfills: resolved.detectLegacyPolyfills ? legacyPolyfills : undefined,
              helpers: legacyHelpers
            })
            const legacyName = toLegacyAssetName(name)
            const legacyCode = rewriteChunkReferences(result.code, assetNames)
            compilation.emitAsset(legacyName, makeRawSource(legacyCode))
            if (result.map) {
              compilation.emitAsset(`${legacyName}.map`, makeRawSource(result.map))
            }
          }

          if (resolved.detectLegacyPolyfills) {
            await detectPolyfills(
              'Promise.resolve(); Promise.all();',
              targets,
              resolved.assumptions,
              legacyPolyfills
            )
          }
          if (legacyPolyfills.size || legacyHelpers.size || !resolved.externalSystemJS) {
            const polyfill = await buildPolyfillChunk({
              imports: legacyPolyfills,
              helpers: legacyHelpers,
              format: 'iife',
              excludeSystemJS: resolved.externalSystemJS,
              minify: minimize,
              sourceMaps,
              fileName: (hash) => path.posix.join(assetsDir, `polyfills-legacy-${hash}.js`)
            })
            if (polyfill) {
              state.legacyPolyfillName = polyfill.fileName
              compilation.emitAsset(polyfill.fileName, makeRawSource(polyfill.code))
              if (polyfill.map) {
                compilation.emitAsset(`${polyfill.fileName}.map`, makeRawSource(polyfill.map))
              }
            }
          }
        }

        if (resolved.genModern && resolved.detectModernPolyfills) {
          for (const code of assetMap.values()) {
            await detectPolyfills(
              code,
              resolved.modernTargets,
              resolved.assumptions,
              modernPolyfills
            )
          }
        }
        if (modernPolyfills.size) {
          const polyfill = await buildPolyfillChunk({
            imports: modernPolyfills,
            format: 'esm',
            excludeSystemJS: true,
            minify: minimize,
            sourceMaps,
            fileName: (hash) => path.posix.join(assetsDir, `polyfills-${hash}.js`)
          })
          if (polyfill) {
            state.modernPolyfillName = polyfill.fileName
            compilation.emitAsset(polyfill.fileName, makeRawSource(polyfill.code))
          }
        }
      }
    )
  })
}

function pushWarning(compilation: CompilationLike, message: string): void {
  const text = `[${PLUGIN_NAME}] ${message}`
  if (compilation.warnings) {
    compilation.warnings.push(new Error(text))
  } else {
    console.warn(text)
  }
}

const NON_ESM_LIBRARY_TYPES = new Set([
  'commonjs',
  'commonjs2',
  'amd',
  'umd',
  'var',
  'this',
  'window',
  'self'
])

function findConflictingOutputOptions(output: any): string[] {
  const conflicts: string[] = []
  const libraryType = output.library?.type
  if (libraryType && NON_ESM_LIBRARY_TYPES.has(libraryType)) {
    conflicts.push(`output.library.type: '${libraryType}'`)
  }
  // Rsbuild defaults to 'array-push', which is compatible with its HTML runtime;
  // only CommonJS chunk format is fundamentally incompatible here.
  if (output.chunkFormat === 'commonjs') {
    conflicts.push(`output.chunkFormat: '${output.chunkFormat}'`)
  }
  if (output.scriptType === false) conflicts.push('output.scriptType: false')
  if (output.iife === true) conflicts.push('output.iife: true')
  return conflicts
}

function defineValue(compiler: CompilerLike, key: string, value: string): void {
  const DefinePlugin = compiler.webpack?.DefinePlugin
  if (!DefinePlugin) return
  const definitions = { [key]: JSON.stringify(value) }
  const plugins = (compiler.options.plugins ??= [])
  const existing = plugins.find((p: any) => p?.definitions && typeof p.definitions === 'object')
  if (existing) {
    Object.assign(existing.definitions, definitions)
  } else {
    plugins.push(new DefinePlugin(definitions))
  }
}

function resolvePublicPath(compiler: CompilerLike, compilation: CompilationLike): string {
  const value = compilation.outputOptions?.publicPath ?? compiler.options.output?.publicPath
  return typeof value === 'string' && value !== 'auto' ? value : ''
}

function withPublicPath(publicPath: string, fileName: string): string {
  return `${publicPath.replace(/\/?$/, '/')}${fileName.replace(/^\/+/, '')}`
}

/** Pick the first modern entry script present in the HTML and return its legacy counterpart. */
function resolveLegacyEntryForHtml(
  html: string,
  assetNames: string[],
  publicPath: string
): string | undefined {
  for (const name of assetNames) {
    const url = withPublicPath(publicPath, name)
    if (html.includes(url)) {
      return withPublicPath(publicPath, toLegacyAssetName(name))
    }
  }
  return assetNames.length
    ? withPublicPath(publicPath, toLegacyAssetName(assetNames[0]))
    : undefined
}

/** Rewrite dynamic chunk specifiers in lowered code to their `-legacy` variants. */
function rewriteChunkReferences(code: string, assetNames: string[]): string {
  const baseNames = new Set(assetNames.map((name) => path.posix.basename(name)))
  return code.replace(/(["'`])([^"'`\n]*?\.js)\1/g, (match, quote: string, value: string) => {
    if (value.includes('-legacy.js') || value.startsWith('data:')) return match
    const base = path.posix.basename(value)
    const isKnownChunk = baseNames.has(base)
    const isHashedChunkTemplate = /^\.[0-9a-f]{6,}\.js$/i.test(value)
    const isExtensionOnlyTemplate = value === '.js'
    if (!isKnownChunk && !isHashedChunkTemplate && !isExtensionOnlyTemplate) return match
    return `${quote}${value.replace(/\.js$/, '-legacy.js')}${quote}`
  })
}

// PROCESS_ASSETS_STAGE_ADDITIONAL / PROCESS_ASSETS_STAGE_REPORT (webpack 5 / rspack)
const CompilationStageAdditional = 100
const CompilationStageReport = 5000
