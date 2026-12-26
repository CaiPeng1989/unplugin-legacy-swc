import path from 'node:path'
import { legacySuffix, nonLeadingHashInFileNameRE, prefixedHashInFileNameRE } from '../constants'

export function isLegacyChunk(fileName: string): boolean {
  return fileName.includes(legacySuffix)
}

export function isLegacyBundle(
  bundle: Record<string, { type: string; isEntry?: boolean; fileName: string }>
): boolean {
  const entryChunk = Object.values(bundle).find(
    (output) => output.type === 'chunk' && output.isEntry
  )
  return Boolean(entryChunk?.fileName.includes(legacySuffix))
}

/** Derive the `-legacy` variant of Rollup/Rolldown output file name patterns. */
export function getLegacyOutputFileName(
  fileNames: string | ((chunkInfo: any) => string) | undefined,
  assetsDir = 'assets',
  defaultFileName = '[name]-legacy-[hash].js'
): string | ((chunkInfo: any) => string) {
  if (!fileNames) {
    return path.posix.join(assetsDir, defaultFileName)
  }

  return (chunkInfo: any) => {
    let fileName = typeof fileNames === 'function' ? fileNames(chunkInfo) : fileNames
    if (fileName.includes('[name]')) {
      fileName = fileName.replace('[name]', '[name]-legacy')
    } else if (nonLeadingHashInFileNameRE.test(fileName)) {
      fileName = fileName.replace(prefixedHashInFileNameRE, '-legacy$&')
    } else {
      fileName = fileName.replace(/(.+?)\.(.+)/, '$1-legacy.$2')
    }
    return fileName
  }
}

/** Insert `-legacy` before the extension of an emitted asset filename. */
export function toLegacyAssetName(fileName: string): string {
  return fileName.replace(/(\.[^./]+)$/, `${legacySuffix}$1`)
}
