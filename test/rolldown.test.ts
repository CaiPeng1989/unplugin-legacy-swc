import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { rolldown } from 'rolldown'
import { describe, expect, it } from 'vitest'
import { legacyEnvVarMarker } from '../src/constants'
import legacy from '../src/rolldown'

const dir = path.dirname(fileURLToPath(import.meta.url))
const outDir = path.resolve(dir, '../playground/rolldown/dist-test')

const VIRTUAL_PREFIX = '\0virtual:'

function fixturePlugin(): any {
  const modules: Record<string, string> = {
    shared: `export const greeting = (user) => user?.name ?? 'world';
export class Box { #n = 1; inc() { return ++this.#n; } }
export const entries = Object.fromEntries([['a', 1]]);`,
    async: `export const lazy = () => 42;`,
    main: `import { greeting, Box, entries } from 'virtual:shared';
import('virtual:async').then(m => { document.body.dataset.async = String(m.lazy()); });
document.body.dataset.main = greeting({ name: 'main' }) + ':' + new Box().inc() + ':' + Object.keys(entries).length;
window.__LEGACY__ = ${legacyEnvVarMarker};`,
    about: `import { greeting } from 'virtual:shared';
document.body.dataset.about = greeting({});
window.__LEGACY__ = ${legacyEnvVarMarker};`
  }
  return {
    name: 'test:virtual-fixture',
    resolveId(id: string) {
      if (id.startsWith('virtual:')) return VIRTUAL_PREFIX + id.slice('virtual:'.length)
    },
    load(id: string) {
      if (id.startsWith(VIRTUAL_PREFIX)) return modules[id.slice(VIRTUAL_PREFIX.length)]
    }
  }
}

function htmlAssetPlugin(): any {
  return {
    name: 'test:html-assets',
    generateBundle(_opts: unknown, bundle: Record<string, any>) {
      for (const [name, html] of [
        ['index.html', '<!doctype html><html><head><title>Main</title></head><body></body></html>'],
        [
          'about/index.html',
          '<!doctype html><html><head><title>About</title></head><body></body></html>'
        ]
      ] as const) {
        const entry = Object.values(bundle).find(
          (item) =>
            item.type === 'chunk' &&
            item.isEntry &&
            item.name === (name.startsWith('about') ? 'about' : 'main')
        )
        if (!entry) throw new Error(`Missing entry for ${name}`)
        const prefix = name.startsWith('about') ? '../' : './'
        const source = html.replace(
          '</body>',
          `<script type="module" src="${prefix}${entry.fileName}"></script></body>`
        )
        this.emitFile({ type: 'asset', fileName: name, source })
      }
    }
  }
}

describe('Rolldown adapter', () => {
  it('derives SystemJS legacy chunks, polyfills, and per-HTML tags', async () => {
    fs.rmSync(outDir, { recursive: true, force: true })
    const build = await rolldown({
      input: { main: 'virtual:main', about: 'virtual:about' },
      plugins: [
        fixturePlugin(),
        htmlAssetPlugin(),
        legacy({
          targets: ['ie >= 11'],
          modernTargets: ['chrome >= 64'],
          modernPolyfills: true,
          polyfills: true
        }) as any
      ],
      onwarn() {}
    })
    await build.write({
      dir: outDir,
      format: 'esm',
      entryFileNames: 'assets/[name]-[hash].js',
      chunkFileNames: 'assets/[name]-[hash].js'
    })
    await build.close()

    const files = walk(outDir)
    const jsFiles = files.filter((f) => f.endsWith('.js')).map((f) => path.basename(f))
    const legacyChunks = jsFiles.filter(
      (f) => f.includes('-legacy') && !f.startsWith('polyfills-legacy')
    )
    const modernChunks = jsFiles.filter(
      (f) => !f.includes('-legacy') && !f.startsWith('polyfills-')
    )
    const legacyPolyfill = jsFiles.find((f) => /^polyfills-legacy-.*\.js$/.test(f))
    const modernPolyfill = jsFiles.find(
      (f) => /^polyfills-.*\.js$/.test(f) && !f.includes('-legacy')
    )

    expect(legacyChunks.length).toBeGreaterThanOrEqual(4)
    expect(modernChunks.length).toBeGreaterThanOrEqual(4)
    expect(legacyPolyfill).toBeDefined()
    expect(modernPolyfill).toBeDefined()

    const indexHtml = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8')
    const aboutHtml = fs.readFileSync(path.join(outDir, 'about/index.html'), 'utf8')
    const mainLegacy = legacyChunks.find((f) => f.startsWith('main-'))!
    const aboutLegacy = legacyChunks.find((f) => f.startsWith('about-'))!

    expect(indexHtml).toContain(`data-src="./assets/${mainLegacy}"`)
    expect(aboutHtml).toContain(`data-src="../assets/${aboutLegacy}"`)
    expect(indexHtml).toContain('id="vite-legacy-polyfill"')
    expect(indexHtml).toContain('id="vite-legacy-entry"')
    expect(indexHtml).toContain(`/assets/${modernPolyfill}`)

    const mainLegacyCode = fs.readFileSync(path.join(outDir, 'assets', mainLegacy), 'utf8')
    expect(mainLegacyCode).toContain('System.register(')
    expect(mainLegacyCode).not.toContain(legacyEnvVarMarker)
    expect(mainLegacyCode).toMatch(/__LEGACY__\s*=\s*true/)
    expect(mainLegacyCode).toMatch(/shared-[A-Za-z0-9_-]+-legacy\.js/)
    expect(mainLegacyCode).toMatch(/async-[A-Za-z0-9_-]+-legacy\.js/)

    const mainModernCode = fs.readFileSync(
      path.join(
        outDir,
        'assets',
        modernChunks.find((f) => f.startsWith('main-'))!
      ),
      'utf8'
    )
    expect(mainModernCode).toMatch(/__LEGACY__\s*=\s*false/)
    expect(mainModernCode).not.toContain(legacyEnvVarMarker)
    expect(mainModernCode).toContain('__vite_legacy_guard')
  })

  it('supports the public unplugin rolldown entry', async () => {
    expect(typeof legacy).toBe('function')
    const plugin = legacy({ targets: ['ie >= 11'] }) as any
    expect(plugin.name).toBe('unplugin-legacy-swc')
    expect(typeof plugin.generateBundle).toBe('function')
  })
})

function walk(root: string): string[] {
  return fs.readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(root, entry.name)
    return entry.isDirectory() ? walk(full) : [full]
  })
}
