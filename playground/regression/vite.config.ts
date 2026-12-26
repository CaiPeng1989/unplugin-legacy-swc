import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import legacy from '../../dist/vite.js'

const root = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  root,
  plugins: [legacy({ targets: ['ie >= 11'], modernPolyfills: true })],
  build: {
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
