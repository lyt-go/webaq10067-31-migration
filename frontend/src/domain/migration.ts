import type {
  LegacyArchive,
  MeasuredCredential,
  ReviewCase,
  ReviewEvent,
  ReviewSourceRef,
  ScenarioState,
  StageId,
  SourceRelation,
} from '@/data/scenario-types'

// 说明：本文件只包含可单测的纯领域规则，不直接读写 localStorage / DOM。
// 持久化与基线模块联动在 src/api/scenario-service.ts 中完成。

export interface StageDef {
  id: StageId
  name: string
  desc: string
  /** 闸门阶段：推进到此处后需要显式“确认迁移阶段” */
  gate?: boolean
}

export const MIGRATION_STAGES: StageDef[] = [
  { id: 'read', name: '读取旧手录档案', desc: '从旧浏览器手录档案读回原始记录与手录数值快照' },
  { id: 'transform', name: '转换新版格式', desc: '升级为能理解实测凭证的新版格式，原样保留手录数值' },
  { id: 'understand', name: '凭证来源识别', desc: '区分实测凭证与手录来源，禁止按资源同名合并' },
  { id: 'stageConfirm', name: '迁移阶段确认', desc: '对本阶段迁移产物进行显式确认（闸门）', gate: true },
  { id: 'syncReview', name: '同步待复核清单', desc: '把迁移结果同步到性能基线的待复核清单' },
]

export const HAND_VALUE_GUARD_MESSAGE = (archive: LegacyArchive, measured?: MeasuredCredential) =>
  `旧手录档案 ${archive.id} 中 profile.js 的手录值 ${archive.handValue} B 来自人工抄录，` +
  `不能当作该资源新的实际传输${measured ? `（真实实测为 ${measured.bytes} B，凭证 ${measured.id}）` : ''}；` +
  `请以实测凭证完成原确认，或待该手录档对应迁移阶段确认后走“再次申请”。`

export interface EngineResult<T = undefined> {
  ok: boolean
  message: string
  state: ScenarioState
  data?: T
}

function clone(state: ScenarioState): ScenarioState {
  return JSON.parse(JSON.stringify(state)) as ScenarioState
}

export function findCredential(state: ScenarioState, id: string): MeasuredCredential | undefined {
  return state.credentials.find((item) => item.id === id)
}

export function findArchive(state: ScenarioState, id: string): LegacyArchive | undefined {
  return state.archives.find((item) => item.id === id)
}

export function findReview(state: ScenarioState, id: string): ReviewCase | undefined {
  return state.reviews.find((item) => item.id === id)
}

function addActivity(state: ScenarioState, at: string, text: string): void {
  state.activityLog.unshift({ at, text })
  if (state.activityLog.length > 60) state.activityLog.length = 60
}

function addEvent(review: ReviewCase, at: string, type: string, text: string, by?: string): void {
  const event: ReviewEvent = { at, type, text, by }
  review.events.push(event)
}

function nextReviewId(state: ScenarioState, now: string): string {
  const day = now.slice(0, 10).replace(/-/g, '') || new Date().toISOString().slice(0, 10).replace(/-/g, '')
  const prefix = `REV-${day}-`
  let max = 0
  for (const review of state.reviews) {
    if (review.id.startsWith(prefix)) {
      const suffix = Number(review.id.slice(prefix.length))
      if (!Number.isNaN(suffix)) max = Math.max(max, suffix)
    }
  }
  return `${prefix}${String(max + 1).padStart(2, '0')}`
}

// ---------------------------------------------------------------------------
// 档案迁移状态机
// ---------------------------------------------------------------------------

export function startMigration(state: ScenarioState, archiveId: string, now: string): EngineResult {
  const next = clone(state)
  const archive = findArchive(next, archiveId)
  if (!archive) return { ok: false, message: `没有找到手录档案 ${archiveId}`, state }
  if (archive.status === 'completed') {
    return { ok: false, message: `档案 ${archiveId} 已完成迁移，无需重复开始`, state }
  }
  archive.status = 'migrating'
  archive.updatedAt = now
  archive.interruptedStage = undefined
  addActivity(next, now, `开始迁移手录档案 ${archive.id}（${archive.resourceName}，手录 ${archive.handValue} B）`)
  return { ok: true, message: `迁移已开始：${archive.id}`, state: next }
}

export function resumeMigration(state: ScenarioState, archiveId: string, now: string): EngineResult {
  const next = clone(state)
  const archive = findArchive(next, archiveId)
  if (!archive) return { ok: false, message: `没有找到手录档案 ${archiveId}`, state }
  if (archive.status !== 'interrupted') {
    return { ok: false, message: `档案 ${archiveId} 当前不是中断状态（${archive.status}），无需恢复`, state }
  }
  archive.status = 'migrating'
  archive.updatedAt = now
  const stage = MIGRATION_STAGES[archive.stageIndex]
  addActivity(next, now, `浏览器迁移恢复：${archive.id} 从「${stage?.name ?? '下一阶段'}」继续（中途退出进度已保留）`)
  return { ok: true, message: `已从中断阶段恢复迁移：${archive.id}`, state: next }
}

export function interruptMigration(state: ScenarioState, archiveId: string, now: string): EngineResult {
  const next = clone(state)
  const archive = findArchive(next, archiveId)
  if (!archive) return { ok: false, message: `没有找到手录档案 ${archiveId}`, state }
  if (archive.status !== 'migrating' && archive.status !== 'waiting-stage-confirm') {
    return { ok: false, message: `档案 ${archiveId} 不在迁移中，不能模拟中途退出`, state }
  }
  const stage = MIGRATION_STAGES[Math.min(archive.stageIndex, MIGRATION_STAGES.length - 1)]
  archive.status = 'interrupted'
  archive.interruptedStage = stage.id
  archive.updatedAt = now
  addActivity(next, now, `浏览器迁移中途退出：${archive.id} 停在「${stage.name}」，进度已持久化`)
  return { ok: true, message: `迁移已在「${stage.name}」阶段中断，可稍后恢复`, state: next }
}

export function advanceStage(state: ScenarioState, archiveId: string, now: string): EngineResult {
  const next = clone(state)
  const archive = findArchive(next, archiveId)
  if (!archive) return { ok: false, message: `没有找到手录档案 ${archiveId}`, state }
  if (archive.status !== 'migrating') {
    return { ok: false, message: `档案 ${archiveId} 不在迁移进行中（当前：${archive.status}），请先开始或恢复迁移`, state }
  }
  const stageDef = MIGRATION_STAGES[archive.stageIndex]
  if (!stageDef) {
    return { ok: false, message: `档案 ${archiveId} 没有可推进的阶段`, state }
  }
  const stage = archive.stages[archive.stageIndex]
  if (stageDef.gate) {
    stage.state = 'waiting-confirm'
    stage.at = now
    stage.note = '阶段产物已就绪，等待显式确认迁移阶段'
    archive.status = 'waiting-stage-confirm'
    archive.updatedAt = now
    addActivity(next, now, `档案 ${archive.id} 到达闸门阶段「${stageDef.name}」，等待阶段确认`)
    return { ok: true, message: `已到达「${stageDef.name}」，请确认该迁移阶段`, state: next }
  }
  stage.state = 'done'
  stage.at = now
  archive.stageIndex += 1
  archive.updatedAt = now
  addActivity(next, now, `档案 ${archive.id} 完成阶段「${stageDef.name}」`)
  if (archive.stageIndex >= MIGRATION_STAGES.length) {
    completeArchiveMigration(next, archive, now)
  }
  return { ok: true, message: `阶段「${stageDef.name}」已完成`, state: next }
}

export function confirmMigrationStage(state: ScenarioState, archiveId: string, now: string): EngineResult {
  const next = clone(state)
  const archive = findArchive(next, archiveId)
  if (!archive) return { ok: false, message: `没有找到手录档案 ${archiveId}`, state }
  const gateIndex = MIGRATION_STAGES.findIndex((stage) => stage.gate)
  const gate = archive.stages[gateIndex]
  if (!gate || gate.state !== 'waiting-confirm') {
    return { ok: false, message: `档案 ${archiveId} 的迁移阶段确认闸门未就绪`, state }
  }
  gate.state = 'confirmed'
  gate.at = now
  gate.note = '迁移负责人确认本阶段产物与来源标记正确'
  archive.stageIndex = gateIndex + 1
  archive.status = 'migrating'
  archive.updatedAt = now
  addActivity(next, now, `档案 ${archive.id} 的「迁移阶段确认」已通过，可继续同步待复核清单`)
  return { ok: true, message: `迁移阶段已确认：${archive.id}`, state: next }
}

function completeArchiveMigration(state: ScenarioState, archive: LegacyArchive, now: string): void {
  archive.status = 'completed'
  archive.stageIndex = MIGRATION_STAGES.length
  archive.updatedAt = now
  archive.interruptedStage = undefined
  archive.migratedRecord = {
    format: 'credential-aware-v2',
    provenance: 'hand',
    resourceName: archive.resourceName,
    numericValue: archive.handValue,
    valueLabel: `旧手录值 ${archive.handValue} B（原样保留）`,
    migratedAt: now,
    stageConfirmedAt: archive.stages.find((stage) => stage.id === 'stageConfirm')?.at ?? now,
  }
  addActivity(state, now, `档案 ${archive.id} 迁移完成：新版可理解实测凭证，同时保留手录原值 ${archive.handValue} B`)
  // 同步到性能基线待复核清单：为该迁移结果生成（或复用）再次申请复查。
  const existing = state.reviews.find(
    (review) => review.sources.some((ref) => ref.sourceId === archive.id && ref.relation === 'reapplication'),
  )
  if (!existing) {
    const reviewId = nextReviewId(state, now)
    const review: ReviewCase = {
      id: reviewId,
      baselineRowId: archive.targetBaselineRowId,
      baselineCode: 'BASE-0005',
      baselineVersion: '1.4.0',
      metric: `${archive.resourceName} 传输字节`,
      draftValue: 0,
      resourceName: archive.resourceName,
      status: '待认领',
      claimedBy: null,
      claimedAt: null,
      initiatedBy: '迁移同步',
      primarySourceId: archive.id,
      sources: [
        {
          sourceId: archive.id,
          kind: 'hand',
          relation: 'reapplication',
          attachedAt: now,
          attachedBy: '迁移同步',
          note: `迁移阶段已确认后的再次申请；手录 ${archive.handValue} B 仅作历史数值，不得冒充实测`,
        },
      ],
      resolvedValue: null,
      resolvedSourceId: null,
      resolutionProvenance: null,
      reopenCount: 0,
      events: [
        { at: now, type: '迁移结果同步', by: '迁移同步', text: `档案 ${archive.id} 迁移完成并经阶段确认，同步到性能基线待复核清单，生成再次申请 ${reviewId}` },
      ],
      createdAt: now,
      reapplicationIds: [],
      originNote: `旧手录档 ${archive.id} 完成迁移阶段确认后的再次申请。`,
    }
    state.reviews.unshift(review)
    archive.syncedReviewId = reviewId
    // 若该档案曾并发挂在某个原复查上，把新申请登记为其 reapplication。
    for (const review of state.reviews) {
      if (review.id === reviewId) continue
      const ref = review.sources.find((item) => item.sourceId === archive.id)
      if (ref && !review.reapplicationIds.includes(reviewId)) {
        review.reapplicationIds.push(reviewId)
        addEvent(review, now, '迁移阶段确认', `并发来源 ${archive.id} 已完成对应迁移阶段确认，可通过新申请 ${reviewId} 再次申请，不回填本原确认`)
      }
    }
    addActivity(state, now, `迁移结果已同步到性能基线待复核清单：${reviewId}（${archive.resourceName}）`)
  } else {
    archive.syncedReviewId = existing.id
  }
}

// ---------------------------------------------------------------------------
// 复查认领 / 重开 / 判定
// ---------------------------------------------------------------------------

export function claimReview(state: ScenarioState, reviewId: string, reviewer: string, now: string): EngineResult {
  const next = clone(state)
  const review = findReview(next, reviewId)
  if (!review) return { ok: false, message: `没有找到复查 ${reviewId}`, state }
  if (review.status !== '待认领') {
    return { ok: false, message: `复查 ${reviewId} 当前状态为「${review.status}」，不能重复认领`, state }
  }
  review.status = '已认领'
  review.claimedBy = reviewer
  review.claimedAt = now
  addEvent(review, now, '复查认领', `复查员 ${reviewer} 认领 ${reviewId}`, reviewer)
  addActivity(next, now, `${reviewer} 认领复查 ${reviewId}`)
  return { ok: true, message: `已认领复查 ${reviewId}`, state: next }
}

export function reopenReview(state: ScenarioState, reviewId: string, now: string): EngineResult<ReviewVerdict> {
  const next = clone(state)
  const review = findReview(next, reviewId)
  if (!review) return { ok: false, message: `没有找到复查 ${reviewId}`, state }
  if (review.status === '已确认') {
    const verdict = evaluateReview(next, reviewId)
    return { ok: true, message: `复查 ${reviewId} 已确认，仅可回看结论`, state: next, data: verdict ?? undefined }
  }
  if (review.status === '待认领') {
    return { ok: false, message: `复查 ${reviewId} 尚未被认领；请先认领再重开`, state }
  }
  review.status = '复查中'
  review.reopenCount += 1
  review.lastReopenedAt = now
  addEvent(review, now, '重开原复查', `从性能基线重开原已领复查（第 ${review.reopenCount} 次重开），核对证据可用性`)
  addActivity(next, now, `从基线重开原已领复查 ${reviewId}`)
  const verdict = evaluateReview(next, reviewId)
  return { ok: true, message: `已重开复查 ${reviewId}`, state: next, data: verdict ?? undefined }
}

export interface SourceVerdict {
  sourceId: string
  kind: ScenarioState['credentials'][number]['provenance'] | 'hand'
  relation: SourceRelation
  title: string
  resourceName: string
  value: number | null
  valueText: string
  provenanceLabel: string
  /** 该来源的数值能否作为基线新数值（只有 verified 实测可以） */
  usableForBaseline: boolean
  /** 该来源能否在原确认中被直接采用 */
  usableInOriginal: boolean
  statusLabel: string
  reason: string
  migration?: {
    status: LegacyArchive['status']
    currentStageName?: string
    stageConfirmed: boolean
  }
}

export interface ReviewVerdict {
  reviewId: string
  status: ReviewCase['status']
  resourceName: string
  draftValue: number
  primary: SourceVerdict | null
  sources: SourceVerdict[]
  sameNameUnlinked: MeasuredCredential[]
  canConfirmOriginal: boolean
  blocking: { sourceId: string; title: string; reason: string }[]
  headline: 'DIRECT_USE' | 'WAIT_STAGE' | 'NO_MEASURED' | 'ALREADY_CONFIRMED'
  title: string
  message: string
  guidance: string[]
}

function verdictForRef(state: ScenarioState, ref: ReviewSourceRef): SourceVerdict {
  if (ref.kind === 'hand') {
    const archive = findArchive(state, ref.sourceId)
    if (!archive) {
      return {
        sourceId: ref.sourceId, kind: 'hand', relation: ref.relation, title: `旧手录档案 ${ref.sourceId}`,
        resourceName: '', value: null, valueText: '档案缺失', provenanceLabel: '旧手录数值',
        usableForBaseline: false, usableInOriginal: false, statusLabel: '原文件缺失',
        reason: '找不到对应的旧手录档案。',
      }
    }
    const currentStage = MIGRATION_STAGES[Math.min(archive.stageIndex, MIGRATION_STAGES.length - 1)]
    const stageConfirmed = Boolean(archive.migratedRecord?.stageConfirmedAt)
    const migrationReady = archive.status === 'completed' && stageConfirmed
    const stageName = archive.status === 'completed' ? '全部阶段' : currentStage?.name
    const reason = migrationReady
      ? `旧手录档 ${archive.id}（同名 ${archive.resourceName}）已完成迁移并通过「迁移阶段确认」；手录 ${archive.handValue} B 已在新版中作为 hand 来源原样留痕，可在旧报告读回，但不能充当新的实际传输。`
      : `旧手录档 ${archive.id}（同名 ${archive.resourceName}，手录 ${archive.handValue} B）原文件仍在，但迁移状态为「${archive.status}」，停在「${stageName}」，对应迁移阶段尚未确认；在阶段确认并同步前，不能进入本次原确认，需恢复迁移、完成阶段确认后再次申请。`
    return {
      sourceId: archive.id,
      kind: 'hand',
      relation: ref.relation,
      title: `旧手录档案 ${archive.id}`,
      resourceName: archive.resourceName,
      value: archive.handValue,
      valueText: `手录 ${archive.handValue} B`,
      provenanceLabel: '浏览器旧手录（manual-hand-v1）',
      usableForBaseline: false,
      // 手录来源无论迁移是否完成，都只能作历史留痕/读回，不能直接作为原确认的取值
      usableInOriginal: false,
      statusLabel: migrationReady ? '迁移已完成·阶段已确认' : `格式未迁完·${archive.status === 'interrupted' ? '中途退出' : archive.status}`,
      reason,
      migration: { status: archive.status, currentStageName: stageName, stageConfirmed },
    }
  }

  const credential = findCredential(state, ref.sourceId)
  if (!credential) {
    return {
      sourceId: ref.sourceId, kind: ref.kind, relation: ref.relation, title: `实测凭证 ${ref.sourceId}`,
      resourceName: '', value: null, valueText: '凭证缺失', provenanceLabel: '实测凭证',
      usableForBaseline: false, usableInOriginal: false, statusLabel: '凭证缺失', reason: '找不到对应的实测凭证。',
    }
  }
  const isNewSameName = credential.provenance === 'new-measurement'
  const usable = credential.verified && credential.bytes > 0 && credential.linkState !== 'unlinked-new'
  const reason = isNewSameName
    ? `新浏览器对同名资源 ${credential.resourceName} 的再次实测 ${credential.bytes} B（${credential.id}）是独立来源，未默认关联旧手录档，也不得填入未完成的原确认；如需采用请新建复核申请。`
    : `实测凭证 ${credential.id} 记录生产图册 ${credential.sourcePage} 对 ${credential.resourceName} 的真实传输 ${credential.bytes} B（${credential.measurement}${credential.sha256 ? '，SHA-256 已留痕' : ''}，校验${credential.verified ? '通过' : '未通过'}），可直接在原确认中使用。`
  return {
    sourceId: credential.id,
    kind: credential.provenance,
    relation: ref.relation,
    title: `实测凭证 ${credential.id}`,
    resourceName: credential.resourceName,
    value: credential.bytes,
    valueText: `实测 ${credential.bytes} B`,
    provenanceLabel: isNewSameName ? '新浏览器同名实测（独立）' : '实测凭证（measured）',
    usableForBaseline: usable,
    usableInOriginal: usable && ref.relation === 'primary',
    statusLabel: credential.verified ? '实测已校验' : '实测未校验',
    reason,
  }
}

export function evaluateReview(state: ScenarioState, reviewId: string): ReviewVerdict | null {
  const review = findReview(state, reviewId)
  if (!review) return null
  const sources = review.sources.map((ref) => verdictForRef(state, ref))
  const primaryRef = review.sources.find((ref) => ref.sourceId === review.primarySourceId) ?? review.sources[0]
  const primary = primaryRef ? verdictForRef(state, primaryRef) : null
  const sameNameUnlinked = state.credentials.filter(
    (credential) => credential.resourceName === review.resourceName && credential.linkState === 'unlinked-new',
  )
  const blocking = sources
    .filter((item) => item.kind === 'hand' && item.migration && item.migration.status !== 'completed')
    .map((item) => ({ sourceId: item.sourceId, title: item.title, reason: item.reason }))

  const isMeasuredKind = primary?.kind === 'measured' || primary?.kind === 'new-measurement'
  const canConfirmOriginal =
    review.status !== '已确认' && Boolean(primary?.usableForBaseline) && isMeasuredKind

  let headline: ReviewVerdict['headline']
  let title: string
  let message: string
  const guidance: string[] = []

  if (review.status === '已确认') {
    headline = 'ALREADY_CONFIRMED'
    title = `复查 ${review.id} 已完成原确认`
    message = `基线 ${review.baselineCode} 已按来源 ${review.resolvedSourceId}（${review.resolutionProvenance}）确认数值 ${review.resolvedValue}。`
  } else if (canConfirmOriginal && primary) {
    headline = 'DIRECT_USE'
    title = `真实证据可直接在原确认 ${review.id} 中使用`
    message =
      `这笔真实证据（${primary.title}：${primary.resourceName} 真实传输 ${primary.value} B）来源为实测凭证且已校验，` +
      `可以直接在原确认 ${review.id} 中使用，把基线 ${review.baselineCode} 的零值草稿订正为 ${primary.value}，无需就该证据重新申请。`
    guidance.push(`可直接执行「完成原确认（采用实测 ${primary.value} B）」，基线数值将由草稿 0 订正为 ${primary.value}。`)
    if (blocking.length) {
      guidance.push(`同次复核中的旧手录来源仍有 ${blocking.length} 项迁移阶段未确认：${blocking.map((b) => b.sourceId).join('、')}；它们不会顶替实测值，需迁移阶段确认后另行再次申请。`)
    }
    if (sameNameUnlinked.length) {
      guidance.push(`检测到 ${sameNameUnlinked.length} 笔新浏览器同名实测（${sameNameUnlinked.map((c) => c.id).join('、')}），均保持独立，未默认关联旧档，也未填入本原确认。`)
    }
  } else if (primary && primary.kind === 'hand') {
    headline = 'NO_MEASURED'
    title = `原确认缺少可用实测凭证：旧手录数值不能充当实际传输`
    message = `原主来源 ${primary.sourceId} 是旧手录（${primary.valueText}），只能读回历史数值；在取得对应实测凭证前，原确认不能用该手录值完成。`
    guidance.push('请先在生产图册捕获真实传输凭证，或在迁移台完成对应迁移阶段确认后走再次申请。')
  } else {
    headline = 'WAIT_STAGE'
    title = '证据尚不能直接用于原确认'
    message = '当前原确认没有可直接采用的已校验实测凭证，请按来源状态完成迁移阶段确认或捕获实测凭证后再申请。'
  }

  for (const item of sources) {
    if (item.kind === 'hand' && item.migration && item.migration.status !== 'completed') {
      guidance.push(`${item.title}：虽有原手录文件，需等待「${item.migration.currentStageName}」对应迁移阶段确认后才能再次申请。`)
    }
  }
  for (const credential of sameNameUnlinked) {
    guidance.push(`同名新实测 ${credential.id}（${credential.bytes} B）不得默认为旧档 ${review.resourceName} 的手录记录，也不得填入未完成的原确认。`)
  }

  return {
    reviewId: review.id,
    status: review.status,
    resourceName: review.resourceName,
    draftValue: review.draftValue,
    primary,
    sources,
    sameNameUnlinked,
    canConfirmOriginal,
    blocking,
    headline,
    title,
    message,
    guidance,
  }
}

/** 完成原确认：数值只能来自已校验的主实测凭证。返回解析结果供服务层同步基线行。 */
export function confirmOriginalReview(
  state: ScenarioState,
  reviewId: string,
  now: string,
): EngineResult<{ value: number; credentialId: string }> {
  const next = clone(state)
  const review = findReview(next, reviewId)
  if (!review) return { ok: false, message: `没有找到复查 ${reviewId}`, state }
  if (review.status === '已确认') {
    return { ok: false, message: `复查 ${reviewId} 已确认，不能重复确认`, state }
  }
  const verdict = evaluateReview(next, reviewId)
  const primaryIsMeasured = verdict?.primary?.kind === 'measured' || verdict?.primary?.kind === 'new-measurement'
  if (!verdict || !verdict.canConfirmOriginal || !verdict.primary || !primaryIsMeasured) {
    return {
      ok: false,
      message: verdict?.primary?.kind === 'hand'
        ? HAND_VALUE_GUARD_MESSAGE(findArchive(next, review.primarySourceId) ?? ({} as LegacyArchive))
        : `复查 ${reviewId} 的主实测证据尚未就绪，不能完成原确认`,
      state,
    }
  }
  const credential = findCredential(next, review.primarySourceId)
  if (!credential || !credential.verified) {
    return { ok: false, message: `主凭证 ${review.primarySourceId} 未通过校验，不能作为基线数值`, state }
  }
  review.status = '已确认'
  review.resolvedValue = credential.bytes
  review.resolvedSourceId = credential.id
  review.resolutionProvenance = 'measured'
  addEvent(
    review,
    now,
    '原确认完成',
    `按实测凭证 ${credential.id} 完成原确认：基线 ${review.baselineCode} 数值由草稿 ${review.draftValue} 订正为 ${credential.bytes} B；旧手录来源未参与取值`,
    review.claimedBy ?? review.initiatedBy,
  )
  addActivity(next, now, `复查 ${reviewId} 完成原确认，基线数值采用实测 ${credential.bytes} B（${credential.id}）`)
  return {
    ok: true,
    message: `原确认已完成：${review.baselineCode} 基线数值 = ${credential.bytes} B（实测 ${credential.id}）`,
    state: next,
    data: { value: credential.bytes, credentialId: credential.id },
  }
}

/** 显式尝试把旧手录值填入原确认 —— 永远拒绝，用于并发来源守卫的可观测验证。 */
export function attemptApplyHandValue(
  state: ScenarioState,
  reviewId: string,
  archiveId: string,
): EngineResult {
  const review = findReview(state, reviewId)
  const archive = findArchive(state, archiveId)
  if (!review || !archive) return { ok: false, message: '复查或手录档案不存在', state }
  const measured = state.credentials.find(
    (credential) => credential.resourceName === archive.resourceName && credential.provenance === 'measured' && credential.verified,
  )
  return { ok: false, message: HAND_VALUE_GUARD_MESSAGE(archive, measured), state }
}

/** 新浏览器同名实测试图填入未完成原确认 —— 拒绝，要求新建申请。 */
export function attachNewMeasurementToOriginal(
  state: ScenarioState,
  reviewId: string,
  credentialId: string,
): EngineResult {
  const review = findReview(state, reviewId)
  const credential = findCredential(state, credentialId)
  if (!review || !credential) return { ok: false, message: '复查或实测凭证不存在', state }
  if (credential.provenance !== 'new-measurement') {
    return { ok: false, message: '该凭证不是“新浏览器同名实测”，请走显式来源关联', state }
  }
  if (review.status !== '已确认') {
    return {
      ok: false,
      message:
        `新浏览器同名实测 ${credential.id}（${credential.bytes} B）不能默认关联旧档，也不能填入未完成的原确认 ${reviewId}；` +
        `请使用“为该实测新建复核申请”，系统会生成独立复查。`,
      state,
    }
  }
  return { ok: false, message: `复查 ${reviewId} 已确认，不能再追加来源`, state }
}

/** 为一笔新浏览器同名实测创建独立复核申请（正确路径，不触碰原确认）。 */
export function createReviewForCredential(
  state: ScenarioState,
  credentialId: string,
  reviewer: string,
  now: string,
): EngineResult<ReviewCase> {
  const next = clone(state)
  const credential = findCredential(next, credentialId)
  if (!credential) return { ok: false, message: `没有找到实测凭证 ${credentialId}`, state }
  if (credential.linkState === 'linked-explicit' && credential.linkedReviewId) {
    const existing = findReview(next, credential.linkedReviewId)
    if (existing) return { ok: true, message: `该实测已有关联复查 ${existing.id}`, state: next, data: existing }
  }
  const reviewId = nextReviewId(next, now)
  const review: ReviewCase = {
    id: reviewId,
    baselineRowId: 5,
    baselineCode: 'BASE-0005',
    baselineVersion: '1.4.0',
    metric: `${credential.resourceName} 传输字节（新浏览器实测）`,
    draftValue: 0,
    resourceName: credential.resourceName,
    status: '待认领',
    claimedBy: null,
    claimedAt: null,
    initiatedBy: reviewer,
    primarySourceId: credential.id,
    sources: [
      {
        sourceId: credential.id,
        kind: 'new-measurement',
        relation: 'primary',
        attachedAt: now,
        attachedBy: reviewer,
        note: '新浏览器测得的同名资源；与旧手录档仅同名，独立成单（不得回填其他未完成原确认）',
      },
    ],
    resolvedValue: null,
    resolvedSourceId: null,
    resolutionProvenance: null,
    reopenCount: 0,
    events: [{ at: now, type: '新实测申请', by: reviewer, text: `为新浏览器同名实测 ${credential.id}（${credential.bytes} B）创建独立复查 ${reviewId}，未回填原确认` }],
    createdAt: now,
    reapplicationIds: [],
    originNote: '新浏览器同名资源实测独立申请，不默认等同旧手录档案。',
  }
  next.reviews.unshift(review)
  credential.linkState = 'linked-explicit'
  credential.linkedReviewId = reviewId
  addActivity(next, now, `为新同名实测 ${credential.id} 新建独立复查 ${reviewId}`)
  return { ok: true, message: `已为新实测创建独立复查 ${reviewId}`, state: next, data: review }
}

/** 剖析剖面确认、自动生成零值基线草稿后，把该基线同步到待复核清单。 */
export function createReviewForProfileConfirm(
  state: ScenarioState,
  opts: {
    baselineRowId: number
    baselineCode: string
    baselineVersion: string
    profileName: string
    now: string
    by: string
  },
): EngineResult<ReviewCase> {
  const existing = state.reviews.find((review) => review.baselineRowId === opts.baselineRowId)
  if (existing) {
    return { ok: true, message: `基线 ${opts.baselineCode} 已在待复核清单中：${existing.id}`, state, data: existing }
  }
  // 优先关联已校验的 profile.js 实测凭证（生产图册 579 B 证据）。
  const credential = state.credentials
    .filter((item) => item.provenance === 'measured' && item.verified && item.bytes > 0)
    .sort((a, b) => String(b.capturedAt).localeCompare(String(a.capturedAt)))[0]
  const reviewId = nextReviewId(state, opts.now)
  const resourceName = credential?.resourceName ?? 'profile.js'
  const review: ReviewCase = {
    id: reviewId,
    baselineRowId: opts.baselineRowId,
    baselineCode: opts.baselineCode,
    baselineVersion: opts.baselineVersion,
    metric: `${resourceName} 传输字节`,
    draftValue: 0,
    resourceName,
    status: '待认领',
    claimedBy: null,
    claimedAt: null,
    initiatedBy: opts.by,
    primarySourceId: credential?.id ?? '',
    sources: credential
      ? [
          {
            sourceId: credential.id,
            kind: 'measured',
            relation: 'primary',
            attachedAt: opts.now,
            attachedBy: opts.by,
            note: `剖面「${opts.profileName}」确认后同步；主证据为真实传输 ${credential.bytes} B 实测凭证`,
          },
        ]
      : [],
    resolvedValue: null,
    resolvedSourceId: null,
    resolutionProvenance: null,
    reopenCount: 0,
    events: [
      {
        at: opts.now,
        type: '剖面确认联动',
        by: opts.by,
        text: `剖析剖面「${opts.profileName}」确认，基线 ${opts.baselineCode} 生成数值 0 草稿并同步到待复核清单 ${reviewId}`,
      },
    ],
    createdAt: opts.now,
    reapplicationIds: [],
    originNote: '剖面确认后重开性能基线，只得到数值 0 的草稿；需以实测凭证复核。',
  }
  state.reviews.unshift(review)
  if (credential) {
    credential.linkState = 'linked-explicit'
    credential.linkedReviewId = reviewId
  }
  addActivity(state, opts.now, `剖面确认联动：基线 ${opts.baselineCode} 零值草稿已进入待复核清单 ${reviewId}`)
  return { ok: true, message: `已同步待复核清单：${reviewId}`, state, data: review }
}

/** 迁移完成后对手录档案发起“再次申请”（通常由同步阶段自动生成，也可手动触发）。 */
export function createReapplication(state: ScenarioState, archiveId: string, now: string): EngineResult<ReviewCase> {
  const next = clone(state)
  const archive = findArchive(next, archiveId)
  if (!archive) return { ok: false, message: `没有找到手录档案 ${archiveId}`, state }
  if (archive.status !== 'completed' || !archive.migratedRecord?.stageConfirmedAt) {
    return {
      ok: false,
      message: `档案 ${archiveId} 的对应迁移阶段尚未确认，需先完成迁移与阶段确认，才能再次申请`,
      state,
    }
  }
  const existing = next.reviews.find(
    (review) => review.sources.some((ref) => ref.sourceId === archive.id && ref.relation === 'reapplication'),
  )
  if (existing) return { ok: true, message: `该档案的再次申请已存在：${existing.id}`, state: next, data: existing }
  // 复用 completeArchiveMigration 的建单逻辑：临时走一次同步建单。
  completeArchiveMigration(next, archive, now)
  const review = next.reviews.find((item) => item.sources.some((ref) => ref.sourceId === archive.id && ref.relation === 'reapplication'))
  if (!review) return { ok: false, message: '再次申请创建失败', state: next }
  return { ok: true, message: `已生成再次申请 ${review.id}`, state: next, data: review }
}

/** 旧报告读回：无论迁移到哪个阶段，都返回原始手录数值快照。 */
export function readLegacyHandValue(state: ScenarioState, archiveId: string): { ok: boolean; message: string; value?: number; snapshot?: Record<string, string | number> } {
  const archive = findArchive(state, archiveId)
  if (!archive) return { ok: false, message: `没有找到手录档案 ${archiveId}` }
  return {
    ok: true,
    message: `旧报告可读回 ${archive.id} 的原手录数值：${archive.handValue} B（${archive.rawFormat}，${archive.recordedAt} 录入）`,
    value: archive.handValue,
    snapshot: archive.rawSnapshot,
  }
}
