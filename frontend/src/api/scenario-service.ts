import { ref } from 'vue'

import { listRows, saveRows } from '@/data/local-store'
import {
  loadScenario,
  reloadScenarioFromStorage,
  resetScenario as resetScenarioStore,
  saveScenario,
  subscribeScenarioChanges,
} from '@/data/scenario-store'
import type { ReviewCase, ScenarioState } from '@/data/scenario-types'
import {
  advanceStage as engineAdvanceStage,
  attachNewMeasurementToOriginal as engineAttachNew,
  attemptApplyHandValue as engineTryHand,
  claimReview as engineClaim,
  confirmMigrationStage as engineConfirmStage,
  confirmOriginalReview as engineConfirmReview,
  createReapplication as engineReapply,
  createReviewForCredential as engineCreateForCredential,
  evaluateReview,
  interruptMigration as engineInterrupt,
  readLegacyHandValue,
  reopenReview as engineReopen,
  resumeMigration as engineResume,
  startMigration as engineStart,
  type EngineResult,
  type ReviewVerdict,
} from '@/domain/migration'

export function nowString(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

// 模块级响应式状态：迁移台与基线页内嵌清单共享同一份。
export const scenarioRef = ref<ScenarioState>(loadScenario())

if (typeof window !== 'undefined') {
  subscribeScenarioChanges(() => {
    scenarioRef.value = reloadScenarioFromStorage()
  })
}

function commit<T>(result: EngineResult<T>): EngineResult<T> {
  if (result.ok) {
    saveScenario(result.state)
    scenarioRef.value = result.state
  }
  return result
}

export function refreshScenario(): ScenarioState {
  scenarioRef.value = loadScenario()
  return scenarioRef.value
}

export function resetScenarioState(): ScenarioState {
  scenarioRef.value = resetScenarioStore()
  return scenarioRef.value
}

// ---- 迁移动作 ----
export const startMigration = (archiveId: string) =>
  commit(engineStart(scenarioRef.value, archiveId, nowString()))
export const resumeMigration = (archiveId: string) =>
  commit(engineResume(scenarioRef.value, archiveId, nowString()))
export const interruptMigration = (archiveId: string) =>
  commit(engineInterrupt(scenarioRef.value, archiveId, nowString()))
export const advanceMigrationStage = (archiveId: string) =>
  commit(engineAdvanceStage(scenarioRef.value, archiveId, nowString()))
export const confirmMigrationStage = (archiveId: string) =>
  commit(engineConfirmStage(scenarioRef.value, archiveId, nowString()))

// ---- 复查动作 ----
export function claimReview(reviewId: string, reviewer = '林岚（复查员）'): EngineResult {
  return commit(engineClaim(scenarioRef.value, reviewId, reviewer, nowString()))
}

export function reopenReview(reviewId: string): { result: EngineResult<ReviewVerdict>; verdict: ReviewVerdict | null } {
  const result = engineReopen(scenarioRef.value, reviewId, nowString())
  commit(result)
  const verdict = result.data ?? evaluateReview(scenarioRef.value, reviewId)
  return { result, verdict }
}

/** 完成原确认，并把基线模块中对应的零值草稿同步为实测数值 + 已确认。 */
export function confirmOriginalReview(reviewId: string): EngineResult<{ value: number; credentialId: string }> {
  const result = engineConfirmReview(scenarioRef.value, reviewId, nowString())
  if (!result.ok || !result.data) return result
  commit(result)

  const review = result.state.reviews.find((item) => item.id === reviewId)
  if (review) {
    const baselines = listRows('baseline')
    const index = baselines.findIndex((row) => Number(row.id) === review.baselineRowId)
    if (index >= 0) {
      const current = baselines[index]
      const updated = {
        ...current,
        基线数值: String(result.data.value),
        status: '已确认',
        pending: false,
        abnormal: false,
        附注: `${String(current['附注'] ?? '')}；经复查 ${reviewId} 以实测凭证 ${result.data.credentialId} 确认真实传输 ${result.data.value} B（旧手录值未参与取值）`.trim(),
      }
      const next = [...baselines]
      next[index] = updated
      saveRows('baseline', next)
    }
  }
  return result
}

export function tryApplyHandValue(reviewId: string, archiveId: string): EngineResult {
  // 守卫动作不改状态，仅返回拒绝原因。
  return engineTryHand(scenarioRef.value, reviewId, archiveId)
}

export function rejectNewMeasurementInOriginal(reviewId: string, credentialId: string): EngineResult {
  return engineAttachNew(scenarioRef.value, reviewId, credentialId)
}

export function createReviewForCredential(credentialId: string, reviewer = '林岚（复查员）'): EngineResult<ReviewCase> {
  return commit(engineCreateForCredential(scenarioRef.value, credentialId, reviewer, nowString()))
}

export function reapplyForArchive(archiveId: string): EngineResult<ReviewCase> {
  return commit(engineReapply(scenarioRef.value, archiveId, nowString()))
}

export function readLegacy(archiveId: string) {
  return readLegacyHandValue(scenarioRef.value, archiveId)
}

export function verdictFor(reviewId: string): ReviewVerdict | null {
  return evaluateReview(scenarioRef.value, reviewId)
}

// ---- 浏览器/脚本化验证门面：window.__PERF_DESK__ ----
export interface PerfDeskFacade {
  version: 1
  getState: () => ScenarioState
  refresh: () => ScenarioState
  resetScenario: () => ScenarioState
  verdict: (reviewId: string) => ReviewVerdict | null
  startMigration: (archiveId: string) => EngineResult
  resumeMigration: (archiveId: string) => EngineResult
  interruptMigration: (archiveId: string) => EngineResult
  advanceStage: (archiveId: string) => EngineResult
  confirmStage: (archiveId: string) => EngineResult
  claimReview: (reviewId: string, reviewer?: string) => EngineResult
  reopenReview: (reviewId: string) => EngineResult<ReviewVerdict>
  confirmOriginalReview: (reviewId: string) => EngineResult<{ value: number; credentialId: string }>
  tryApplyHandValue: (reviewId: string, archiveId: string) => EngineResult
  createReviewForCredential: (credentialId: string) => EngineResult<ReviewCase>
  reapplyForArchive: (archiveId: string) => EngineResult<ReviewCase>
  readLegacyHandValue: (archiveId: string) => ReturnType<typeof readLegacyHandValue>
  baselineRows: () => unknown[]
}

export function installFacade(): void {
  if (typeof window === 'undefined') return
  const facade: PerfDeskFacade = {
    version: 1,
    getState: () => JSON.parse(JSON.stringify(scenarioRef.value)) as ScenarioState,
    refresh: () => refreshScenario(),
    resetScenario: () => resetScenarioState(),
    verdict: (reviewId) => verdictFor(reviewId),
    startMigration,
    resumeMigration,
    interruptMigration,
    advanceStage: advanceMigrationStage,
    confirmStage: confirmMigrationStage,
    claimReview,
    reopenReview: (reviewId) => reopenReview(reviewId).result,
    confirmOriginalReview,
    tryApplyHandValue,
    createReviewForCredential,
    reapplyForArchive,
    readLegacyHandValue: (archiveId) => readLegacyHandValue(scenarioRef.value, archiveId),
    baselineRows: () => listRows('baseline'),
  }
  ;(window as unknown as { __PERF_DESK__: PerfDeskFacade }).__PERF_DESK__ = facade
}
