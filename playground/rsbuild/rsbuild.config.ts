import { defineConfig } from '@rsbuild/core'
import legacy from '../../dist/rspack.js'

export default defineConfig({
  tools: {
    rspack: {
      plugins: [
        legacy({
          targets: ['ie >= 11']
        })
      ]
    }
  },
  html: {
    title: 'unplugin-legacy-swc Rsbuild playground'
  },
  output: {
    minify: false
  }
})
