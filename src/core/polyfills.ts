import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import path from 'node:path'
import { legacyHelpersGlobal } from '../constants'

const require = createRequire(import.meta.url)

function getPolyfillResolveDir(): string {
  // both `core-js` and `systemjs` are direct dependencies of this package.
  return path.dirname(path.dirname(require.resolve('core-js/package.json')))
}

function getHelpersDir(): string {
  return path.dirname(require.resolve('@swc/helpers/package.json'))
}

function helperName(specifier: string): string | undefined {
  if (!specifier.startsWith('@swc/helpers/_/')) return undefined
  const name = specifier.slice('@swc/helpers/_/'.length)
  return /^[_a-zA-Z0-9]+$/.test(name) ? name : undefined
}

export type HelperMode = 'systemjs' | 'global'

export interface BuildPolyfillChunkOptions {
  imports: Set<string>
  /** `@swc/helpers/_/*` specifiers emitted by swc-next to register as helpers. */
  helpers?: Set<string>
  /**
   * How helpers are exposed: only `global` bundles a `window.__unpluginLegacyHelpers`
   * map here (Farm script chunks). `systemjs` inlines helpers into chunks instead.
   */
  helperMode?: HelperMode
  format: 'iife' | 'esm'
  excludeSystemJS?: boolean
  minify?: boolean
  sourceMaps?: boolean
  /** Given an 8-char content hash, return the output filename. */
  fileName: (hash: string) => string
}

export interface PolyfillChunkResult {
  fileName: string
  code: string
  map?: string
}

/**
 * Bundle helpers into a global registry for script-format legacy chunks
 * (Farm's runtime is not SystemJS). The result is an ES5-safe IIFE.
 */
async function buildGlobalHelperRegistry(helpers: Set<string>, minify: boolean): Promise<string> {
  if (!helpers.size) return ''
  const entries: Array<{ specifier: string; name: string; id: string; index: number }> = []
  let index = 0
  for (const specifier of helpers) {
    const name = helperName(specifier)
    if (!name) continue
    entries.push({ specifier, name, id: `__helper${index}`, index })
    index++
  }
  if (!entries.length) return ''

  const esbuild = await import('esbuild')
  const contents = [
    ...entries.map(
      (entry) => `import { _ as ${entry.id} } from "@swc/helpers/esm/${entry.name}.js";`
    ),
    `window[${JSON.stringify(legacyHelpersGlobal)}] = {`,
    ...entries.map((entry) => `  ${JSON.stringify(entry.specifier)}: ${entry.id},`),
    `};`
  ].join('\n')

  const result = await esbuild.build({
    stdin: {
      contents,
      resolveDir: getHelpersDir(),
      sourcefile: 'helpers-global.js',
      loader: 'js'
    },
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es5',
    platform: 'browser',
    minify,
    legalComments: 'none',
    logLevel: 'silent'
  })
  const code = result.outputFiles.find((f) => !f.path.endsWith('.map'))?.text
  if (!code) return ''
  return code.replace(/^\s*\(\(\)\s*=>\s*\{/, '(function(){').replace(/\}\)\(\);\s*$/, '})();')
}

/** Bundle core-js / custom polyfills and (optionally) SystemJS runtime into one chunk. */
export async function buildPolyfillChunk({
  imports,
  helpers,
  helperMode = 'systemjs',
  format,
  excludeSystemJS = false,
  minify = false,
  sourceMaps = false,
  fileName
}: BuildPolyfillChunkOptions): Promise<PolyfillChunkResult | undefined> {
  const specifiers = [...imports]
  if (!excludeSystemJS) {
    specifiers.push('systemjs/dist/s.min.js')
  }
  const helperCode =
    format === 'iife' && helperMode === 'global' && helpers?.size
      ? await buildGlobalHelperRegistry(helpers, minify)
      : ''
  if (!specifiers.length) {
    if (!helperCode) return undefined
    const hash = crypto.createHash('sha256').update(helperCode).digest('hex').slice(0, 8)
    return { fileName: fileName(hash), code: helperCode }
  }

  const esbuild = await import('esbuild')
  const contents = specifiers.map((i) => `import ${JSON.stringify(i)};`).join('\n')
  const result = await esbuild.build({
    stdin: {
      contents,
      resolveDir: getPolyfillResolveDir(),
      sourcefile: 'unplugin-legacy-polyfills.js',
      loader: 'js'
    },
    bundle: true,
    write: false,
    format,
    // Legacy polyfills must stay ES5-safe; SystemJS v6 itself targets ES5.
    target: format === 'iife' ? 'es5' : 'es2020',
    platform: 'browser',
    minify,
    sourcemap: sourceMaps,
    legalComments: 'none',
    logLevel: 'silent'
  })

  const outputFiles = result.outputFiles ?? []
  const map = outputFiles.find((f) => f.path.endsWith('.map'))?.text
  const output = outputFiles.find((f) => !f.path.endsWith('.map'))
  if (!output) return undefined

  const code = helperCode ? `${helperCode}\n${output.text}` : output.text
  const hash = crypto.createHash('sha256').update(code).digest('hex').slice(0, 8)

  return {
    fileName: fileName(hash),
    code,
    map
  }
}
