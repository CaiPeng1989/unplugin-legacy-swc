import type { UnpluginFactory, UnpluginOptions } from 'unplugin'
import { createUnplugin } from 'unplugin'
import { attachCompilerPlugin } from './adapters/compiler'
import { createEsbuildSetup } from './adapters/esbuild'
import { createFarmPlugin } from './adapters/farm'
import { createRolldownPlugin } from './adapters/rolldown'
import { createRollupPlugin } from './adapters/rollup'
import { createVitePlugins } from './adapters/vite'
import { PLUGIN_NAME } from './constants'
import { resolveOptions } from './options'
import { cspHashes } from './snippets'
import type { Options } from './types'

export const unpluginFactory: UnpluginFactory<Options | undefined, true> = (options, meta) => {
  // Validate options early so invalid combinations fail fast.
  resolveOptions(options)

  if (meta.framework === 'vite') {
    return createVitePlugins(options).map(
      (plugin) =>
        ({
          name: plugin.name ?? PLUGIN_NAME,
          vite: plugin
        }) as UnpluginOptions
    )
  }

  if (meta.framework === 'rolldown') {
    return [{ name: PLUGIN_NAME, rolldown: createRolldownPlugin(options) } as UnpluginOptions]
  }

  if (meta.framework === 'rollup') {
    return [{ name: PLUGIN_NAME, rollup: createRollupPlugin(options) } as UnpluginOptions]
  }

  if (meta.framework === 'esbuild') {
    return [
      {
        name: PLUGIN_NAME,
        esbuild: { setup: createEsbuildSetup(options) }
      } as UnpluginOptions
    ]
  }

  if (meta.framework === 'farm') {
    return [{ name: PLUGIN_NAME, farm: createFarmPlugin(options) } as UnpluginOptions]
  }

  return [
    {
      name: PLUGIN_NAME,
      rspack(compiler) {
        attachCompilerPlugin(compiler as any, options)
      },
      webpack(compiler) {
        attachCompilerPlugin(compiler as any, options)
      }
    } as UnpluginOptions
  ]
}

export const unplugin = /* #__PURE__ */ createUnplugin(unpluginFactory)

export default unplugin
export { cspHashes }
export type { Options, ResolvedOptions } from './types'
