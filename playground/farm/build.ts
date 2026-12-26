import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from '@farmfe/core'

const root = path.dirname(fileURLToPath(import.meta.url))

await build({
  root,
  configFile: path.join(root, 'farm.config.ts'),
  mode: 'production'
})
