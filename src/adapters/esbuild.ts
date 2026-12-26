import fs from 'node:fs'
import path from 'node:path'
import type { OutputFile, PluginBuild } from 'esbuild'
import { legacyEnvVarMarker, PLUGIN_NAME } from '../constants'
import { deriveLegacyAssets, injectLegacyHtmlTags } from './shared'
import { resolveLegacyTargets, resolveOptions } from '../options'
import type { Options } from '../types'

function normalizePath(p: string): string {
  return p.replaceAll('\\', '/')
}

function isJsFile(rel: string): boolean {
  return /\.(?:m?js)$/i.test(rel)
}

function isHtmlFile(rel: string): boolean {
  return /\.html$/i.test(rel)
}

function decode(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes)
}

function encode(code: string): Uint8Array {
  return new TextEncoder().encode(code)
}

function createOutputFile(absPath: string, contents: Uint8Array, hash = ''): OutputFile {
  return {
    path: absPath,
    contents,
    hash,
    get text() {
      return new TextDecoder().decode(contents)
    }
  }
}

/**
 * esbuild adapter factory. Returns an esbuild `setup` callback suitable for
 * unplugin's `esbuild.setup` hook. esbuild has no HTML pipeline and no
 * post-bundle asset graph, so the plugin forces in-memory output, derives the
 * legacy graph in `onEnd`, and writes the final files itself when needed.
 */
export function createEsbuildSetup(options: Options = {}) {
  const resolved = resolveOptions(options)
  const log = (...args: unknown[]) => {
    if (resolved.debug) console.log(`[${PLUGIN_NAME}:esbuild]`, ...args)
  }

  return (build: PluginBuild): void => {
    const initial = build.initialOptions
    if (initial.format !== 'esm') {
      // Legacy SystemJS chunks can only be derived from ESM output.
      build.onEnd((result) => {
        result.warnings.push({
          id: '',
          pluginName: PLUGIN_NAME,
          text: `${PLUGIN_NAME} requires format: 'esm' (got '${initial.format ?? 'iife (default)'}'). Legacy SystemJS chunks cannot be derived from non-ESM output.`,
          location: null,
          notes: [],
          detail: undefined
        })
      })
      return
    }

    const workingDir = path.resolve(initial.absWorkingDir ?? process.cwd())
    const outdir = initial.outdir ? path.resolve(workingDir, initial.outdir) : undefined
    const outfile = initial.outfile ? path.resolve(workingDir, initial.outfile) : undefined
    const baseDir = outdir ?? (outfile ? path.dirname(outfile) : workingDir)
    const targets = resolveLegacyTargets(workingDir, options.targets)
    const writeOriginal = initial.write !== false

    // Capture all outputs in `onEnd`; original disk writing is reproduced below.
    initial.write = false
    initial.metafile = true
    initial.define = {
      ...initial.define,
      'import.meta.env.LEGACY': legacyEnvVarMarker
    }

    build.onEnd(async (result) => {
      if (result.errors.length || !result.outputFiles?.length) return

      interface FileEntry {
        rel: string
        absPath: string
        contents: Uint8Array
        original?: OutputFile
      }

      const entries = new Set<string>()
      if (result.metafile?.outputs) {
        for (const [key, output] of Object.entries(result.metafile.outputs)) {
          if (output.entryPoint) {
            entries.add(normalizePath(path.resolve(workingDir, key)))
          }
        }
      }

      const outMap = new Map<string, FileEntry>()
      for (const file of result.outputFiles) {
        const absPath = path.resolve(file.path)
        const rel = normalizePath(path.relative(baseDir, absPath))
        outMap.set(rel, {
          rel,
          absPath,
          contents: file.contents,
          original: file
        })
      }

      const modernJses = [...outMap.values()].filter((entry) => isJsFile(entry.rel))
      if (!modernJses.length) return

      const assetsDir = path.posix.dirname(modernJses[0]!.rel)
      const modernChunks = modernJses.map((entry) => ({
        fileName: entry.rel,
        code: decode(entry.contents),
        isEntry: entries.has(normalizePath(entry.absPath))
      }))

      const derived = await deriveLegacyAssets(modernChunks, {
        resolved,
        targets,
        assetsDir,
        log
      })

      const setFile = (rel: string, contents: Uint8Array) => {
        const existing = outMap.get(rel)
        outMap.set(rel, {
          rel,
          absPath: existing?.absPath ?? path.resolve(baseDir, rel),
          contents
        })
      }

      for (const chunk of modernChunks) {
        const modernCode = derived.modernCode.get(chunk.fileName)
        if (modernCode !== undefined && modernCode !== chunk.code) {
          setFile(chunk.fileName, encode(modernCode))
        }
      }

      if (derived.legacyPolyfill) {
        setFile(derived.legacyPolyfill.fileName, encode(derived.legacyPolyfill.code))
      }
      for (const [fileName, code] of derived.legacyCode) {
        setFile(fileName, encode(code))
      }
      if (derived.modernPolyfill) {
        setFile(derived.modernPolyfill.fileName, encode(derived.modernPolyfill.code))
      }

      if (!resolved.genModern) {
        for (const entry of modernJses) outMap.delete(entry.rel)
        if (derived.modernPolyfill) outMap.delete(derived.modernPolyfill.fileName)
      }

      for (const entry of outMap.values()) {
        if (!isHtmlFile(entry.rel)) continue
        const raw = decode(entry.contents)
        const html = injectLegacyHtmlTags(raw, entry.rel, {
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
        if (html !== raw) {
          entry.contents = encode(html)
          entry.original = undefined
        }
      }

      const finalFiles: OutputFile[] = []
      for (const entry of outMap.values()) {
        if (entry.original && entry.original.contents === entry.contents) {
          finalFiles.push(entry.original)
        } else {
          finalFiles.push(createOutputFile(entry.absPath, entry.contents))
        }
      }

      result.outputFiles.splice(0, result.outputFiles.length, ...finalFiles)

      if (writeOriginal) {
        for (const file of finalFiles) {
          await fs.promises.mkdir(path.dirname(file.path), { recursive: true })
          await fs.promises.writeFile(file.path, file.contents)
        }
      }
    })
  }
}
