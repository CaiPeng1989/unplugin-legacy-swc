import { defineConfig } from '@farmfe/core'
import legacy from '../../dist/farm.js'

export default defineConfig({
  plugins: [
    legacy({
      targets: ['ie >= 11'],
      modernTargets: ['chrome >= 64'],
      modernPolyfills: true,
      polyfills: true
    })
  ],
  compilation: {
    output: {
      targetEnv: 'browser'
    }
  }
})
