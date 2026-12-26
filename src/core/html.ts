import { legacyEntryId, legacyPolyfillId } from '../constants'
import {
  createModernChunkLegacyGuard,
  detectModernBrowserCode,
  dynamicFallbackInlineCode,
  safari10NoModuleFix,
  systemJSInlineCode
} from '../snippets'
import type { LegacyTag } from '../types'

export interface LegacyHtmlTagsOptions {
  genModern: boolean
  modernPolyfillUrl?: string
  legacyPolyfillUrl?: string
  legacyEntryUrl?: string
  /** Inlined `<script type="systemjs-importmap">` content, if applicable. */
  importMapContent?: string
}

/** Build the same script tags as `@vitejs/plugin-legacy`, in the same order. */
export function createLegacyHtmlTags({
  genModern,
  modernPolyfillUrl,
  legacyPolyfillUrl,
  legacyEntryUrl,
  importMapContent
}: LegacyHtmlTagsOptions): LegacyTag[] {
  const tags: LegacyTag[] = []

  // 1. modern polyfills
  if (genModern && modernPolyfillUrl) {
    tags.push({
      tag: 'script',
      attrs: { type: 'module', crossorigin: true, src: modernPolyfillUrl },
      injectTo: 'head-prepend'
    })
  }

  // 2. systemjs import map (Vite rolldown chunkImportMap)
  if (importMapContent) {
    tags.push({
      tag: 'script',
      attrs: { type: 'systemjs-importmap' },
      children: importMapContent.replaceAll('<', '\\u003c'),
      injectTo: 'head-prepend'
    })
  }

  // 3. Safari 10.1 nomodule fix
  if (genModern) {
    tags.push({
      tag: 'script',
      attrs: { nomodule: true },
      children: safari10NoModuleFix,
      injectTo: 'body'
    })
  }

  // 4. legacy polyfills
  if (legacyPolyfillUrl) {
    tags.push({
      tag: 'script',
      attrs: {
        nomodule: genModern,
        crossorigin: true,
        id: legacyPolyfillId,
        src: legacyPolyfillUrl
      },
      injectTo: 'body'
    })
  }

  // 5. legacy entry via SystemJS
  if (legacyEntryUrl) {
    tags.push({
      tag: 'script',
      attrs: {
        nomodule: genModern,
        crossorigin: true,
        id: legacyEntryId,
        'data-src': legacyEntryUrl
      },
      children: systemJSInlineCode,
      injectTo: 'body'
    })
  }

  // 6. fallback for browsers with native ESM but without widely-available features
  if (legacyPolyfillUrl && legacyEntryUrl && genModern) {
    tags.push({
      tag: 'script',
      attrs: { type: 'module' },
      children: detectModernBrowserCode,
      injectTo: 'head-prepend'
    })
    tags.push({
      tag: 'script',
      attrs: { type: 'module' },
      children: dynamicFallbackInlineCode,
      injectTo: 'head-prepend'
    })
  }

  return tags
}

function escapeAttr(value: string | boolean): string {
  const str = value === true ? '' : String(value)
  return str.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
}

function serializeTag(tag: LegacyTag): string {
  const attrs = Object.entries(tag.attrs)
    .map(([key, value]) => (value === false ? '' : ` ${key}="${escapeAttr(value)}"`))
    .join('')
  return `<script${attrs}>${tag.children ?? ''}</script>`
}

/** Serialize tags for bundlers without a structured tag-injection API. */
export function serializeLegacyTags(tags: LegacyTag[], html: string): string {
  if (!tags.length) return html
  const headPrependTags = tags
    .filter((t) => t.injectTo === 'head-prepend')
    .map(serializeTag)
    .join('')
  const headTags = tags
    .filter((t) => t.injectTo === 'head')
    .map(serializeTag)
    .join('')
  const bodyPrependTags = tags
    .filter((t) => t.injectTo === 'body-prepend')
    .map(serializeTag)
    .join('')
  const bodyTags = tags
    .filter((t) => t.injectTo === 'body')
    .map(serializeTag)
    .join('')
  let out = html
  if (headPrependTags) {
    out = /<head[^>]*>/i.test(out)
      ? out.replace(/<head[^>]*>/i, (match) => `${match}\n${headPrependTags}`)
      : `${headPrependTags}${out}`
  }
  if (headTags) {
    out = /<\/head>/i.test(out)
      ? out.replace(/<\/head>/i, `${headTags}</head>`)
      : `${headTags}${out}`
  }
  if (bodyPrependTags) {
    out = /<body[^>]*>/i.test(out)
      ? out.replace(/<body[^>]*>/i, (match) => `${match}\n${bodyPrependTags}`)
      : `${out}\n${bodyPrependTags}`
  }
  if (bodyTags) {
    out = /<\/body>/i.test(out)
      ? out.replace(/<\/body>/i, `${bodyTags}</body>`)
      : `${out}${bodyTags}`
  }
  return out
}

export { createModernChunkLegacyGuard }
