import { defineConfig } from 'vite'
import legacy from '../../dist/vite.js'

export default defineConfig({
  plugins: [
    legacy({
      targets: ['ie >= 11'],
      modernPolyfills: true,
      polyfills: true
    })
  ],
  build: {
    minify: false
  }
})
