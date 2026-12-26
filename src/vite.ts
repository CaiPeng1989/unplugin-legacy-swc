import { createVitePlugin } from 'unplugin'
import { unpluginFactory } from '.'

export default createVitePlugin(unpluginFactory)
export { cspHashes } from './snippets'
export type { Options } from './types'
