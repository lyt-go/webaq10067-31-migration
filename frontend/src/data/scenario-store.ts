import { cloneSeedScenario } from './scenario-seed'
import type { AtlasCaptureRecord, ScenarioState } from './scenario-types'

// 迁移/复核场景的持久化键。与业务记录键 perf-profile-desk:entries 分开，
// 但同源于 localStorage，因此 desk.html 图册页与工作台可以跨页面共享凭证。
export const SCENARIO_KEY = 'perf-profile-desk:migration-v1'
export const ATLAS_CAPTURES_KEY = 'perf-profile-desk:atlas-captures'

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function readJSON<T>(key: string): T | null {
  if (typeof window === 'undefined' || !window.localStorage) return null
  const raw = window.localStorage.getItem(key)
  if (!raw) return null
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

function writeJSON(key: string, value: unknown): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  window.localStorage.setItem(key, JSON.stringify(value))
}

/** 把图册页写入的捕获队列并入场景凭证（按 id 去重）。 */
export function ingestAtlasCaptures(state: ScenarioState): ScenarioState {
  const captures = readJSON<AtlasCaptureRecord[]>(ATLAS_CAPTURES_KEY) ?? []
  if (!captures.length) return state
  let changed = false
  for (const capture of captures) {
    if (!capture?.id) continue
    if (state.credentials.some((item) => item.id === capture.id)) continue
    state.credentials.push({
      id: capture.id,
      resourceName: capture.resourceName || 'profile.js',
      resourcePath: capture.resourcePath || '/profile.js',
      bytes: Number(capture.bytes) || 0,
      provenance: capture.kind === 'new-measurement' ? 'new-measurement' : 'measured',
      sourcePage: capture.sourcePage || '/desk.html',
      capturedAt: capture.measuredAt || '',
      capturedBy: capture.capturedBy || '新浏览器·生产图册',
      measurement: capture.measurement || 'fetch-arrayBuffer',
      sha256: capture.sha256,
      verified: Boolean(capture.verified),
      role: capture.captureRole === 'new-same-name' ? 'new-same-name' : 'primary-evidence',
      // 关键规则：新浏览器同名实测默认独立，绝不按资源名挂到旧手录档或原复查
      linkState: capture.captureRole === 'new-same-name' ? 'unlinked-new' : 'seeded-primary',
      note:
        capture.captureRole === 'new-same-name'
          ? '新浏览器对同名资源的再次实测；与旧手录档仅同名，来源独立。'
          : '生产图册点击剖面后捕获的真实传输凭证。',
    })
    changed = true
  }
  if (changed) state.updatedAt = new Date().toISOString()
  return state
}

let cache: ScenarioState | null = null

export function loadScenario(): ScenarioState {
  if (cache !== null) return cache
  const persisted = readJSON<ScenarioState>(SCENARIO_KEY)
  if (persisted && Array.isArray(persisted.reviews) && Array.isArray(persisted.archives)) {
    cache = ingestAtlasCaptures(persisted)
  } else {
    cache = ingestAtlasCaptures(cloneSeedScenario())
    writeJSON(SCENARIO_KEY, cache)
  }
  return cache
}

export function saveScenario(state: ScenarioState): ScenarioState {
  state.updatedAt = new Date().toISOString()
  cache = state
  writeJSON(SCENARIO_KEY, state)
  return state
}

export function resetScenario(): ScenarioState {
  const fresh = cloneSeedScenario()
  const withCaptures = ingestAtlasCaptures(fresh)
  cache = withCaptures
  writeJSON(SCENARIO_KEY, withCaptures)
  return deepClone(withCaptures)
}

/** 跨窗口（另一个浏览器窗口）写入时刷新内存缓存。 */
export function reloadScenarioFromStorage(): ScenarioState {
  cache = null
  return loadScenario()
}

export function subscribeScenarioChanges(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const handler = (event: StorageEvent) => {
    if (event.key === SCENARIO_KEY || event.key === ATLAS_CAPTURES_KEY || event.key === null) {
      cache = null
      listener()
    }
  }
  window.addEventListener('storage', handler)
  return () => window.removeEventListener('storage', handler)
}

export function scenarioStorageKey(): string {
  return SCENARIO_KEY
}
