import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/*.ts'],
  dts: true,
  clean: true,
  fixedExtension: false,
  deps: {
    neverBundle: [
      'vite',
      'rollup',
      'rolldown',
      'webpack',
      '@rspack/core',
      '@rsbuild/core',
      '@swc-next/core',
      '@swc/core',
      '@farmfe/core',
      'esbuild',
      'unplugin'
    ]
  }
})
