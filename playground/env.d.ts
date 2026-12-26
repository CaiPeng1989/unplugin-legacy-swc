/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly LEGACY: boolean
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
