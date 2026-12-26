import crypto from 'node:crypto'
import { legacyEntryId, legacyPolyfillId } from './constants'

// https://gist.github.com/samthor/64b114e4a4f539915a95b91ffd340acc
// DO NOT ALTER THIS CONTENT (CSP hash must stay stable)
export const safari10NoModuleFix = `!function(){var e=document,t=e.createElement("script");if(!("noModule"in t)&&"onbeforeload"in t){var n=!1;e.addEventListener("beforeload",(function(e){if(e.target===t)n=!0;else if(!e.target.hasAttribute("nomodule")||!n)return;e.preventDefault()}),!0),t.type="module",t.src=".",e.head.appendChild(t),t.remove()}}();`

// Keep the script content constant so the CSP hash stays stable across builds;
// the entry path is provided via `data-src` on the script element.
export const systemJSInlineCode = `!function(){var e=document.getElementById('${legacyEntryId}');if(!e||"SCRIPT"!=e.tagName)for(var t=document.getElementsByTagName("script"),n=t.length;n--;){if(t[n].id=='${legacyEntryId}'){e=t[n];break}}System.import(e.getAttribute('data-src'))}()`

const detectModernBrowserVarName = '__vite_is_modern_browser'

/**
 * Inline module checking `import.meta.resolve`.
 * Kept unique per chunk id to work around a Safari 15.x bug where identical
 * inline modules only throw on the first import.
 * https://github.com/vitejs/vite/issues/22008
 */
const createDetectImportMetaResolveSupportModule = (chunkId: string | null) =>
  `data:text/javascript,${chunkId != null ? `${JSON.stringify(chunkId)};` : ''}if(!import.meta.resolve)throw Error("import.meta.resolve not supported")`

/** Detects support via syntax errors. */
export const detectModernBrowserDetector = `import.meta.url;import("_").catch(()=>1);(async function*(){})().next()`
export const detectModernBrowserCode = `import'${createDetectImportMetaResolveSupportModule(null)}';${detectModernBrowserDetector};window.${detectModernBrowserVarName}=true`

export const dynamicFallbackInlineCode = `!function(){if(window.${detectModernBrowserVarName}===true)return;console.warn("vite: loading legacy chunks, syntax error above and the same error below should be ignored");var e=document.getElementById("${legacyPolyfillId}");if(!e||"SCRIPT"!=e.tagName)for(var t=document.getElementsByTagName("script"),n=t.length;n--;){if(t[n].id=='${legacyPolyfillId}'){e=t[n];break}}var s=document.createElement("script");s.src=e.src,s.onload=function(){${systemJSInlineCode}},document.body.appendChild(s)}();`

export const createModernChunkLegacyGuard = (chunkId: string): string =>
  `import'${createDetectImportMetaResolveSupportModule(chunkId)}';export function __vite_legacy_guard(){${detectModernBrowserDetector}};`

export const cspHashes: string[] = [
  safari10NoModuleFix,
  systemJSInlineCode,
  detectModernBrowserCode,
  dynamicFallbackInlineCode
].map((i) => crypto.createHash('sha256').update(i).digest('base64'))
