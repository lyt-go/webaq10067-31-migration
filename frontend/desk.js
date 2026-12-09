// 生产图册页面逻辑：加载沿线剖面脚本，计量其真实传输字节，
// 并把实测凭证写入与性能剖析分析台共享的 localStorage 队列。
const CAPTURE_STORAGE_KEY = 'perf-profile-desk:atlas-captures'

const openButton = document.querySelector('#open')
const captureButton = document.querySelector('#capture')
const remeasureButton = document.querySelector('#remeasure')
const bytesLabel = document.querySelector('[data-testid="profile-transfer-bytes"]')
const kindBadge = document.querySelector('[data-testid="transfer-kind"]')
const metaLine = document.querySelector('#measure-meta')
const statusLine = document.querySelector('[data-testid="capture-status"]')

let lastMeasurement = null

function formatTime(date) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

async function sha256Hex(buffer) {
  try {
    const digest = await crypto.subtle.digest('SHA-256', buffer)
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('')
  } catch {
    return ''
  }
}

// 对 ./profile.js 做一次真实的网络读取，返回响应体字节数，
// 并用 Resource Timing 的 encodedBodySize 交叉核对。
async function measureProfileScript() {
  // 以图册文档地址为基准解析 /profile.js：开发态命中原始脚本中间件，
  // 生产构建态命中复制到 dist 根的同一份 579 B 原始产物。
  const url = new URL('./profile.js', document.baseURI || window.location.href)
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) throw new Error(`profile.js 响应异常：HTTP ${response.status}`)
  const buffer = await response.arrayBuffer()
  const bytes = buffer.byteLength
  const timingEntries = performance
    .getEntriesByType('resource')
    .filter((entry) => entry.name.includes('profile.js'))
  const timing = timingEntries[timingEntries.length - 1]
  return {
    resourceName: 'profile.js',
    resourcePath: '/profile.js',
    url: url.pathname,
    bytes,
    encodedBodySize: timing ? timing.encodedBodySize : null,
    transferSize: timing ? timing.transferSize : null,
    sha256: await sha256Hex(buffer),
    measuredAt: formatTime(new Date()),
    measurement: 'fetch-arrayBuffer+resource-timing',
  }
}

function renderMeasurement(measurement) {
  bytesLabel.textContent = String(measurement.bytes)
  const matched = measurement.encodedBodySize === null || measurement.encodedBodySize === measurement.bytes
  kindBadge.textContent = `真实响应体 ${measurement.bytes} B` + (matched ? ' · 与 Resource Timing 一致' : ` · timing=${measurement.encodedBodySize}`)
  kindBadge.className = 'badge'
  metaLine.textContent = `计量方式：${measurement.measurement}；SHA-256：${measurement.sha256 ? measurement.sha256.slice(0, 16) + '…' : '不可用'}。该数值来自浏览器对生产图册剖面脚本的真实传输，不是人工录入。`
  captureButton.disabled = false
  remeasureButton.disabled = false
}

function readCaptures() {
  try {
    const raw = window.localStorage.getItem(CAPTURE_STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeCapture(measurement, role) {
  const captures = readCaptures()
  const id = role === 'new-same-name'
    ? `CRED-NEW-${Date.now()}`
    : `CRED-ATLAS-${Date.now()}`
  const record = {
    id,
    captureRole: role, // primary-evidence | new-same-name
    kind: role === 'new-same-name' ? 'new-measurement' : 'measured',
    sourcePage: '/desk.html',
    capturedBy: '新浏览器·生产图册',
    verified: measurement.bytes === 579,
    ...measurement,
  }
  captures.push(record)
  window.localStorage.setItem(CAPTURE_STORAGE_KEY, JSON.stringify(captures))
  return record
}

function setStatus(text, ok) {
  statusLine.textContent = text
  statusLine.className = ok ? 'ok-text' : 'err-text'
}

openButton.addEventListener('click', async () => {
  openButton.disabled = true
  try {
    const { renderProfile } = await import('./profile.js')
    renderProfile(document.querySelector('#profile'))
    setStatus('剖面已渲染，正在计量 profile.js 的真实传输…', true)
    lastMeasurement = await measureProfileScript()
    renderMeasurement(lastMeasurement)
    setStatus(`已取得真实传输 ${lastMeasurement.bytes} B 的剖面脚本，可捕获为实测凭证。`, true)
  } catch (error) {
    setStatus(error instanceof Error ? error.message : '剖面加载或计量失败', false)
  } finally {
    openButton.disabled = false
  }
})

captureButton.addEventListener('click', () => {
  if (!lastMeasurement) return
  try {
    const record = writeCapture(lastMeasurement, 'primary-evidence')
    setStatus(`实测凭证 ${record.id}（${record.bytes} B）已写入共享队列，将同步到性能基线「待复核清单」。`, true)
  } catch (error) {
    setStatus(error instanceof Error ? error.message : '凭证写入失败', false)
  }
})

remeasureButton.addEventListener('click', async () => {
  remeasureButton.disabled = true
  try {
    const measurement = await measureProfileScript()
    lastMeasurement = measurement
    renderMeasurement(measurement)
    const record = writeCapture(measurement, 'new-same-name')
    setStatus(`新浏览器对同名资源 profile.js 测得 ${record.bytes} B，已登记为独立实测 ${record.id}：不会默认关联旧手录档案，也不会填入未完成的原确认。`, true)
  } catch (error) {
    setStatus(error instanceof Error ? error.message : '重新实测失败', false)
  } finally {
    remeasureButton.disabled = false
  }
})
