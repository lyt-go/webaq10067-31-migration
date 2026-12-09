<template>
  <section class="page migration-page" data-testid="migration-view">
    <header class="page-head">
      <div>
        <h2>档案迁移与实测凭证复核</h2>
        <p class="page-desc">
          把浏览器原手录档案迁移到能理解实测凭证的版本：手录数值永久留痕、实测凭证独立校验，
          迁移结果同步到性能基线的待复核清单；两个来源并发时绝不把旧手录当成新的实际传输。
        </p>
      </div>
      <div class="page-actions">
        <a class="btn" href="/desk.html" target="_blank" rel="noreferrer" data-testid="open-atlas">打开生产图册</a>
        <button class="btn" type="button" data-testid="migration-refresh" @click="reload">重新读取</button>
        <button class="btn ghost" type="button" data-testid="migration-reset" @click="onReset">重置迁移场景</button>
      </div>
    </header>

    <div class="stat-row">
      <article class="stat-card"><span class="stat-label">实测凭证</span><strong class="stat-value">{{ state.credentials.length }}</strong></article>
      <article class="stat-card"><span class="stat-label">旧手录档案</span><strong class="stat-value">{{ state.archives.length }}</strong></article>
      <article class="stat-card"><span class="stat-label">迁移中断</span><strong class="stat-value">{{ interruptedCount }}</strong></article>
      <article class="stat-card"><span class="stat-label">待复核清单</span><strong class="stat-value">{{ pendingReviewCount }}</strong></article>
      <article class="stat-card"><span class="stat-label">已确认复查</span><strong class="stat-value">{{ confirmedReviewCount }}</strong></article>
    </div>

    <p v-if="pageMessage" class="page-message" :class="pageMessage.ok ? 'ok-text' : 'err-text'" data-testid="migration-page-message">{{ pageMessage.text }}</p>

    <!-- 实测凭证 -->
    <section class="console-panel" data-testid="credentials-panel">
      <h3>实测凭证（新版本可理解的真实传输证据）</h3>
      <p class="panel-desc">凭证来自生产图册对脚本的真实网络计量；新浏览器对同名资源的再次实测默认独立，不自动关联旧手录档。</p>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr><th>凭证编号</th><th>资源</th><th>真实传输</th><th>来源/计量</th><th>捕获时刻</th><th>关联状态</th><th>操作</th></tr>
          </thead>
          <tbody>
            <tr v-for="credential in state.credentials" :key="credential.id" :data-testid="`credential-row-${credential.id}`">
              <td class="mono">{{ credential.id }}</td>
              <td>{{ credential.resourceName }}<div class="sub-line">{{ credential.resourcePath }}</div></td>
              <td><strong>{{ credential.bytes }} B</strong><div class="sub-line" v-if="credential.sha256">sha256 {{ credential.sha256.slice(0, 12) }}…</div></td>
              <td>{{ credential.capturedBy }}<div class="sub-line">{{ credential.measurement }}</div></td>
              <td class="mono">{{ credential.capturedAt }}</td>
              <td>
                <span class="status-tag" :class="credential.linkState === 'unlinked-new' ? 'warn' : 'ok'">
                  {{ linkStateLabel(credential.linkState) }}
                </span>
                <div v-if="credential.linkedReviewId" class="sub-line">{{ credential.linkedReviewId }}</div>
              </td>
              <td class="row-actions">
                <button
                  v-if="credential.provenance === 'new-measurement' && credential.linkState === 'unlinked-new'"
                  class="link"
                  type="button"
                  :data-testid="`create-review-${credential.id}`"
                  @click="onCreateCredentialReview(credential.id)"
                >新建复核申请</button>
                <span v-else class="sub-line">已作为原确认主证据</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- 旧手录档案迁移 -->
    <section class="console-panel" data-testid="archives-panel">
      <h3>浏览器原手录档案 · 分阶段迁移</h3>
      <p class="panel-desc">
        迁移阶段：读取旧档 → 转换新版格式 → 凭证来源识别 → 迁移阶段确认（闸门）→ 同步待复核清单。
        浏览器中途退出会保留阶段进度；恢复后可继续。手录原值始终保留，旧报告随时可读回。
      </p>
      <div class="archive-grid">
        <article
          v-for="archive in state.archives"
          :key="archive.id"
          class="archive-card"
          :class="{ highlighted: highlightArchive === archive.id, blocked: archive.status !== 'completed' }"
          :data-testid="`archive-card-${archive.id}`"
        >
          <header class="archive-head">
            <div>
              <strong class="mono">{{ archive.id }}</strong>
              <span class="archive-resource">{{ archive.resourceName }}</span>
            </div>
            <span class="status-tag" :class="archiveStatusClass(archive.status)" :data-testid="`archive-status-${archive.id}`">{{ archiveStatusLabel(archive.status) }}</span>
          </header>

          <dl class="archive-meta">
            <div><dt>旧窗口</dt><dd>{{ archive.oldBrowser }}</dd></div>
            <div><dt>手录人</dt><dd>{{ archive.recordedBy }} · {{ archive.recordedAt }}</dd></div>
            <div>
              <dt>原手录数值</dt>
              <dd>
                <strong class="hand-value" data-testid="hand-value">{{ archive.handValue }} B</strong>
                <button class="link" type="button" :data-testid="`readback-${archive.id}`" @click="onReadback(archive.id)">读回旧报告数值</button>
              </dd>
            </div>
            <div><dt>旧格式</dt><dd class="mono">{{ archive.rawFormat }} · 来源：{{ String(archive.rawSnapshot.sourceReport ?? '旧报告') }}</dd></div>
          </dl>

          <ol class="stage-stepper" :data-testid="`stage-stepper-${archive.id}`">
            <li
              v-for="(stage, index) in archive.stages"
              :key="stage.id"
              class="stage-item"
              :class="`stage-${stage.state}`"
              :data-testid="`stage-${archive.id}-${stage.id}`"
            >
              <span class="stage-dot">{{ stage.state === 'done' || stage.state === 'confirmed' ? '✓' : index + 1 }}</span>
              <span class="stage-name">{{ stage.name }}</span>
              <span class="stage-state-label">{{ stageStateLabel(stage.state) }}</span>
            </li>
          </ol>

          <p v-if="readback[archive.id]" class="readback-box" data-testid="readback-result">
            {{ readback[archive.id] }}
          </p>

          <div class="archive-actions">
            <button v-if="archive.status === 'pending'" class="btn primary" type="button" :data-testid="`migrate-start-${archive.id}`" @click="run('startMigration', archive.id)">开始迁移</button>
            <button v-if="archive.status === 'interrupted'" class="btn primary" type="button" :data-testid="`migrate-resume-${archive.id}`" @click="run('resumeMigration', archive.id)">恢复迁移（从「{{ interruptedStageName(archive) }}」继续）</button>
            <template v-if="archive.status === 'migrating'">
              <button class="btn primary" type="button" :data-testid="`migrate-advance-${archive.id}`" @click="run('advanceMigrationStage', archive.id)">
                推进下一阶段{{ nextStageIsGate(archive) ? '（到达阶段确认闸门）' : '' }}
              </button>
              <button class="btn" type="button" :data-testid="`migrate-interrupt-${archive.id}`" @click="run('interruptMigration', archive.id)">模拟浏览器中途退出</button>
            </template>
            <template v-if="archive.status === 'waiting-stage-confirm'">
              <button class="btn primary" type="button" :data-testid="`stage-confirm-${archive.id}`" @click="run('confirmMigrationStage', archive.id)">确认迁移阶段</button>
              <button class="btn" type="button" :data-testid="`migrate-interrupt-${archive.id}`" @click="run('interruptMigration', archive.id)">模拟浏览器中途退出</button>
            </template>
            <template v-if="archive.status === 'completed'">
              <span class="ok-text">迁移完成，阶段已确认，手录原值 {{ archive.handValue }} B 保留</span>
              <button
                v-if="!archive.syncedReviewId || !reapplicationExists(archive.id)"
                class="btn"
                type="button"
                :data-testid="`reapply-${archive.id}`"
                @click="run('reapplyForArchive', archive.id)"
              >再次申请复核</button>
              <RouterLink v-else class="btn" :to="{ path: '/baseline' }">查看同步的复查 {{ archive.syncedReviewId }}</RouterLink>
            </template>
            <p v-if="actionMessage[archive.id]" class="archive-feedback" :class="actionOk[archive.id] ? 'ok-text' : 'err-text'" data-testid="archive-action-feedback">{{ actionMessage[archive.id] }}</p>
          </div>
        </article>
      </div>
    </section>

    <!-- 旧报告手录回溯 -->
    <section class="console-panel" data-testid="legacy-report-panel">
      <h3>旧报告手录数值回溯</h3>
      <p class="panel-desc">迁移不覆盖旧手录：旧版性能报告仍可按档案读回原来的手录数值，与新版实测凭证并列展示、互不顶替。</p>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>手录档案</th><th>同名资源</th><th>原手录数值</th><th>录入人/时刻</th><th>原始格式</th><th>迁移状态</th></tr></thead>
          <tbody>
            <tr v-for="archive in state.archives" :key="`report-${archive.id}`" :data-testid="`legacy-report-row-${archive.id}`">
              <td class="mono">{{ archive.id }}</td>
              <td>{{ archive.resourceName }}</td>
              <td><strong class="hand-value">{{ archive.handValue }} B</strong></td>
              <td>{{ archive.recordedBy }}<div class="sub-line">{{ archive.recordedAt }}</div></td>
              <td class="mono">{{ archive.rawFormat }}</td>
              <td><span class="status-tag" :class="archiveStatusClass(archive.status)">{{ archiveStatusLabel(archive.status) }}</span></td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- 待复核清单（共享组件，含重开复查与判定） -->
    <ReviewListPanel />

    <!-- 活动日志 -->
    <section class="console-panel" data-testid="activity-panel">
      <h3>迁移与复核活动日志</h3>
      <ul class="activity-log">
        <li v-for="(entry, index) in state.activityLog" :key="index">
          <span class="mono log-time">{{ entry.at }}</span><span>{{ entry.text }}</span>
        </li>
      </ul>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'

import ReviewListPanel from '@/components/ReviewListPanel.vue'
import {
  advanceMigrationStage,
  confirmMigrationStage,
  interruptMigration,
  readLegacy,
  reapplyForArchive,
  resetScenarioState,
  resumeMigration,
  scenarioRef,
  startMigration,
  createReviewForCredential,
  refreshScenario,
} from '@/api/scenario-service'
import { MIGRATION_STAGES } from '@/domain/migration'
import type { ArchiveStatus, MigrationStage } from '@/data/scenario-types'

const route = useRoute()
const state = scenarioRef
const pageMessage = ref<{ ok: boolean; text: string } | null>(null)
const actionMessage = ref<Record<string, string>>({})
const actionOk = ref<Record<string, boolean>>({})
const readback = ref<Record<string, string>>({})
const highlightArchive = ref<string>(String(route.query.archive ?? ''))

const interruptedCount = computed(() => state.value.archives.filter((item) => item.status === 'interrupted').length)
const pendingReviewCount = computed(() => state.value.reviews.filter((item) => item.status === '待认领' || item.status === '已认领' || item.status === '复查中').length)
const confirmedReviewCount = computed(() => state.value.reviews.filter((item) => item.status === '已确认').length)

function reload() {
  refreshScenario()
  pageMessage.value = { ok: true, text: '已重新读取本机迁移与复核状态（含其他窗口的并发写入）。' }
}

function onReset() {
  if (!window.confirm('确认重置档案迁移场景为初始叙事状态？（不影响各业务模块的登记数据）')) return
  resetScenarioState()
  actionMessage.value = {}
  readback.value = {}
  pageMessage.value = { ok: true, text: '迁移场景已重置：HAND-PROFILE-001 恢复为迁移中断，REV-20261209-01 恢复为已认领。' }
}

type ArchiveAction =
  | 'startMigration'
  | 'resumeMigration'
  | 'interruptMigration'
  | 'advanceMigrationStage'
  | 'confirmMigrationStage'
  | 'reapplyForArchive'

function run(action: ArchiveAction, archiveId: string) {
  const fn = {
    startMigration,
    resumeMigration,
    interruptMigration,
    advanceMigrationStage,
    confirmMigrationStage,
    reapplyForArchive,
  }[action]
  const result = fn(archiveId)
  actionMessage.value[archiveId] = result.message
  actionOk.value[archiveId] = result.ok
  if (result.ok) {
    pageMessage.value = { ok: true, text: result.message }
  } else {
    pageMessage.value = { ok: false, text: result.message }
  }
}

function onCreateCredentialReview(credentialId: string) {
  const result = createReviewForCredential(credentialId)
  pageMessage.value = { ok: result.ok, text: result.message }
}

function onReadback(archiveId: string) {
  const result = readLegacy(archiveId)
  if (result.ok && result.snapshot) {
    readback.value[archiveId] = `${result.message}；原始快照：${JSON.stringify(result.snapshot)}`
  } else {
    readback.value[archiveId] = result.message
  }
}

function linkStateLabel(linkState: string): string {
  if (linkState === 'unlinked-new') return '同名新实测·未关联'
  if (linkState === 'linked-explicit') return '已显式关联复查'
  return '原确认主证据'
}

function archiveStatusLabel(status: ArchiveStatus): string {
  return {
    pending: '未迁移',
    migrating: '迁移中',
    interrupted: '已中断（中途退出）',
    'waiting-stage-confirm': '等待迁移阶段确认',
    completed: '迁移完成',
  }[status]
}

function archiveStatusClass(status: ArchiveStatus): string {
  if (status === 'completed') return 'ok'
  if (status === 'interrupted') return 'danger'
  if (status === 'waiting-stage-confirm' || status === 'migrating') return 'warn'
  return 'muted'
}

function stageStateLabel(stateName: MigrationStage['state']): string {
  return { pending: '待处理', done: '已完成', 'waiting-confirm': '待确认', confirmed: '已确认' }[stateName]
}

function interruptedStageName(archive: { stages: MigrationStage[]; stageIndex: number }): string {
  const stage = MIGRATION_STAGES[Math.min(archive.stageIndex, MIGRATION_STAGES.length - 1)]
  return stage?.name ?? '下一阶段'
}

function nextStageIsGate(archive: { stages: MigrationStage[]; stageIndex: number }): boolean {
  return Boolean(MIGRATION_STAGES[archive.stageIndex]?.gate)
}

function reapplicationExists(archiveId: string): boolean {
  return state.value.reviews.some((review) => review.sources.some((ref) => ref.sourceId === archiveId && ref.relation === 'reapplication'))
}
</script>

<style scoped>
.migration-page .page-message { padding: 10px 14px; border-radius: 8px; font-size: 13px; margin-bottom: 12px; background: #fff; border: 1px solid var(--border, #cfdbd5); }
.console-panel { background: #fff; border: 1px solid var(--border, #cfdbd5); border-radius: 12px; padding: 18px; margin-bottom: 18px; }
.console-panel h3 { margin: 0 0 6px; font-size: 17px; color: #163e32; }
.panel-desc { margin: 0 0 12px; font-size: 12.5px; color: var(--muted, #50665e); line-height: 1.7; max-width: 900px; }
.mono { font-family: 'IBM Plex Mono', monospace; font-size: 12.5px; white-space: nowrap; }
.sub-line { font-size: 11.5px; color: var(--muted, #50665e); margin-top: 2px; }
.status-tag { display: inline-block; border-radius: 999px; padding: 2px 10px; font-size: 12px; white-space: nowrap; }
.status-tag.ok { background: #dce9cc; color: #163e32; }
.status-tag.warn { background: #fdecc8; color: #8a5a00; }
.status-tag.danger { background: #fadcd9; color: #b42318; }
.status-tag.muted { background: #e6ede7; color: #344e40; }
.hand-value { color: #8a5a00; font-family: 'IBM Plex Mono', monospace; }
.archive-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(420px, 1fr)); gap: 14px; }
.archive-card { border: 1px solid var(--border, #cfdbd5); border-radius: 10px; padding: 14px; background: #fafcf9; display: flex; flex-direction: column; gap: 10px; }
.archive-card.blocked { border-color: #e3c08a; background: #fffaf0; }
.archive-card.highlighted { outline: 3px solid #ab6e29; outline-offset: 2px; }
.archive-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
.archive-resource { margin-left: 8px; font-size: 13px; color: #344e40; }
.archive-meta { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 12px; margin: 0; }
.archive-meta dt { font-size: 11.5px; color: var(--muted, #50665e); }
.archive-meta dd { margin: 2px 0 0; font-size: 12.5px; }
.archive-meta dd .link { margin-left: 8px; font-size: 12px; }
.stage-stepper { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.stage-item { display: grid; grid-template-columns: 26px 1fr auto; align-items: center; gap: 8px; font-size: 12.5px; }
.stage-dot { width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; background: #e6ede7; color: #50665e; font-size: 12px; font-weight: 700; }
.stage-done .stage-dot, .stage-confirmed .stage-dot { background: #2f7d4f; color: #fff; }
.stage-waiting-confirm .stage-dot { background: #b7791f; color: #fff; }
.stage-state-label { font-size: 11.5px; color: var(--muted, #50665e); }
.stage-done .stage-state-label, .stage-confirmed .stage-state-label { color: #2f7d4f; }
.stage-waiting-confirm .stage-state-label { color: #8a5a00; font-weight: 700; }
.readback-box { margin: 0; padding: 8px 10px; background: #fff; border: 1px dashed #d8c39a; border-radius: 8px; font-size: 12px; line-height: 1.6; color: #6b4a12; word-break: break-all; }
.archive-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-top: auto; }
.archive-feedback { width: 100%; margin: 4px 0 0; font-size: 12.5px; line-height: 1.6; }
.ok-text { color: #15803d; }
.err-text { color: #b42318; }
.activity-log { list-style: none; margin: 0; padding: 0; max-height: 260px; overflow-y: auto; }
.activity-log li { display: flex; gap: 12px; padding: 6px 0; border-bottom: 1px solid #eef2ef; font-size: 12.5px; line-height: 1.6; }
.log-time { color: var(--muted, #50665e); flex-shrink: 0; }
@media (max-width: 720px) { .archive-grid { grid-template-columns: 1fr; } .archive-meta { grid-template-columns: 1fr; } }
</style>
