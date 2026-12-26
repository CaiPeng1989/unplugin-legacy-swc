import { defineConfig } from 'oxlint'

export default defineConfig({
  plugins: ['typescript', 'unicorn', 'oxc', 'vitest'],
  options: {
    typeAware: true,
    typeCheck: true
  },
  jsPlugins: []
})
