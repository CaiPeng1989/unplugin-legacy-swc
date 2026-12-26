import type { ChildProcess } from 'node:child_process'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { rspack } from '@rspack/core'
import { build as esbuildBuild } from 'esbuild'
import { rolldown } from 'rolldown'
import { rollup } from 'rollup'
import { build } from 'vite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import legacyEsbuild from '../src/esbuild'
import legacyRolldown from '../src/rolldown'
import legacyRollup from '../src/rollup'
import legacyRspack from '../src/rspack'
import legacy from '../src/vite'

const dir = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(dir, '../playground/regression')
const outDir = path.join(root, 'dist-browser-test')
const ssrOutDir = path.join(root, 'dist-ssr-test')
const nextRoot = path.resolve(dir, '../playground/regression-next')

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json; charset=utf-8'
}

/** Simulate IE11's script execution rules in a modern browser via CDP response rewriting. */
export function simulateLegacyHtml(html: string): string {
  return html
    .replace(/<script\b[^>]*\btype=(["'])module\1[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/\s+nomodule(?:="")?/g, '')
    .replace(/<link\b[^>]*\brel=(["'])modulepreload\1[^>]*>/gi, '')
}

class CdpClient {
  private seq = 0
  private pending = new Map<
    number,
    { resolve: (value: any) => void; reject: (error: Error) => void }
  >()
  private handlers = new Map<string, Array<(params: any) => void>>()

  private constructor(private ws: WebSocket) {}

  static async connect(url: string): Promise<CdpClient> {
    const ws = new WebSocket(url)
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true })
      ws.addEventListener('error', () => reject(new Error('CDP websocket connection failed')), {
        once: true
      })
    })
    const client = new CdpClient(ws)
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data))
      if (msg.id && client.pending.has(msg.id)) {
        const entry = client.pending.get(msg.id)!
        client.pending.delete(msg.id)
        if (msg.error) {
          entry.reject(new Error(msg.error.message))
        } else {
          entry.resolve(msg.result)
        }
      } else if (msg.method) {
        for (const fn of client.handlers.get(msg.method) ?? []) fn(msg.params)
      }
    })
    return client
  }

  call<T = any>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = ++this.seq
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  on(method: string, fn: (params: any) => void): void {
    const list = this.handlers.get(method) ?? []
    list.push(fn)
    this.handlers.set(method, list)
  }

  close(): void {
    this.ws.close()
  }
}

/** Resolve Chrome/Chromium/Edge from env, system program dirs, and per-user installs. */
function findChrome(): string | undefined {
  const env = process.env
  const exists = (candidate?: string): candidate is string =>
    Boolean(candidate) && fs.existsSync(candidate!)

  const override = env.CHROME_PATH || env.CHROME_BIN
  if (exists(override)) return override

  // Never hardcode C: — derive system directories from the environment.
  const systemDrive = env.SystemDrive || env.HOMEDRIVE || ''
  const localAppData =
    env.LOCALAPPDATA ||
    (env.USERPROFILE ? path.join(env.USERPROFILE, 'AppData', 'Local') : undefined)

  const searchRoots = [
    env.PROGRAMFILES,
    env['PROGRAMFILES(X86)'],
    systemDrive && `${systemDrive}\\Program Files`,
    systemDrive && `${systemDrive}\\Program Files (x86)`,
    localAppData
  ].filter(Boolean) as string[]

  const windowsRelPaths = [
    ['Google', 'Chrome', 'Application', 'chrome.exe'],
    ['Google', 'Chrome SxS', 'Application', 'chrome.exe'],
    ['Chromium', 'Application', 'chrome.exe'],
    ['Microsoft', 'Edge', 'Application', 'msedge.exe']
  ]

  const windowsCandidates = [...new Set(searchRoots)].flatMap((root) =>
    windowsRelPaths.map((rel) => path.join(root, ...rel))
  )

  const unixCandidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge'
  ]

  return [...windowsCandidates, ...unixCandidates].find(exists)
}

const chromePath = findChrome()
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Windows may keep Chrome profile files locked briefly after exit. */
async function removeDirWithRetry(dir: string, attempts = 10): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
      return
    } catch (error) {
      if (i === attempts - 1) {
        console.warn(`[browser.test] failed to remove temp profile ${dir}:`, error)
        return
      }
      await delay(200)
    }
  }
}

describe.skipIf(!chromePath)('Real browser regression (CSR / multi-HTML / SSR)', () => {
  let server: http.Server
  let chrome: ChildProcess
  let cdp: CdpClient
  let userDataDir: string
  let baseUrl: string
  let ssrTemplate: string
  let render: () => string

  beforeAll(async () => {
    // 1. Multi-HTML CSR build with modern + SystemJS legacy outputs.
    await build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [legacy({ targets: ['ie >= 11'], modernPolyfills: true })],
      build: {
        outDir,
        emptyOutDir: true,
        minify: false,
        rollupOptions: {
          input: {
            index: path.join(root, 'index.html'),
            about: path.join(root, 'about.html'),
            ssr: path.join(root, 'ssr.html')
          }
        }
      }
    })

    // 3. Non-ES5 targets (iOS >= 10 / Android >= 5) built into a /next/ subfolder of outDir.
    await build({
      root: nextRoot,
      configFile: false,
      logLevel: 'silent',
      base: '/next/',
      plugins: [legacy({ targets: ['iOS >= 10', 'Android >= 5'], modernPolyfills: true })],
      build: {
        outDir: path.join(outDir, 'next'),
        emptyOutDir: true,
        minify: false
      }
    })

    // 4. SSR build (legacy plugin must not interfere with server output).
    await build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [legacy({ targets: ['ie >= 11'] })],
      build: {
        ssr: path.join(root, 'src/entry-server.ts'),
        outDir: ssrOutDir,
        emptyOutDir: true,
        rollupOptions: { output: { entryFileNames: 'entry-server.mjs', format: 'es' } }
      }
    })
    const ssrModule = await import(
      `${pathToFileURL(path.join(ssrOutDir, 'entry-server.mjs')).href}?t=${Date.now()}`
    )
    render = ssrModule.render
    ssrTemplate = fs.readFileSync(path.join(outDir, 'ssr.html'), 'utf8')

    // 4b. Same fixture built through Rollup, Rolldown, esbuild and Rspack.
    await buildAdapterFixtures()

    // 5. Static + SSR HTTP server.
    server = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      if (url.pathname === '/ssr') {
        res.writeHead(200, { 'Content-Type': mime['.html'] })
        res.end(ssrTemplate.replace('<div id="app"></div>', render()))
        return
      }
      const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '')
      const file = path.resolve(outDir, rel)
      if (!file.startsWith(outDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404)
        res.end('Not Found')
        return
      }
      res.writeHead(200, { 'Content-Type': mime[path.extname(file)] ?? 'application/octet-stream' })
      res.end(fs.readFileSync(file))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address() as { port: number }
    baseUrl = `http://127.0.0.1:${address.port}`

    // 6. Launch headless Chrome and attach via CDP.
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unplugin-legacy-chrome-'))
    chrome = spawn(
      chromePath!,
      [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--no-first-run',
        '--no-default-browser-check',
        '--remote-debugging-port=0',
        `--user-data-dir=${userDataDir}`,
        'about:blank'
      ],
      { stdio: 'ignore' }
    )

    const portFile = path.join(userDataDir, 'DevToolsActivePort')
    let port: number | undefined
    for (let i = 0; i < 150 && !port; i++) {
      if (fs.existsSync(portFile)) {
        port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0])
      } else {
        await delay(100)
      }
    }
    if (!port) throw new Error('Chrome DevTools port not available')

    const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{
      type: string
      webSocketDebuggerUrl: string
    }>
    const page = targets.find((t) => t.type === 'page')
    if (!page) throw new Error('No Chrome page target found')

    cdp = await CdpClient.connect(page.webSocketDebuggerUrl)
    await cdp.call('Page.enable')
    await cdp.call('Runtime.enable')
    await cdp.call('Log.enable')
    await cdp.call('Network.enable')
    await cdp.call('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Response' }] })

    cdp.on('Fetch.requestPaused', async (params: any) => {
      try {
        if (params.resourceType === 'Document' && params.request.url.includes('legacy=1')) {
          const body = await cdp.call<{ body: string; base64Encoded: boolean }>(
            'Fetch.getResponseBody',
            { requestId: params.requestId }
          )
          const html = body.base64Encoded
            ? Buffer.from(body.body, 'base64').toString('utf8')
            : body.body
          await cdp.call('Fetch.fulfillRequest', {
            requestId: params.requestId,
            responseCode: 200,
            responseHeaders: [{ name: 'Content-Type', value: mime['.html'] }],
            body: Buffer.from(simulateLegacyHtml(html)).toString('base64')
          })
        } else {
          await cdp.call('Fetch.continueRequest', { requestId: params.requestId })
        }
      } catch {
        // Navigation may cancel in-flight requests.
      }
    })
  }, 120_000)

  afterAll(async () => {
    cdp?.close()
    chrome?.kill()
    if (chrome && chrome.exitCode === null) {
      await Promise.race([
        new Promise<void>((resolve) => chrome!.once('exit', () => resolve())),
        delay(3000)
      ])
    }
    await new Promise<void>((resolve) => server?.close(() => resolve()))
    if (userDataDir) await removeDirWithRetry(userDataDir)
  })

  async function visit(
    pagePath: string,
    legacyMode: boolean,
    waitFor?: string
  ): Promise<Record<string, string>> {
    const suffix = legacyMode ? `${pagePath.includes('?') ? '&' : '?'}legacy=1` : ''
    await cdp.call('Page.navigate', { url: `${baseUrl}${pagePath}${suffix}` })
    const deadline = Date.now() + 15_000
    let lastState = ''
    while (Date.now() < deadline) {
      const result = await cdp.call<{ result: { value: string } }>('Runtime.evaluate', {
        expression: `JSON.stringify({ url: location.href, ready: document.readyState, data: Object.assign({}, document.querySelector('#app')?.dataset), app: !!document.querySelector('#app') })`,
        returnByValue: true
      })
      lastState = result.result.value ?? ''
      const state = JSON.parse(lastState)
      if (state.ready === 'complete' && state.app) {
        if (!waitFor || waitFor in state.data) return state.data
      }
      await delay(100)
    }
    throw new Error(
      `Timed out waiting for ${pagePath} (legacy=${legacyMode}, waitFor=${waitFor}); last=${lastState}`
    )
  }

  async function visitBody(
    pagePath: string,
    legacyMode: boolean,
    waitFor?: string
  ): Promise<Record<string, string>> {
    const suffix = legacyMode ? `${pagePath.includes('?') ? '&' : '?'}legacy=1` : ''
    await cdp.call('Page.navigate', { url: `${baseUrl}${pagePath}${suffix}` })
    const deadline = Date.now() + 15_000
    let lastState = ''
    while (Date.now() < deadline) {
      const result = await cdp.call<{ result: { value: string } }>('Runtime.evaluate', {
        expression: `JSON.stringify({ ready: document.readyState, data: Object.assign({}, document.body.dataset, { __LEGACY__: String(window.__LEGACY__) }) })`,
        returnByValue: true
      })
      lastState = result.result.value ?? ''
      const state = JSON.parse(lastState)
      if (state.ready === 'complete' && (!waitFor || waitFor in state.data)) return state.data
      await delay(100)
    }
    throw new Error(
      `Timed out waiting for ${pagePath} (legacy=${legacyMode}, waitFor=${waitFor}); last=${lastState}`
    )
  }

  it('runs the modern and nomodule legacy paths on two CSR HTML entries', async () => {
    for (const legacyMode of [false, true]) {
      const home = await visit('/index.html', legacyMode, 'lazy')
      expect(home).toMatchObject({
        page: 'home',
        greet: 'hello home',
        features: '2',
        counter: '1',
        lazy: 'lazy-loaded',
        legacy: String(legacyMode)
      })

      const about = await visit('/about.html', legacyMode)
      expect(about).toMatchObject({
        page: 'about',
        greet: 'hello about',
        legacy: String(legacyMode)
      })
    }
  })

  it('renders SSR HTML and hydrates on both modern and legacy paths', async () => {
    for (const legacyMode of [false, true]) {
      const ssr = await visit('/ssr', legacyMode, 'hydrated')
      expect(ssr).toMatchObject({
        ssr: 'true',
        greet: 'hello ssr',
        features: '2',
        hydrated: '1',
        clientGreet: 'hello hydrated',
        legacy: String(legacyMode)
      })
    }
  })

  it('runs iOS 10 / Android 5 targets with inlined swc helpers on modern and legacy paths', async () => {
    const assetsDir = path.join(outDir, 'next', 'assets')
    const legacyFiles = fs
      .readdirSync(assetsDir)
      .filter((f) => f.includes('-legacy') && f.endsWith('.js'))
    expect(legacyFiles.length).toBeGreaterThan(0)
    for (const file of legacyFiles) {
      const code = fs.readFileSync(path.join(assetsDir, file), 'utf8')
      expect(code).not.toContain('@swc/helpers')
      expect(file.includes('polyfills') || code.includes('System.register(')).toBe(true)
    }

    const modern = await visit('/next/index.html', false, 'asyncResult')
    expect(modern).toMatchObject({
      asyncResult: 'async-ok',
      privateCount: '1',
      lazy: 'lazy-ok',
      legacy: 'false'
    })

    const legacyResult = await visit('/next/index.html', true, 'asyncResult')
    expect(legacyResult).toMatchObject({
      asyncResult: 'async-ok',
      privateCount: '1',
      lazy: 'lazy-ok',
      legacy: 'true'
    })
  })

  it('runs modern and nomodule legacy paths on Rollup, Rolldown, esbuild and Rspack outputs', async () => {
    for (const adapter of ['rollup', 'rolldown', 'esbuild', 'rspack']) {
      for (const legacyMode of [false, true]) {
        const data = await visitBody(`/adapters/${adapter}/index.html`, legacyMode, 'async')
        expect(data, `${adapter} (legacy=${legacyMode})`).toMatchObject({
          main: 'main:2:1',
          async: '42',
          __LEGACY__: String(legacyMode)
        })
      }
    }
  })
})

const fixtureDir = path.join(outDir, 'fixture')
const adapterOutDir = path.join(outDir, 'adapters')

function createBrowserFixture(): void {
  fs.mkdirSync(fixtureDir, { recursive: true })
  fs.writeFileSync(
    path.join(fixtureDir, 'shared.js'),
    `export const greeting = (user) => user?.name ?? 'world';
export class Box { #n = 1; inc() { return ++this.#n; } }
export const entries = Object.fromEntries([['a', 1]]);\n`
  )
  fs.writeFileSync(path.join(fixtureDir, 'async.js'), `export const lazy = () => 42;\n`)
  fs.writeFileSync(
    path.join(fixtureDir, 'main.js'),
    `import { greeting, Box, entries } from './shared.js';
void import('./async.js').then((m) => { document.body.dataset.async = String(m.lazy()); });
document.body.dataset.main = greeting({ name: 'main' }) + ':' + new Box().inc() + ':' + Object.keys(entries).length;
window.__LEGACY__ = import.meta.env.LEGACY;\n`
  )
  fs.writeFileSync(
    path.join(fixtureDir, 'index.html'),
    `<!doctype html><html><head><meta charset="UTF-8"></head><body><div id="app"></div><script type="module" src="./main.js"></script></body></html>\n`
  )
}

function htmlAssetPlugin(): any {
  return {
    name: 'browser-test:html-asset',
    generateBundle(_opts: unknown, bundle: Record<string, any>) {
      const entry = Object.values(bundle).find((item: any) => item.type === 'chunk' && item.isEntry)
      if (!entry) return
      const html = fs
        .readFileSync(path.join(fixtureDir, 'index.html'), 'utf8')
        .replace('./main.js', `./${entry.fileName}`)
      this.emitFile({ type: 'asset', fileName: 'index.html', source: html })
    }
  }
}

function compilerHtmlAssetPlugin(): any {
  return {
    apply(compiler: any) {
      compiler.hooks.thisCompilation.tap('browser-test:html-asset', (compilation: any) => {
        compilation.hooks.processAssets.tap({ name: 'browser-test:html-asset', stage: 100 }, () => {
          const html = fs
            .readFileSync(path.join(fixtureDir, 'index.html'), 'utf8')
            .replace('./main.js', './index.js')
          compilation.emitAsset('index.html', new compiler.webpack.sources.RawSource(html))
        })
      })
    }
  }
}

async function buildAdapterFixtures(): Promise<void> {
  createBrowserFixture()
  const legacyOptions = {
    targets: ['ie >= 11'],
    modernPolyfills: true,
    polyfills: true
  }

  const rollupBuild = await rollup({
    input: path.join(fixtureDir, 'main.js'),
    plugins: [htmlAssetPlugin(), legacyRollup(legacyOptions)],
    onwarn() {}
  })
  await rollupBuild.write({
    dir: path.join(adapterOutDir, 'rollup'),
    format: 'es',
    entryFileNames: 'assets/[name]-[hash].js',
    chunkFileNames: 'assets/[name]-[hash].js'
  })
  await rollupBuild.close()

  const rolldownBuild = await rolldown({
    input: { main: path.join(fixtureDir, 'main.js') },
    plugins: [htmlAssetPlugin(), legacyRolldown(legacyOptions) as any],
    onwarn() {}
  })
  await rolldownBuild.write({
    dir: path.join(adapterOutDir, 'rolldown'),
    format: 'esm',
    entryFileNames: 'assets/[name]-[hash].js',
    chunkFileNames: 'assets/[name]-[hash].js'
  })
  await rolldownBuild.close()

  await esbuildBuild({
    absWorkingDir: fixtureDir,
    entryPoints: ['main.js', 'index.html'],
    outdir: path.join(adapterOutDir, 'esbuild'),
    outbase: fixtureDir,
    bundle: true,
    format: 'esm',
    splitting: true,
    entryNames: '[name]',
    chunkNames: 'assets/[name]-[hash]',
    loader: { '.html': 'copy' },
    minify: false,
    plugins: [legacyEsbuild(legacyOptions)]
  })

  await new Promise<void>((resolve, reject) => {
    rspack(
      {
        mode: 'production',
        context: fixtureDir,
        entry: { index: './main.js' },
        output: {
          path: path.join(adapterOutDir, 'rspack'),
          filename: '[name].js',
          chunkFilename: 'assets/[name].js',
          publicPath: '/adapters/rspack/',
          module: true
        },
        optimization: { minimize: false },
        plugins: [compilerHtmlAssetPlugin(), legacyRspack(legacyOptions)]
      },
      (error, stats) => {
        if (error) reject(error)
        else if (stats?.hasErrors()) reject(new Error(stats.toString({ all: false, errors: true })))
        else resolve()
      }
    )
  })
}
