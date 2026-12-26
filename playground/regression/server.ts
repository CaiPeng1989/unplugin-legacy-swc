import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** Run after `vite build` and `vite build --ssr src/entry-server.ts`:
 *  node --experimental-strip-types playground/regression/server.ts
 */
const root = path.dirname(fileURLToPath(import.meta.url))
const dist = path.join(root, 'dist')
const { render } = await import(path.join(dist, 'ssr/entry-server.mjs'))

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json; charset=utf-8'
}

http
  .createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (url.pathname === '/ssr') {
      const template = fs.readFileSync(path.join(dist, 'ssr.html'), 'utf8')
      const html = template.replace('<div id="app"></div>', render())
      res.writeHead(200, { 'Content-Type': mime['.html'] })
      res.end(html)
      return
    }
    const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '')
    const file = path.resolve(dist, rel)
    if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404)
      res.end('Not Found')
      return
    }
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] ?? 'application/octet-stream' })
    res.end(fs.readFileSync(file))
  })
  .listen(4173, () => {
    console.log('SSR regression server: http://localhost:4173')
  })
