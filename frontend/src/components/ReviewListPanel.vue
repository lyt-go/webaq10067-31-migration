<template>
  <section class="review-panel" data-testid="baseline-review-panel">
    <header class="panel-head">
      <div>
        <h3>性能基线 · 待复核清单</h3>
        <p class="panel-desc">迁移结果与实测凭证同步到这里；复查员可从基线重开原已领复查，按来源判定证据能否直接使用。</p>
      </div>
      <div class="panel-actions">
        <button class="btn" type="button" data-testid="review-refresh" @click="reload">刷新清单</button>
      </div>
    </header>

    <div class="table-scroll">
      <table class="data-table review-table">
        <thead>
          <tr>
            <th>复查编号</th>
            <th>基线</th>
            <th>资源 / 指标</th>
            <th>草稿数值</th>
            <th>状态</th>
            <th>认领人</th>
            <th>来源数</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="review in state.reviews" :key="review.id" :data-testid="`review-row-${review.id}`" :data-status="review.status">
            <td class="mono">{{ review.id }}<div class="sub-line">{{ review.originNote }}</div></td>
            <td>{{ review.baselineCode }}<div class="sub-line">{{ review.baselineVersion }}</div></td>
            <td>{{ review.resourceName }}<div class="sub-line">{{ review.metric }}</div></td>
            <td>
              <span :class="{ 'zero-value': review.draftValue === 0 && review.resolvedValue === null }">
                {{ review.resolvedValue ?? review.draftValue }}<span v-if="review.resolvedValue !== null"> B（实测）</span>
              </span>
            </td>
            <td><span class="status-tag" :class="statusClass(review.status)">{{ review.status }}</span></td>
            <td>{{ review.claimedBy ?? '—' }}</td>
            <td>{{ review.sources.length }}</td>
            <td class="row-actions">
              <button
                v-if="review.status === '待认领'"
                class="link"
                type="button"
                :data-testid="`claim-review-${review.id}`"
                @click="onClaim(review.id)"
              >认领复查</button>
              <button
                v-if="review.status !== '待认领'"
                class="link"
                type="button"
                :data-testid="`reopen-review-${review.id}`"
                @click="onReopen(review.id)"
              >{{ review.status === '已确认' ? '查看结论' : '重开复查' }}</button>
            </td>
          </tr>
          <tr v-if="!state.reviews.length">
            <td colspan="8" class="empty-state">待复核清单为空：完成档案迁移或剖面确认后会自动同步。</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="modalOpen && verdict" class="modal-backdrop" data-testid="review-detail-modal" @click.self="closeModal">
      <div class="modal review-modal" role="dialog" aria-modal="true">
        <header class="modal-head">
          <div>
            <h3>复查详情 · {{ verdict.reviewId }}</h3>
            <p class="panel-desc">{{ verdict.resourceName }} · 基线 {{ selectedReview?.baselineCode }} · 草稿数值 {{ verdict.draftValue }}（0 表示尚未取得实测值）</p>
          </div>
          <button class="btn ghost" type="button" data-testid="review-modal-close" @click="closeModal">关闭</button>
        </header>

        <div class="verdict-banner" :class="bannerClass" data-testid="review-verdict-banner">
          <strong data-testid="review-verdict-title">{{ verdict.title }}</strong>
          <p data-testid="review-verdict-message">{{ verdict.message }}</p>
        </div>

        <ul class="guidance-list" data-testid="review-guidance">
          <li v-for="(item, index) in verdict.guidance" :key="index">{{ item }}</li>
        </ul>

        <div class="source-list">
          <article
            v-for="source in verdict.sources"
            :key="source.sourceId"
            class="source-card"
            :class="{
              'source-measured': source.kind === 'measured',
              'source-hand': source.kind === 'hand',
              'source-new': source.kind === 'new-measurement',
              'source-blocked': source.kind === 'hand' && source.migration?.status !== 'completed',
            }"
            :data-testid="`source-card-${source.sourceId}`"
          >
            <div class="source-head">
              <span class="source-title">{{ source.title }}</span>
              <span class="status-tag" :class="source.kind === 'hand' ? (source.migration?.status === 'completed' ? 'ok' : 'warn') : 'ok'">{{ source.statusLabel }}</span>
            </div>
            <div class="source-value">{{ source.valueText }}<span class="source-provenance">来源：{{ source.provenanceLabel }}</span></div>
            <p class="source-reason">{{ source.reason }}</p>
            <div class="source-actions">
              <button
                v-if="(source.kind === 'measured' || source.kind === 'new-measurement') && source.relation === 'primary' && verdict.canConfirmOriginal"
                class="btn primary"
                type="button"
                :data-testid="`confirm-review-${verdict.reviewId}`"
                @click="onConfirm"
              >{{ verdict.reviewId === 'REV-20261209-01' ? '完成原确认' : '完成该复查确认' }}（采用实测 {{ source.value }} B）</button>
              <button
                v-if="source.kind === 'hand'"
                class="btn"
                type="button"
                :data-testid="`use-hand-value-${source.sourceId}`"
                @click="onTryHand(verdict.reviewId, source.sourceId)"
              >尝试采用手录值 {{ source.value }} B</button>
              <RouterLink
                v-if="source.kind === 'hand' && source.migration?.status !== 'completed'"
                class="btn"
                :to="{ path: '/migration', query: { archive: source.sourceId } }"
                data-testid="go-migration"
              >去迁移台恢复/推进</RouterLink>
              <button
                v-if="source.kind === 'hand' && source.migration?.status === 'completed' && !reapplicationExists(source.sourceId)"
                class="btn"
                type="button"
                :data-testid="`reapply-${source.sourceId}`"
                @click="onReapply(source.sourceId)"
              >迁移阶段已确认 · 再次申请</button>
              <span v-if="source.kind === 'hand' && reapplicationExists(source.sourceId)" class="sub-line">
                再次申请已生成：{{ reapplicationId(source.sourceId) }}
              </span>
            </div>
          </article>
        </div>

        <div v-if="verdict.sameNameUnlinked.length" class="same-name-box" data-testid="same-name-notice">
          <h4>新浏览器同名实测（默认独立，不关联旧档）</h4>
          <article v-for="credential in verdict.sameNameUnlinked" :key="credential.id" class="source-card source-new">
            <div class="source-head">
              <span class="source-title">{{ credential.id }} · {{ credential.resourceName }}</span>
              <span class="status-tag warn">未关联</span>
            </div>
            <div class="source-value">实测 {{ credential.bytes }} B<span class="source-provenance">{{ credential.capturedAt }}</span></div>
            <p class="source-reason">该同名资源的新浏览器测量不会被默认为旧手录档案，也不会填入未完成的原确认。</p>
            <button class="btn primary" type="button" :data-testid="`create-review-${credential.id}`" @click="onCreateForCredential(credential.id)">
              为该实测新建复核申请
            </button>
          </article>
        </div>

        <p v-if="feedback" class="action-feedback" :class="feedback.ok ? 'ok-text' : 'err-text'" data-testid="review-action-feedback">{{ feedback.text }}</p>

        <footer class="modal-foot">
          <button class="btn ghost" type="button" @click="closeModal">关闭</button>
        </footer>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import {
  claimReview,
  confirmOriginalReview,
  createReviewForCredential,
  reapplyForArchive,
  refreshScenario,
  reopenReview,
  scenarioRef,
  tryApplyHandValue,
  verdictFor,
} from '@/api/scenario-service'
import type { ReviewVerdict } from '@/domain/migration'

const state = scenarioRef
const modalOpen = ref(false)
const selectedId = ref<string | null>(null)
const verdict = ref<ReviewVerdict | null>(null)
const feedback = ref<{ ok: boolean; text: string } | null>(null)

const selectedReview = computed(() => state.value.reviews.find((item) => item.id === selectedId.value) ?? null)

function statusClass(status: string): string {
  if (status === '已确认') return 'ok'
  if (status === '待认领') return 'muted'
  if (status === '受阻' || status === '已退回') return 'danger'
  return 'warn'
}

const bannerClass = computed(() => {
  if (!verdict.value) return ''
  if (verdict.value.headline === 'DIRECT_USE' || verdict.value.headline === 'ALREADY_CONFIRMED') return 'banner-ok'
  if (verdict.value.headline === 'NO_MEASURED') return 'banner-danger'
  return 'banner-wait'
})

function reload() {
  refreshScenario()
}

function openDetail(id: string) {
  selectedId.value = id
  feedback.value = null
  verdict.value = verdictFor(id)
  modalOpen.value = true
}

function closeModal() {
  modalOpen.value = false
}

function onClaim(id: string) {
  const result = claimReview(id)
  feedback.value = { ok: result.ok, text: result.message }
  if (result.ok) openDetail(id)
}

function onReopen(id: string) {
  const { result, verdict: nextVerdict } = reopenReview(id)
  selectedId.value = id
  verdict.value = nextVerdict ?? verdictFor(id)
  feedback.value = { ok: result.ok, text: result.message }
  modalOpen.value = true
}

function refreshVerdict() {
  if (selectedId.value) verdict.value = verdictFor(selectedId.value)
}

function onConfirm() {
  if (!selectedId.value) return
  const result = confirmOriginalReview(selectedId.value)
  feedback.value = { ok: result.ok, text: result.message }
  refreshVerdict()
  if (result.ok) {
    // 通知同页的性能基线工作台表格重新读取基线行。
    window.dispatchEvent(new CustomEvent('perf-desk:entries-changed', { detail: { module: 'baseline' } }))
  }
}

function onTryHand(reviewId: string, archiveId: string) {
  const result = tryApplyHandValue(reviewId, archiveId)
  feedback.value = { ok: false, text: result.message }
}

function onReapply(archiveId: string) {
  const result = reapplyForArchive(archiveId)
  feedback.value = { ok: result.ok, text: result.message }
  refreshVerdict()
}

function onCreateForCredential(credentialId: string) {
  const result = createReviewForCredential(credentialId)
  feedback.value = { ok: result.ok, text: result.message }
  if (result.ok && result.data) {
    selectedId.value = result.data.id
    refreshVerdict()
  }
}

function reapplicationExists(archiveId: string): boolean {
  return state.value.reviews.some((review) => review.sources.some((ref) => ref.sourceId === archiveId && ref.relation === 'reapplication'))
}

function reapplicationId(archiveId: string): string {
  return state.value.reviews.find((review) => review.sources.some((ref) => ref.sourceId === archiveId && ref.relation === 'reapplication'))?.id ?? ''
}
</script>

<style scoped>
.review-panel {
  background: #fff;
  border: 1px solid var(--border, #cfdbd5);
  border-radius: 12px;
  padding: 16px;
  margin: 16px 0;
}
.panel-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
.panel-head h3 { margin: 0 0 4px; font-size: 17px; color: #163e32; }
.panel-desc { margin: 0; font-size: 12.5px; color: var(--muted, #50665e); max-width: 720px; line-height: 1.6; }
.review-table { margin-top: 12px; }
.mono { font-family: 'IBM Plex Mono', monospace; font-size: 12.5px; white-space: nowrap; }
.sub-line { font-size: 11.5px; color: var(--muted, #50665e); margin-top: 2px; max-width: 260px; line-height: 1.5; }
.zero-value { color: #b42318; font-weight: 700; }
.status-tag { display: inline-block; border-radius: 999px; padding: 2px 10px; font-size: 12px; white-space: nowrap; }
.status-tag.ok { background: #dce9cc; color: #163e32; }
.status-tag.warn { background: #fdecc8; color: #8a5a00; }
.status-tag.danger { background: #fadcd9; color: #b42318; }
.status-tag.muted { background: #e6ede7; color: #344e40; }
.review-modal { width: min(860px, 100%); }
.modal-head { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; }
.modal-head h3 { margin: 0 0 6px; }
.verdict-banner { border-radius: 10px; padding: 14px 16px; margin: 14px 0; border: 1px solid; }
.verdict-banner p { margin: 6px 0 0; font-size: 13px; line-height: 1.7; }
.banner-ok { background: #eef6e8; border-color: #b9d6a3; color: #1d4d22; }
.banner-wait { background: #fdf6e7; border-color: #ecd29a; color: #7a4d00; }
.banner-danger { background: #fdecea; border-color: #f1b4ae; color: #8a1c12; }
.guidance-list { margin: 0 0 14px; padding-left: 20px; font-size: 13px; line-height: 1.8; color: #344e40; }
.source-list { display: flex; flex-direction: column; gap: 10px; }
.source-card { border: 1px solid var(--border, #cfdbd5); border-radius: 10px; padding: 12px 14px; background: #fafcf9; }
.source-measured { border-left: 4px solid #2f7d4f; }
.source-hand { border-left: 4px solid #b7791f; }
.source-new { border-left: 4px solid #1f6feb; }
.source-blocked { background: #fffaf0; }
.source-head { display: flex; justify-content: space-between; gap: 10px; align-items: center; flex-wrap: wrap; }
.source-title { font-weight: 700; font-size: 13.5px; color: #192e27; }
.source-value { font: 600 18px/1.5 'IBM Plex Mono', monospace; margin: 6px 0 2px; }
.source-provenance { font-family: 'PingFang SC', 'Microsoft YaHei', sans-serif; font-size: 12px; color: var(--muted, #50665e); font-weight: 400; margin-left: 10px; }
.source-reason { margin: 4px 0 10px; font-size: 12.5px; line-height: 1.7; color: #41564c; }
.source-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.same-name-box { margin-top: 14px; padding: 12px; border: 1px dashed #9ec5fe; border-radius: 10px; background: #f4f8ff; }
.same-name-box h4 { margin: 0 0 8px; font-size: 14px; color: #1c4ed8; }
.action-feedback { font-size: 13px; line-height: 1.7; margin: 12px 0 0; padding: 10px 12px; border-radius: 8px; background: #f8fafc; }
.ok-text { color: #15803d; }
.err-text { color: #b42318; }
.modal-foot { display: flex; justify-content: flex-end; margin-top: 14px; }
</style>
