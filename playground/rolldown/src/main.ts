import { Box, entries, greeting } from './shared'

void import('./async').then((m) => {
  document.body.dataset.async = String(m.lazy())
})

document.body.dataset.main =
  greeting({ name: 'main' }) + ':' + new Box().inc() + ':' + Object.keys(entries).length
;(window as unknown as { __LEGACY__?: boolean }).__LEGACY__ = import.meta.env.LEGACY
