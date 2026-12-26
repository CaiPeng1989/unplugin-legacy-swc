import crypto from 'node:crypto'
import path from 'node:path'
import type { JsPlugin } from '@farmfe/core'
import { PLUGIN_NAME } from '../constants'
import { deriveLegacyAssets, isLegacyFileName } from './shared'
import { resolveLegacyTargets, resolveOptions } from '../options'
import type { Options, ResolvedOptions } from '../types'

interface FarmResourceLike {
  name: string
  nameHash?: string
  bytes: number[]
  emitted: boolean
  shouldTransformOutputFilename?: boolean
  resourceType: string
  origin: { type: 'Module' | 'ResourcePot'; value: string }
  specialPlaceholders: Record<string, string>
}

interface FarmHtmlState {
  resolved: ResolvedOptions
  legacyNames: Map<string, string>
  modernPolyfillName?: string
  legacyPolyfillName?: string
}

function normalizePath(p: string): string {
  return p.replaceAll('\\', '/')
}

function decodeBytes(bytes: number[] | Uint8Array): string {
  return Buffer.from(bytes).toString('utf8')
}

function encodeBytes(code: string): number[] {
  return Array.from(Buffer.from(code, 'utf8'))
}

function cloneResource(resource: FarmResourceLike): FarmResourceLike {
  return JSON.parse(JSON.stringify(resource)) as FarmResourceLike
}

function hashContent(code: string): string {
  return crypto.createHash('sha256').update(code).digest('hex').slice(0, 16)
}

function createResource(
  template: FarmResourceLike | undefined,
  name: string,
  code: string,
  resourceType = 'js'
): FarmResourceLike {
  const base: FarmResourceLike = template
    ? cloneResource(template)
    : {
        name,
        nameHash: '',
        bytes: [],
        emitted: false,
        shouldTransformOutputFilename: true,
        resourceType,
        origin: { type: 'ResourcePot', value: name },
        specialPlaceholders: {}
      }
  base.name = name
  base.nameHash = hashContent(code)
  base.bytes = encodeBytes(code)
  base.emitted = false
  base.shouldTransformOutputFilename = true
  base.resourceType = resourceType
  base.origin = { type: 'ResourcePot', value: name }
  base.specialPlaceholders ??= {}
  return base
}

function isFarmJsResource(name: string, resource: FarmResourceLike): boolean {
  return resource.resourceType === 'js' && /\.m?js$/i.test(name) && !isLegacyFileName(name)
}

function readAttr(attrs: string, name: string): string | undefined {
  const re = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')
  const match = attrs.match(re)
  return match ? (match[2] ?? match[3] ?? match[4]) : undefined
}

function removeAttr(attrs: string, name: string): string {
  const re = new RegExp(`\\s+${name}(?:\\s*=\\s*("[^"]*"|'[^']*'|[^\\s>]+))?`, 'gi')
  return attrs.replace(re, '')
}

function setScriptSrc(attrs: string, src: string): string {
  const withoutSrc = removeAttr(attrs, 'src')
  return ` src="${src}"${withoutSrc}`.trimEnd()
}

function injectFarmHtml(raw: string, htmlFileName: string, state: FarmHtmlState): string {
  const { resolved, legacyNames, modernPolyfillName, legacyPolyfillName } = state
  const { genModern, genLegacy } = resolved

  const scriptTagRE = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi
  const modernBases = new Map<string, { modern: string; legacy: string }>()
  for (const [modern, legacy] of legacyNames) {
    modernBases.set(path.posix.basename(modern), { modern, legacy })
  }

  let hasAbsoluteScripts = false
  for (const match of raw.matchAll(scriptTagRE)) {
    const src = readAttr(match[1]!, 'src')
    if (src?.startsWith('/')) hasAbsoluteScripts = true
  }

  const toUrl = (resourceName: string): string => {
    if (hasAbsoluteScripts) return `/${resourceName.replace(/^\/+/, '')}`
    const htmlDir = path.posix.dirname(htmlFileName)
    const rel = path.posix.relative(htmlDir, resourceName)
    return rel.startsWith('.') ? rel : `./${rel}`
  }

  const polyfillTags: string[] = []
  if (genModern && modernPolyfillName) {
    polyfillTags.push(
      `<script type="module" crossorigin src="${toUrl(modernPolyfillName)}"></script>`
    )
  }
  if (genLegacy && legacyPolyfillName) {
    polyfillTags.push(
      `<script${genModern ? ' nomodule' : ''} crossorigin src="${toUrl(legacyPolyfillName)}"></script>`
    )
  }
  const polyfillHtml = polyfillTags.join('')

  let firstScriptInserted = false
  const html = raw.replace(scriptTagRE, (match, rawAttrs: string, body: string) => {
    const attrs = rawAttrs
    const src = readAttr(attrs, 'src')
    const srcBase = src ? path.posix.basename(src.split(/[?#]/, 1)[0]!) : undefined
    const mapped = srcBase ? modernBases.get(srcBase) : undefined
    if (!src || !mapped) {
      if (!firstScriptInserted) {
        firstScriptInserted = true
        return `${polyfillHtml}${match}`
      }
      return match
    }

    const prefix = src!.slice(0, src!.lastIndexOf(srcBase!))
    const legacySrc = `${prefix}${path.posix.basename(mapped.legacy)}`
    const legacyAttrs = setScriptSrc(removeAttr(attrs, 'type'), legacySrc)
    const legacyTag = `<script${genModern ? ' nomodule' : ''}${legacyAttrs}>${body}</script>`

    if (!genLegacy) {
      // Modern-only mode: optionally force module execution when a modern
      // polyfill chunk is present, so its module script loads first.
      const needsModule = Boolean(modernPolyfillName)
      const modernTag =
        needsModule && readAttr(attrs, 'type') === undefined
          ? `<script type="module"${attrs}>${body}</script>`
          : match
      if (!firstScriptInserted) {
        firstScriptInserted = true
        return `${polyfillHtml}${modernTag}`
      }
      return modernTag
    }

    let modernTag = match
    if (genModern) {
      const hasType = readAttr(attrs, 'type') !== undefined
      modernTag = hasType ? match : `<script type="module"${attrs}>${body}</script>`
      const result = `${modernTag}${legacyTag}`
      if (!firstScriptInserted) {
        firstScriptInserted = true
        return `${polyfillHtml}${result}`
      }
      return result
    }

    // Legacy-only mode: replace the modern script with the legacy one.
    if (!firstScriptInserted) {
      firstScriptInserted = true
      return `${polyfillHtml}${legacyTag}`
    }
    return legacyTag
  })

  if (polyfillHtml && !firstScriptInserted) {
    return /<\/body>/i.test(html)
      ? html.replace(/<\/body>/i, `${polyfillHtml}</body>`)
      : `${html}${polyfillHtml}`
  }
  return html
}

/**
 * Farm adapter. Farm 2 emits its own script-format (non-ESM) module runtime
 * rather than System.register modules, so the adapter lowers each emitted JS
 * resource in place to `-legacy` copies, emits a legacy polyfill chunk with
 * global helper registration, and rewrites HTML script tags to use
 * `type="module"` for modern chunks plus `nomodule` legacy chunks.
 */
export function createFarmPlugin(options: Options = {}): Partial<JsPlugin> {
  const resolved = resolveOptions(options)
  const log = (...args: unknown[]) => {
    if (resolved.debug) console.log(`[${PLUGIN_NAME}:farm]`, ...args)
  }

  let root = process.cwd()
  const state: FarmHtmlState = {
    resolved,
    legacyNames: new Map()
  }

  return {
    name: PLUGIN_NAME,
    priority: 1000,
    configResolved(config) {
      const resolvedRoot = (config as { root?: string } | undefined)?.root
      if (resolvedRoot) root = path.resolve(resolvedRoot)
    },
    finalizeResources: {
      async executor(param) {
        const resourcesMap = param.resourcesMap as unknown as Record<string, FarmResourceLike>
        const targets = resolveLegacyTargets(root, options.targets)

        state.legacyNames = new Map()
        state.modernPolyfillName = undefined
        state.legacyPolyfillName = undefined

        const jsEntries = Object.entries(resourcesMap).filter(([name, resource]) =>
          isFarmJsResource(name, resource)
        )
        if (!jsEntries.length) return resourcesMap

        const targetsList = jsEntries.map(([name, resource]) => ({
          fileName: normalizePath(name),
          code: decodeBytes(resource.bytes),
          // Farm chunks are classic scripts; the modern guard is ESM-only and
          // not needed because HTML selects modern/legacy via type=module/nomodule.
          isEntry: false
        }))

        const assetsDir = path.posix.dirname(targetsList[0]!.fileName)
        const derived = await deriveLegacyAssets(targetsList, {
          resolved,
          targets,
          assetsDir,
          helperMode: 'global',
          log
        })

        state.legacyNames = derived.legacyNames
        state.modernPolyfillName = derived.modernPolyfill?.fileName
        state.legacyPolyfillName = derived.legacyPolyfill?.fileName

        const template = jsEntries[0]![1]

        // Update modern JS resources in place (resolve env markers).
        for (const [name, resource] of jsEntries) {
          const normalizedName = normalizePath(name)
          const modernCode = derived.modernCode.get(normalizedName)
          if (modernCode === undefined) continue
          if (modernCode === decodeBytes(resource.bytes)) continue
          const updated = cloneResource(resource)
          updated.bytes = encodeBytes(modernCode)
          resourcesMap[name] = updated
        }

        // Emit legacy copies.
        for (const [legacyName, code] of derived.legacyCode) {
          resourcesMap[legacyName] = createResource(template, legacyName, code)
        }

        // Emit polyfill chunks.
        if (derived.legacyPolyfill) {
          resourcesMap[derived.legacyPolyfill.fileName] = createResource(
            template,
            derived.legacyPolyfill.fileName,
            derived.legacyPolyfill.code
          )
        }
        if (derived.modernPolyfill) {
          resourcesMap[derived.modernPolyfill.fileName] = createResource(
            template,
            derived.modernPolyfill.fileName,
            derived.modernPolyfill.code
          )
        }

        // Drop modern outputs when modern chunks are disabled.
        if (!resolved.genModern) {
          for (const [name] of jsEntries) {
            delete resourcesMap[name]
          }
          if (derived.modernPolyfill) delete resourcesMap[derived.modernPolyfill.fileName]
        }

        return resourcesMap
      }
    },
    transformHtml: {
      order: 2,
      async executor({ htmlResource }) {
        const resource = htmlResource as unknown as FarmResourceLike
        const raw = decodeBytes(resource.bytes)
        const html = injectFarmHtml(raw, normalizePath(resource.name), state)
        if (html !== raw) {
          resource.bytes = encodeBytes(html)
        }
        return resource as never
      }
    }
  }
}
