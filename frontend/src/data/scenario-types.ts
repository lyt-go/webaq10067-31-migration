// 档案迁移与基线复核场景的数据类型。
// 核心原则：实测凭证（measured）与浏览器旧手录数值（hand）是两种来源，
// 任何复核都按来源分别留痕，禁止按资源同名合并或互相顶替。

export type Provenance = 'measured' | 'hand' | 'new-measurement'

export type StageId = 'read' | 'transform' | 'understand' | 'stageConfirm' | 'syncReview'

export type StageState = 'pending' | 'done' | 'waiting-confirm' | 'confirmed'

export interface MigrationStage {
  id: StageId
  name: string
  state: StageState
  at?: string
  note?: string
}

export type ArchiveStatus =
  | 'pending'        // 尚未开始迁移
  | 'migrating'      // 迁移进行中
  | 'interrupted'    // 浏览器迁移中途退出，进度已持久化
  | 'waiting-stage-confirm' // 到达迁移阶段确认闸门
  | 'completed'      // 全部阶段完成并已同步待复核清单

export interface LegacyArchive {
  id: string
  /** 手录档案编号，例如 HAND-PROFILE-001 */
  code: string
  /** 资源同名标识，例如 profile.js —— 只用于展示与显式关联，绝不用于自动合并 */
  resourceName: string
  resourcePath: string
  oldBrowser: string
  recordedBy: string
  /** 旧手录的传输字节数（原值永久保留，迁移不覆盖） */
  handValue: number
  handUnit: 'B'
  recordedAt: string
  handNote: string
  /** 旧手录格式版本 */
  rawFormat: string
  /** 原始手录内容快照：旧报告据此仍能读回原来的手录数值 */
  rawSnapshot: Record<string, string | number>
  status: ArchiveStatus
  /** 下一个待处理阶段在 MIGRATION_STAGES 中的下标 */
  stageIndex: number
  stages: MigrationStage[]
  runId: string
  updatedAt: string
  interruptedStage?: StageId
  /** 迁移到“能理解实测凭证的版本”后产出的新版记录；来源仍标记为 hand */
  migratedRecord?: {
    format: 'credential-aware-v2'
    provenance: 'hand'
    resourceName: string
    numericValue: number
    valueLabel: string
    migratedAt: string
    stageConfirmedAt?: string
  }
  /** 同步到待复核清单后生成/关联的复查编号 */
  syncedReviewId?: string
  /** 该档案对应的性能基线行 id（perf-profile-desk:entries 中 baseline 的 id） */
  targetBaselineRowId: number
}

export type CredentialLinkState =
  | 'seeded-primary'      // 场景中已捕获、已作为原确认主证据的实测凭证
  | 'linked-explicit'    // 经显式操作关联到某复查
  | 'unlinked-new'       // 新浏览器同名实测：默认独立，不自动挂旧档/原确认

export interface MeasuredCredential {
  id: string
  resourceName: string
  resourcePath: string
  /** 真实传输字节数（本场景锚点 579） */
  bytes: number
  provenance: Extract<Provenance, 'measured' | 'new-measurement'>
  sourcePage: string
  capturedAt: string
  capturedBy: string
  measurement: string
  sha256?: string
  /** 与当前生产图册产物的字节/校验是否一致 */
  verified: boolean
  role: 'primary-evidence' | 'new-same-name'
  linkState: CredentialLinkState
  linkedReviewId?: string
  linkedArchiveId?: string
  note?: string
}

export type ReviewStatus = '待认领' | '已认领' | '复查中' | '可确认' | '已确认' | '受阻' | '已退回'

export type SourceRelation =
  | 'primary'             // 原确认所依据的主来源（已捕获真实脚本）
  | 'concurrent-legacy'   // 同一次复核并发处理的旧手录来源
  | 'new-same-name'       // 新浏览器同名实测（独立，不得填入未完成原确认）
  | 'reapplication'       // 迁移阶段确认后再次申请的来源

export interface ReviewSourceRef {
  sourceId: string
  kind: Provenance
  relation: SourceRelation
  attachedAt: string
  attachedBy: string
  note?: string
}

export interface ReviewEvent {
  at: string
  type: string
  text: string
  by?: string
}

export interface ReviewCase {
  id: string
  baselineRowId: number
  baselineCode: string
  baselineVersion: string
  metric: string
  /** 重开时基线草稿的原始数值（本场景为 0） */
  draftValue: number
  resourceName: string
  status: ReviewStatus
  claimedBy: string | null
  claimedAt: string | null
  initiatedBy: string
  /** 原确认主证据（实测凭证 id） */
  primarySourceId: string
  sources: ReviewSourceRef[]
  resolvedValue: number | null
  resolvedSourceId: string | null
  resolutionProvenance: Provenance | null
  reopenCount: number
  lastReopenedAt?: string
  events: ReviewEvent[]
  createdAt: string
  /** 迁移阶段确认后“再次申请”产生的新复查 id */
  reapplicationIds: string[]
  originNote: string
}

export interface ActivityEntry {
  at: string
  text: string
}

export interface ScenarioState {
  version: 1
  updatedAt: string
  credentials: MeasuredCredential[]
  archives: LegacyArchive[]
  reviews: ReviewCase[]
  activityLog: ActivityEntry[]
}

/** 图册页面写入 localStorage 队列的原始捕获记录（desk.js 契约） */
export interface AtlasCaptureRecord {
  id: string
  captureRole: 'primary-evidence' | 'new-same-name'
  kind: 'measured' | 'new-measurement'
  sourcePage: string
  capturedBy: string
  verified: boolean
  resourceName: string
  resourcePath: string
  url?: string
  bytes: number
  encodedBodySize?: number | null
  transferSize?: number | null
  sha256?: string
  measuredAt: string
  measurement: string
}
