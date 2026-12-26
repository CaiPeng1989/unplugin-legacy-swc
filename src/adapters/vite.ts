import path from 'node:path'
import { fileURLToPath } from 'node:url'
import colors from 'picocolors'
import MagicString from 'magic-string'
import type { HtmlTagDescriptor, Plugin, ResolvedConfig, Rollup } from 'vite'
import type { JsMinifyOptions } from '@swc/core'
import {
  legacyCssFallbackTargets,
  legacyEnvVarMarker,
  legacySuffix,
  modernTargetsEsbuild,
  modulePreloadLinkRE,
  PLUGIN_NAME
} from '../constants'
import { getLegacyOutputFileName, isLegacyBundle, isLegacyChunk } from '../core/filename'
import { createLegacyHtmlTags, createModernChunkLegacyGuard } from '../core/html'
import { buildPolyfillChunk, type PolyfillChunkResult } from '../core/polyfills'
import {
  detectPolyfills,
  loadSwcCore,
  replaceEnvMarkersInModernChunk,
  resolveSwcMinifyOptions,
  transformLegacyChunk
} from '../core/swc'
import { resolveEsbuildTargets, resolveLegacyTargets, resolveOptions } from '../options'
import { cspHashes } from '../snippets'
import type { Options } from '../types'

/** Create the Vite plugin array. Mirrors @vitejs/plugin-legacy's multi-plugin architecture. */
export function createVitePlugins(options: Options = {}): Plugin[] {
  const resolved = resolveOptions(options)
  const { genLegacy, genModern } = resolved

  let config: ResolvedConfig
  let targets: Options['targets']
  let isRolldownBundler = false
  let explicitOxcMinification = false
  let supportsLegacyOxcMinification = false

  const facadeToLegacyChunkMap = new Map<string | null, string>()
  const facadeToLegacyImportMap = new Map<string | null, Rollup.OutputAsset>()
  const facadeToModernPolyfillMap = new Map<string | null, string>()
  const facadeToLegacyPolyfillMap = new Map<string | null, string>()
  const modernPolyfills = new Set<string>(resolved.modernPolyfillImports)
  const legacyPolyfills = new Set<string>(resolved.legacyPolyfills)
  const legacyHelpers = new Set<string>()
  const outputOptionsForLegacyChunks = new WeakSet<Rollup.NormalizedOutputOptions>()
  const outputToChunkFileNameToPolyfills = new WeakMap<
    Rollup.NormalizedOutputOptions,
    Map<string, { modern: Set<string>; legacy: Set<string> }> | null
  >()

  let overriddenBuildTarget = false
  let overriddenBuildTargetOnlyModern = false
  let overriddenDefaultModernTargets = false

  const warn = (message: string) => config?.logger?.warn(colors.yellow(message))
  const log = (...args: unknown[]) => {
    if (resolved.debug) console.log(`[${PLUGIN_NAME}]`, ...args)
  }
  const usesOxcOutputMinify = () =>
    isRolldownBundler &&
    supportsLegacyOxcMinification &&
    explicitOxcMinification &&
    (config.build.minify === 'oxc' || config.build.minify === true)
  const shouldUseSwcMinify = () => Boolean(config.build.minify) && !usesOxcOutputMinify()

  // Mark legacy output options before Vite's normal-phase esbuild/terser renderChunk
  // hooks run, so they do not strip `/*#__PURE__*/` annotations from SystemJS exports.
  const markLegacyOutputPlugin: Plugin = {
    name: `${PLUGIN_NAME}:mark-legacy-output`,
    enforce: 'pre',
    apply: 'build',
    renderChunk(_raw, chunk, opts) {
      if (isLegacyChunk(chunk.fileName)) {
        outputOptionsForLegacyChunks.add(opts)
      }
      return null
    }
  }

  const configPlugin: Plugin = {
    name: `${PLUGIN_NAME}:config`,
    async config(userConfig, env) {
      explicitOxcMinification = userConfig.build?.minify === 'oxc'

      if (env.command === 'build' && !userConfig.build?.ssr) {
        userConfig.build ??= {}
        if (genLegacy) {
          overriddenBuildTarget = userConfig.build.target !== undefined
          overriddenDefaultModernTargets = options.modernTargets !== undefined
        } else {
          overriddenBuildTargetOnlyModern = userConfig.build.target !== undefined
        }

        userConfig.build.target = options.modernTargets
          ? await resolveEsbuildTargets(options.modernTargets)
          : modernTargetsEsbuild

        if (genLegacy) {
          const legacyTargets = resolveLegacyTargets(
            path.resolve(userConfig.root ?? ''),
            options.targets
          )
          if (typeof legacyTargets === 'object' && !Array.isArray(legacyTargets)) {
            this.warn(
              `${PLUGIN_NAME} is using fallback CSS targets for object-form 'targets'. Pass a Browserslist string or array to choose legacy browsers.`
            )
            userConfig.build.cssTarget = legacyCssFallbackTargets
          } else {
            if (userConfig.build.cssTarget !== undefined) {
              this.warn(
                `${PLUGIN_NAME} overrode 'build.cssTarget'. Pass a Browserslist string or array to the plugin's 'targets' option to choose legacy browsers.`
              )
            }
            userConfig.build.cssTarget = await resolveEsbuildTargets(legacyTargets)
          }
        }
      }

      return {
        define: {
          'import.meta.env.LEGACY':
            env.command === 'serve' || userConfig.build?.ssr ? false : legacyEnvVarMarker
        }
      }
    },
    configResolved(resolvedConfig) {
      if (overriddenBuildTarget) {
        warn(`${PLUGIN_NAME} overrode 'build.target'. Pass 'targets' to this plugin instead.`)
      }
      if (overriddenBuildTargetOnlyModern) {
        warn(`${PLUGIN_NAME} overrode 'build.target'. Pass 'modernTargets' to this plugin instead.`)
      }
      if (overriddenDefaultModernTargets) {
        warn(
          `${PLUGIN_NAME} 'modernTargets' overrode the builtin targets of modern chunks. Some browsers between legacy and modern may not be supported.`
        )
      }
      if (resolvedConfig.isWorker) {
        warn(
          `${PLUGIN_NAME} should not be passed to 'worker.plugins'. Legacy chunks for workers are not supported.`
        )
      }
    }
  }

  const generatePolyfillPlugin: Plugin = {
    name: `${PLUGIN_NAME}:generate-polyfill-chunk`,
    enforce: 'pre',
    apply: 'build',
    async generateBundle(opts, bundle) {
      if (config.build.ssr) return
      const chunkToPolyfills = outputToChunkFileNameToPolyfills.get(opts)
      if (!chunkToPolyfills) {
        throw new Error(`Internal ${PLUGIN_NAME} error: discovered polyfills should exist`)
      }

      const useSwcMinify = shouldUseSwcMinify()

      if (!isLegacyBundle(bundle)) {
        for (const { modern } of chunkToPolyfills.values()) {
          modern.forEach((p) => modernPolyfills.add(p))
        }
        if (!modernPolyfills.size) return
        log('modern polyfills:', modernPolyfills)

        const chunk =
          (await buildVitePolyfillChunk({
            imports: modernPolyfills,
            format: 'esm',
            excludeSystemJS: true,
            config,
            isRolldownBundler,
            supportsLegacyOxcMinification
          })) ??
          (await buildPolyfillChunk({
            imports: modernPolyfills,
            format: 'esm',
            excludeSystemJS: true,
            minify: Boolean(useSwcMinify),
            sourceMaps: Boolean(config.build.sourcemap),
            fileName: (hash) => path.posix.join(config.build.assetsDir, `polyfills-${hash}.js`)
          }))
        if (!chunk) return

        let code = chunk.code
        if (genLegacy) {
          code = `${createModernChunkLegacyGuard(chunk.fileName)}${code}`
        }
        for (const key of Object.keys(bundle)) {
          const item = bundle[key]
          if (item.type === 'chunk' && item.facadeModuleId) {
            facadeToModernPolyfillMap.set(item.facadeModuleId, chunk.fileName)
          }
        }
        this.emitFile({
          type: 'prebuilt-chunk',
          name: 'polyfills',
          fileName: chunk.fileName,
          code,
          exports: [],
          ...(chunk.map ? { map: chunk.map } : {})
        } as any)
        return
      }

      if (!genLegacy) return

      for (const { legacy } of chunkToPolyfills.values()) {
        legacy.forEach((p) => legacyPolyfills.add(p))
      }
      if (resolved.detectLegacyPolyfills) {
        // SystemJS relies on Promise on IE11: https://github.com/systemjs/systemjs#ie11-support
        await detectPolyfills(
          'Promise.resolve(); Promise.all();',
          targets!,
          resolved.assumptions,
          legacyPolyfills
        )
      }

      if (!legacyPolyfills.size && !legacyHelpers.size && resolved.externalSystemJS) return
      log('legacy polyfills:', legacyPolyfills)

      const chunk =
        (await buildVitePolyfillChunk({
          imports: legacyPolyfills,
          format: 'iife',
          excludeSystemJS: resolved.externalSystemJS,
          config,
          isRolldownBundler,
          supportsLegacyOxcMinification
        })) ??
        (await buildPolyfillChunk({
          imports: legacyPolyfills,
          helpers: legacyHelpers,
          format: 'iife',
          excludeSystemJS: resolved.externalSystemJS,
          minify: Boolean(useSwcMinify),
          sourceMaps: Boolean(config.build.sourcemap),
          fileName: (hash) => path.posix.join(config.build.assetsDir, `polyfills-legacy-${hash}.js`)
        }))
      if (!chunk) return

      for (const key of Object.keys(bundle)) {
        const item = bundle[key]
        if (item.type === 'chunk' && item.facadeModuleId) {
          facadeToLegacyPolyfillMap.set(item.facadeModuleId, chunk.fileName)
        }
      }
      this.emitFile({
        type: 'prebuilt-chunk',
        name: 'polyfills-legacy',
        fileName: chunk.fileName,
        code: chunk.code,
        exports: [],
        ...(chunk.map ? { map: chunk.map } : {})
      } as any)
    }
  }

  const postPlugin: Plugin = {
    name: `${PLUGIN_NAME}:post-process`,
    enforce: 'post',
    apply: 'build',

    renderStart(opts) {
      outputToChunkFileNameToPolyfills.set(opts, null)
    },

    configResolved(resolvedConfig) {
      if (resolvedConfig.build.lib) {
        throw new Error(`${PLUGIN_NAME} does not support library mode.`)
      }
      config = resolvedConfig
      isRolldownBundler = 'rolldownOptions' in config.build
      const viteVersion = (this as any).meta?.viteVersion as string | undefined
      supportsLegacyOxcMinification = Boolean(
        isRolldownBundler &&
        viteVersion &&
        isVersionGte(viteVersion, legacyOxcMinificationSupportedVersion)
      )

      if (!genLegacy || config.build.ssr) return
      targets = resolveLegacyTargets(config.root, options.targets)
      log('targets:', targets, 'bundler:', isRolldownBundler ? 'rolldown' : 'rollup')

      const getLegacyOutput = (outputOptions: Rollup.OutputOptions = {}): Rollup.OutputOptions => ({
        ...outputOptions,
        // Bundle ESM first for both Rollup and Rolldown; SWC lowers and converts
        // to System.register uniformly so helpers can be inlined per chunk.
        format: 'esm' as Rollup.OutputOptions['format'],
        entryFileNames: getLegacyOutputFileName(
          outputOptions.entryFileNames,
          config.build.assetsDir
        ),
        chunkFileNames: getLegacyOutputFileName(
          outputOptions.chunkFileNames,
          config.build.assetsDir
        ),
        // When the host explicitly enables Oxc minification, let Rolldown/Oxc
        // minify legacy output chunks instead of skipping minification entirely.
        ...(usesOxcOutputMinify()
          ? ({ minify: { compress: { target: 'es2015' } } } as Rollup.OutputOptions)
          : {})
      })

      const bundleOptions = isRolldownBundler
        ? config.build.rolldownOptions
        : config.build.rollupOptions
      const { output } = bundleOptions
      bundleOptions.output = Array.isArray(output)
        ? [...output.map(getLegacyOutput), ...(genModern ? output : [])]
        : [getLegacyOutput(output), ...(genModern ? [output || {}] : [])]

      // Vite 8+ uses this hook to skip its internal esbuild/terser/post-processing
      // on legacy chunks (SWC handles them); earlier versions use the opts flags below.
      ;(config as any).isOutputOptionsForLegacyChunks = (
        opts: Rollup.NormalizedOutputOptions
      ): boolean => outputOptionsForLegacyChunks.has(opts)

      // Disable Vite's terser/esbuild post-processing on legacy chunks (SWC handles it).
      const terser = config.plugins.find((p) => p.name === 'vite:terser')
      if (terser && typeof terser.renderChunk === 'function') {
        const originalRenderChunk = terser.renderChunk
        terser.renderChunk = function (...args) {
          if (outputOptionsForLegacyChunks.has(args[2])) return null
          return originalRenderChunk.apply(this, args)
        }
      }
    },

    async renderChunk(raw, chunk, opts, { chunks }) {
      if (config.build.ssr) return null

      let chunkToPolyfills = outputToChunkFileNameToPolyfills.get(opts)
      if (!chunkToPolyfills) {
        chunkToPolyfills = new Map()
        for (const fileName of Object.keys(chunks)) {
          chunkToPolyfills.set(fileName, { modern: new Set(), legacy: new Set() })
        }
        outputToChunkFileNameToPolyfills.set(opts, chunkToPolyfills)
      }
      const polyfillsDiscovered = chunkToPolyfills.get(chunk.fileName)
      if (!polyfillsDiscovered) {
        throw new Error(
          `Internal ${PLUGIN_NAME} error: discovered polyfills for ${chunk.fileName} should exist`
        )
      }

      const sourceMaps = Boolean(
        (this as any).environment?.config?.build?.sourcemap ?? config.build.sourcemap
      )

      if (!isLegacyChunk(chunk.fileName)) {
        if (resolved.detectModernPolyfills) {
          await detectPolyfills(
            raw,
            resolved.modernTargets,
            resolved.assumptions,
            polyfillsDiscovered.modern
          )
        }
        if (!raw.includes(legacyEnvVarMarker) && !(genLegacy && chunk.isEntry)) {
          return null
        }
        const ms = new MagicString(raw)
        if (genLegacy && chunk.isEntry) {
          ms.prepend(createModernChunkLegacyGuard(chunk.fileName))
        }
        if (raw.includes(legacyEnvVarMarker)) {
          ms.overwrite(0, raw.length, replaceEnvMarkersInModernChunk(raw))
        }
        return sourceMaps
          ? { code: ms.toString(), map: ms.generateMap({ hires: 'boundary' }) }
          : { code: ms.toString() }
      }

      if (!genLegacy) return null
      outputOptionsForLegacyChunks.add(opts)

      if (!isRolldownBundler) {
        const internalOpts = opts as any
        internalOpts.__vite_skip_esbuild__ = true
        internalOpts.__vite_force_terser__ = true
        internalOpts.__vite_skip_asset_emit__ = true
      }

      const useSwcMinify = shouldUseSwcMinify()
      const result = await transformLegacyChunk({
        code: raw,
        filename: chunk.fileName,
        targets: targets!,
        assumptions: resolved.assumptions,
        sourceMaps,
        minify: useSwcMinify,
        minifyOptions: resolveSwcMinifyOptions(
          config.build.terserOptions as Record<string, unknown> | undefined
        ),
        toSystemJS: true,
        polyfills: resolved.detectLegacyPolyfills ? polyfillsDiscovered.legacy : undefined,
        helpers: legacyHelpers
      })
      return {
        code: result.code,
        ...(result.map ? { map: result.map } : {})
      }
    },

    transformIndexHtml(html, { chunk, bundle }) {
      if (config.build.ssr || !chunk) return
      if (chunk.fileName.includes(legacySuffix)) {
        facadeToLegacyChunkMap.set(chunk.facadeModuleId, chunk.fileName)
        const clientBuild = (config as any).environments?.client?.build ?? config.build
        if (clientBuild.chunkImportMap) {
          facadeToLegacyImportMap.set(
            chunk.facadeModuleId,
            bundle![getImportMapFilename(config)] as Rollup.OutputAsset
          )
        }
        if (genModern) return
      }

      let outputHtml = html
      if (!genModern) {
        outputHtml = outputHtml
          .replace(/<script type="module".*?<\/script>/g, '')
          .replace(modulePreloadLinkRE, '')
      }

      const clientBuild = (config as any).environments?.client?.build ?? config.build
      const htmlFilename = chunk.facadeModuleId?.replace(/\?.*$/, '')
      const modernPolyfillFilename = facadeToModernPolyfillMap.get(chunk.facadeModuleId)
      const legacyPolyfillFilename = facadeToLegacyPolyfillMap.get(chunk.facadeModuleId)
      const legacyEntryFilename = facadeToLegacyChunkMap.get(chunk.facadeModuleId)

      if (genModern && modernPolyfills.size && !modernPolyfillFilename) {
        throw new Error(`No corresponding modern polyfill chunk found for ${htmlFilename}`)
      }
      if (genLegacy && legacyPolyfills.size && !legacyPolyfillFilename) {
        throw new Error(`No corresponding legacy polyfill chunk found for ${htmlFilename}`)
      }
      if (genLegacy && !legacyEntryFilename) {
        throw new Error(`No corresponding legacy entry chunk found for ${htmlFilename}`)
      }

      const toAssetUrl = (filename: string) =>
        toAssetPathFromHtml(filename, chunk.facadeModuleId!, config)

      const tags = createLegacyHtmlTags({
        genModern,
        modernPolyfillUrl: modernPolyfillFilename ? toAssetUrl(modernPolyfillFilename) : undefined,
        legacyPolyfillUrl: legacyPolyfillFilename ? toAssetUrl(legacyPolyfillFilename) : undefined,
        legacyEntryUrl: legacyEntryFilename ? toAssetUrl(legacyEntryFilename) : undefined,
        importMapContent: clientBuild.chunkImportMap
          ? assetSourceToString(facadeToLegacyImportMap.get(chunk.facadeModuleId)!.source)
          : undefined
      })

      return { html: outputHtml, tags: tags as HtmlTagDescriptor[] }
    },

    generateBundle(_opts, bundle) {
      if (config.build.ssr) return
      if (isLegacyBundle(bundle) && genModern) {
        const importMapFilename = getImportMapFilename(config)
        for (const name of Object.keys(bundle)) {
          const item = bundle[name]
          if (
            item.type === 'asset' &&
            !name.endsWith('.map') &&
            !item.fileName.includes(legacySuffix) &&
            name !== importMapFilename
          ) {
            delete bundle[name]
          }
        }
      }
    }
  }

  return [markLegacyOutputPlugin, configPlugin, generatePolyfillPlugin, postPlugin]
}

/** Export CSP hashes for users with strict Content-Security-Policy. */
export { cspHashes }

const vitePolyfillsVirtualId = '\0unplugin-legacy/polyfills'
const legacyOxcMinificationSupportedVersion = '8.1.4'

function isVersionGte(version: string, minVersion: string): boolean {
  const core = version
    .split('-', 1)[0]
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0)
  const minCore = minVersion.split('.').map((n) => Number.parseInt(n, 10) || 0)
  for (let i = 0; i < 3; i++) {
    if ((core[i] ?? 0) !== minCore[i]) return (core[i] ?? 0) > minCore[i]
  }
  return !version.includes('-')
}

function swcPolyfillMinifyPlugin(minifyOptions: JsMinifyOptions): Plugin {
  return {
    name: `${PLUGIN_NAME}:polyfill-minify`,
    async renderChunk(code) {
      const swc = await loadSwcCore()
      const transformed = await swc.transform(code, {
        swcrc: false,
        configFile: false,
        sourceMaps: Boolean(minifyOptions.sourceMap),
        inputSourceMap: false,
        minify: true,
        jsc: { target: 'esnext', minify: minifyOptions }
      })
      return { code: transformed.code, map: transformed.map }
    }
  }
}

interface VitePolyfillChunkOptions {
  imports: Set<string>
  format: 'iife' | 'esm'
  excludeSystemJS: boolean
  config: ResolvedConfig
  isRolldownBundler: boolean
  supportsLegacyOxcMinification: boolean
}

/**
 * Build polyfills through a nested Vite build so Rolldown/Oxc (or SWC) handles
 * bundling and minification instead of spawning a separate esbuild pass.
 * Returns undefined when SWC minification is unavailable so the caller can
 * fall back to buildPolyfillChunk.
 */
async function buildVitePolyfillChunk({
  imports,
  format,
  excludeSystemJS,
  config,
  isRolldownBundler,
  supportsLegacyOxcMinification
}: VitePolyfillChunkOptions): Promise<PolyfillChunkResult | undefined> {
  const usesOxc =
    supportsLegacyOxcMinification && (config.build.minify === 'oxc' || config.build.minify === true)
  const minifyMode: 'oxc' | 'swc' | false = usesOxc ? 'oxc' : config.build.minify ? 'swc' : false

  let minifyOptions: JsMinifyOptions | undefined
  if (minifyMode === 'swc') {
    try {
      await loadSwcCore()
    } catch {
      return undefined
    }
    minifyOptions = {
      compress: { dead_code: true, keep_fargs: true, passes: 1 },
      mangle: true,
      safari10: true,
      ...resolveSwcMinifyOptions(config.build.terserOptions as Record<string, unknown> | undefined),
      sourceMap: Boolean(config.build.sourcemap)
    }
  }

  const { build } = await import('vite')
  const entries = [
    ...[...imports].map((i) => `import ${JSON.stringify(i)};`),
    ...(excludeSystemJS ? [] : ['import "systemjs/dist/s.min.js";'])
  ].join('\n')
  const prefix = format === 'iife' ? 'polyfills-legacy' : 'polyfills'
  const outputOptions: Record<string, unknown> = {
    format: format === 'iife' ? 'iife' : 'es',
    entryFileNames: path.posix.join(config.build.assetsDir, `${prefix}-[hash].js`)
  }
  if (isRolldownBundler) {
    outputOptions.minify = usesOxc ? { compress: { target: 'es2015' } } : false
  }

  const res = await build({
    mode: config.mode,
    root: path.dirname(fileURLToPath(import.meta.url)),
    configFile: false,
    logLevel: 'error',
    plugins: [
      {
        name: `${PLUGIN_NAME}:virtual-polyfills`,
        resolveId(id: string) {
          if (id === vitePolyfillsVirtualId) return id
        },
        load(id: string) {
          if (id === vitePolyfillsVirtualId) return entries
        }
      },
      ...(minifyOptions ? [swcPolyfillMinifyPlugin(minifyOptions)] : [])
    ],
    build: {
      write: false,
      minify: minifyMode === 'swc' ? false : minifyMode,
      assetsDir: config.build.assetsDir,
      sourcemap: config.build.sourcemap,
      [isRolldownBundler ? 'rolldownOptions' : 'rollupOptions']: {
        input: { polyfills: vitePolyfillsVirtualId },
        output: outputOptions
      }
    },
    esbuild: false,
    optimizeDeps: { esbuildOptions: { target: 'es5' } }
  } as any)

  const rollupOutput = Array.isArray(res) ? res[0] : res
  if (!rollupOutput || !('output' in rollupOutput)) return undefined
  const polyfillChunk = rollupOutput.output.find(
    (item): item is Rollup.OutputChunk => item.type === 'chunk' && item.isEntry
  )
  if (!polyfillChunk) return undefined
  const sourcemapFileName = (polyfillChunk as any).sourcemapFileName as string | undefined
  const mapAsset = sourcemapFileName
    ? rollupOutput.output.find(
        (item): item is Rollup.OutputAsset =>
          item.type === 'asset' && item.fileName === sourcemapFileName
      )
    : undefined
  return {
    fileName: polyfillChunk.fileName,
    code: polyfillChunk.code,
    map: mapAsset ? assetSourceToString(mapAsset.source) : undefined
  }
}

function getImportMapFilename(config: ResolvedConfig): string {
  const chunkImportMap =
    'rolldownOptions' in config.build
      ? (config.build as any).rolldownOptions.experimental?.chunkImportMap
      : undefined
  if (typeof chunkImportMap === 'object' && chunkImportMap?.fileName) {
    return chunkImportMap.fileName
  }
  return 'importmap.json'
}

function assetSourceToString(source: string | Uint8Array): string {
  return typeof source === 'string' ? source : new TextDecoder().decode(source)
}

function joinUrlSegments(a: string, b: string): string {
  if (!a || !b) return a || b || ''
  if (a.endsWith('/')) a = a.slice(0, -1)
  if (!b.startsWith('/')) b = `/${b}`
  return a + b
}

function getBaseInHTML(urlRelativePath: string, config: ResolvedConfig): string {
  return config.base === './' || config.base === ''
    ? path.posix.join(path.posix.relative(urlRelativePath, '').slice(0, -2), './')
    : config.base
}

/** Resolve an emitted asset URL in HTML, honoring base / relative base / renderBuiltUrl. */
function toAssetPathFromHtml(filename: string, htmlPath: string, config: ResolvedConfig): string {
  const relativeUrlPath = path.relative(config.root, htmlPath).replaceAll('\\', '/')
  const toRelative = (file: string) => getBaseInHTML(relativeUrlPath, config) + file
  const { renderBuiltUrl } = config.experimental
  let relative = config.base === '' || config.base === './'
  if (renderBuiltUrl) {
    const result = renderBuiltUrl(filename, {
      hostId: htmlPath,
      hostType: 'html',
      type: 'asset',
      ssr: Boolean(config.build.ssr)
    })
    if (typeof result === 'object') {
      if (result.runtime) {
        throw new Error(
          `{ runtime: "${result.runtime}" } is not supported for assets in html files: ${filename}`
        )
      }
      if (typeof result.relative === 'boolean') relative = result.relative
    } else if (result) {
      return result
    }
  }
  return relative
    ? toRelative(filename)
    : joinUrlSegments((config as any).decodedBase ?? config.base, filename)
}
