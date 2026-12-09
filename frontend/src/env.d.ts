/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE?: string
  readonly VITE_APP_NAME?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

import type { PerfDeskFacade } from '@/api/scenario-service'

declare global {
  interface Window {
    __PERF_DESK__?: PerfDeskFacade
  }
}

export {}
