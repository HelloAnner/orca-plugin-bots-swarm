import { renderBotAvatarHtml } from './avatars.js'
import { buildDemoBundle } from './demo-data.js'
import {
  BOT_AVATAR_SIZE,
  RELATION_STYLES,
  buildBranchPath,
  buildEdgeGeometry,
  computeAutoLayout,
  computeSatelliteLayout,
  computeZonesAroundPositions,
  getAvatarRect,
  getNodeMetrics,
  hasAnyNodeOverlap
} from './layout.js'
import { createDefaultScene, normalizeScene, startDocumentSession } from './sync.js'

const hasOrca = typeof window !== 'undefined' && typeof window.orca !== 'undefined'

// ===== State =====
const state = {
  snapshot: null,
  liveSnapshot: null,
  layout: createDefaultScene(),
  liveLayout: createDefaultScene(),
  settings: {
    refreshIntervalSec: 8,
    enableRemoteSshProbe: true,
    defaultThemeMode: 'orca',
    showSettledWorkers: false
  },
  computerUse: { available: false, hasPermission: false, provider: null },
  demoMode: false,
  demoChats: {},
  themeMode: 'orca',
  viewStyle: 'card', // 'card' (Enterprise default) | 'avatar' (Compact token)
  avatarCache: {},
  showAutoZones: true,
  bootLoaded: false,
  spacePanning: false,

  tx: 40,
  ty: 40,
  scale: 1,

  selected: null, // { kind: 'bot'|'worker'|'subagent'|'edge', id: string }
  drawerTab: 'chat', // 'chat' | 'items' | 'config'
  selectedChatId: null,
  chatHistory: null,
  chatLoading: false,
  chatSending: false,
  chatPollTimer: null,

  botFiles: null,
  botFileTab: 'SOUL.md',
  botTools: null,
  botModelsData: null,

  edgePreview: null,
  edgePreviewEdgeId: null,
  edgeSending: false,

  needsModalBotKey: null,
  needsConfirmPending: null,

  createModalOpen: false,
  createAgentsData: null,
  createForm: {
    targetEnvironment: 'local',
    name: '',
    purpose: '',
    agent: 'antigravity',
    model: '',
    effort: '',
    hostBotName: ''
  },

  moreMenuOpen: false,
  drag: null,
  wire: null,
  docSession: null,
  saveTimer: null
}

// ===== DOM refs =====
const el = {
  viewport: document.getElementById('viewport'),
  world: document.getElementById('world'),
  groupsLayer: document.getElementById('groupsLayer'),
  edgesSvg: document.getElementById('edgesSvg'),
  nodesLayer: document.getElementById('nodesLayer'),
  edgeLabelsLayer: document.getElementById('edgeLabelsLayer'),
  metricPills: document.getElementById('metricPills'),
  btnToggleStyle: document.getElementById('btnToggleStyle'),
  styleToggleIcon: document.getElementById('styleToggleIcon'),
  styleToggleLabel: document.getElementById('styleToggleLabel'),
  drawer: document.getElementById('drawer'),
  toast: document.getElementById('toast'),
  emptyState: document.getElementById('emptyState'),
  emptyStateTitle: document.getElementById('emptyStateTitle'),
  emptyStateDesc: document.getElementById('emptyStateDesc'),
  emptyStateActions: document.getElementById('emptyStateActions'),
  zonesValueLabel: document.getElementById('zonesValueLabel'),
  needsModalBackdrop: document.getElementById('needsModalBackdrop'),
  needsModal: document.getElementById('needsModal'),
  createBotModalBackdrop: document.getElementById('createBotModalBackdrop'),
  createBotModal: document.getElementById('createBotModal'),
  morePopover: document.getElementById('morePopover'),
  btnMoreMenu: document.getElementById('btnMoreMenu'),
  themeValueLabel: document.getElementById('themeValueLabel'),
  demoMenuLabel: document.getElementById('demoMenuLabel'),
  importFileInput: document.getElementById('importFileInput')
}

// ===== Helpers =====
function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

let toastTimer = null
function showToast(msg, ms = 2600) {
  el.toast.textContent = msg
  el.toast.classList.add('is-visible')
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.toast.classList.remove('is-visible'), ms)
}

function fmtRelTime(ts) {
  if (!ts) return ''
  const diff = Math.max(0, Date.now() - ts)
  if (diff < 60_000) return '刚刚'
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)}m`
  if (diff < 86400_000) return `${Math.floor(diff / 3600_000)}h`
  return `${Math.floor(diff / 86400_000)}d`
}

function fmtClock(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function renderMarkdown(rawText) {
  const src = String(rawText ?? '')
  const blocks = []
  let idx = 0
  const placeholdered = src.replace(/```([\w-]*)\n([\s\S]*?)```/g, (_m, _lang, code) => {
    const token = `@@CODEBLOCK_${idx++}@@`
    blocks.push(`<pre><code>${esc(code.trimEnd())}</code></pre>`)
    return token
  })

  const lines = placeholdered.split(/\r?\n/)
  const htmlParts = []
  let inList = false

  const formatInline = (text) => {
    let out = esc(text)
    out = out.replace(/`([^`]+)`/g, '<code>$1</code>')
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    return out
  }

  for (const rawLine of lines) {
    const line = rawLine.trim()
    const codeMatch = line.match(/^@@CODEBLOCK_(\d+)@@$/)
    if (codeMatch) {
      if (inList) { htmlParts.push('</ul>'); inList = false }
      htmlParts.push(blocks[Number(codeMatch[1])])
      continue
    }
    if (!line) {
      if (inList) { htmlParts.push('</ul>'); inList = false }
      continue
    }
    if (line.startsWith('### ')) {
      if (inList) { htmlParts.push('</ul>'); inList = false }
      htmlParts.push(`<h4>${formatInline(line.slice(4))}</h4>`)
    } else if (line.startsWith('## ') || line.startsWith('# ')) {
      if (inList) { htmlParts.push('</ul>'); inList = false }
      htmlParts.push(`<h3>${formatInline(line.replace(/^#{1,2}\s+/, ''))}</h3>`)
    } else if (/^[-*•]\s+/.test(line)) {
      if (!inList) { htmlParts.push('<ul>'); inList = true }
      htmlParts.push(`<li>${formatInline(line.replace(/^[-*•]\s+/, ''))}</li>`)
    } else {
      if (inList) { htmlParts.push('</ul>'); inList = false }
      htmlParts.push(`<p>${formatInline(line)}</p>`)
    }
  }
  if (inList) htmlParts.push('</ul>')
  return htmlParts.join('') || '<p></p>'
}

function requestWorker(name, input) {
  if (!hasOrca || !window.orca.plugin) {
    return Promise.reject(new Error('standalone preview mode'))
  }
  return window.orca.plugin.request(name, input)
}

function applyTheme(mode) {
  state.themeMode = mode
  document.documentElement.setAttribute('data-theme', mode)
  const labels = { orca: '跟随 Orca', light: '浅色', dark: '深色' }
  if (el.themeValueLabel) el.themeValueLabel.textContent = labels[mode] || '跟随 Orca'
}

function setMoreMenu(open) {
  state.moreMenuOpen = open
  el.morePopover.classList.toggle('is-open', open)
}

function screenToWorld(clientX, clientY) {
  const rect = el.viewport.getBoundingClientRect()
  return {
    x: (clientX - rect.left - state.tx) / state.scale,
    y: (clientY - rect.top - state.ty) / state.scale
  }
}

let transformRaf = 0
function applyTransformNow() {
  transformRaf = 0
  el.world.style.transform = `translate3d(${state.tx.toFixed(1)}px, ${state.ty.toFixed(1)}px, 0) scale(${state.scale})`
  const dotSize = Math.max(10, Math.round(20 * state.scale))
  el.viewport.style.backgroundSize = `${dotSize}px ${dotSize}px`
  el.viewport.style.backgroundPosition = `${Math.round(state.tx)}px ${Math.round(state.ty)}px`
}

function updateTransform() {
  if (!transformRaf) {
    transformRaf = window.requestAnimationFrame(applyTransformNow)
  }
}

function zoomAroundPoint(clientX, clientY, factor) {
  const rect = el.viewport.getBoundingClientRect()
  const mx = clientX - rect.left
  const my = clientY - rect.top
  const nextScale = Math.min(2.2, Math.max(0.28, state.scale * factor))
  const ratio = nextScale / state.scale
  state.tx = mx - (mx - state.tx) * ratio
  state.ty = my - (my - state.ty) * ratio
  state.scale = nextScale
  updateTransform()
}

function persistLayoutDebounced() {
  if (state.demoMode) return
  state.layout.updatedAt = Date.now()
  if (state.docSession) {
    try { state.docSession.change(state.layout) } catch { /* read-only */ }
  }
  if (state.saveTimer) clearTimeout(state.saveTimer)
  state.saveTimer = setTimeout(() => {
    state.saveTimer = null
    if (hasOrca) {
      requestWorker('swarm.saveLayout', { layout: state.layout }).catch(() => {})
    }
  }, 240)
}

function ensureBotPositions(bots) {
  if (!bots || bots.length === 0) return
  const missing = bots.filter((b) => !state.layout.positions[b.key])
  const hasOverlap = hasAnyNodeOverlap(bots, state.layout.positions, state.viewStyle)
  if (missing.length === 0 && !hasOverlap) return
  const expandedHistorySet = new Set(state.layout.expandedHistoryBots || [])
  const { positions } = computeAutoLayout(
    bots,
    state.layout.nodeDomains,
    expandedHistorySet,
    state.settings.showSettledWorkers,
    state.viewStyle
  )
  if (hasOverlap) {
    state.layout.positions = positions
  } else {
    for (const b of missing) {
      if (positions[b.key]) state.layout.positions[b.key] = positions[b.key]
    }
  }
}

async function fetchMissingAvatars(bots) {
  if (!hasOrca || !bots || bots.length === 0) return
  const missing = Array.from(
    new Set(
      bots
        .map((b) => b.avatarKey || b.avatar)
        .filter((k) => k && !state.avatarCache[k])
    )
  )
  if (missing.length === 0) return
  try {
    const res = await requestWorker('swarm.getAvatars', { keys: missing })
    if (res?.avatars && Object.keys(res.avatars).length > 0) {
      Object.assign(state.avatarCache, res.avatars)
      renderCanvas()
      if (state.selected?.kind === 'bot') renderDrawer()
    }
  } catch {
    // Non-fatal fallback
  }
}

function findBot(key) {
  return (state.snapshot?.bots || []).find((b) => b.key === key) || null
}

function findWorker(id) {
  for (const b of state.snapshot?.bots || []) {
    const w = (b.workers || []).find((x) => x.id === id)
    if (w) return { worker: w, bot: b }
  }
  const ow = (state.snapshot?.orphanWorkers || []).find((x) => x.id === id)
  return ow ? { worker: ow, bot: null } : null
}

function findSubagent(id) {
  for (const b of state.snapshot?.bots || []) {
    const ds = (b.directSubagents || []).find((s) => s.id === id)
    if (ds) return { subagent: ds, worker: null, bot: b }
    for (const w of b.workers || []) {
      const s = (w.subagents || []).find((x) => x.id === id)
      if (s) return { subagent: s, worker: w, bot: b }
    }
  }
  return null
}

function buildMergedEdges() {
  const liveList = state.snapshot?.collabEdges || []
  const liveByPair = new Map()
  for (const le of liveList) liveByPair.set(`${le.source}->${le.target}`, le)

  const merged = []
  const consumedLive = new Set()

  for (const me of state.layout.manualEdges || []) {
    const liveMatch = liveByPair.get(`${me.source}->${me.target}`) || null
    const reverseLive = liveByPair.get(`${me.target}->${me.source}`) || null
    if (liveMatch) consumedLive.add(liveMatch.id)

    const liveActive = Boolean(liveMatch?.active || reverseLive?.active)
    const callPhase =
      liveMatch?.callPhase && liveMatch.callPhase !== 'idle'
        ? liveMatch.callPhase
        : reverseLive?.callPhase && reverseLive.callPhase !== 'idle'
          ? reverseLive.callPhase
          : 'idle'

    const relStyle = RELATION_STYLES[me.relation] || RELATION_STYLES.handoff
    merged.push({
      id: me.id,
      kind: 'manual',
      source: me.source,
      target: me.target,
      relation: me.relation || 'handoff',
      label: me.label || me.description?.slice(0, 22) || relStyle.label,
      description: me.description || me.label || '',
      style: me.style === 'bezier' ? 'bezier' : 'orthogonal',
      color: liveActive ? relStyle.activeColor : me.color || relStyle.idleColor,
      synced: Boolean(me.synced),
      syncedAt: me.syncedAt || null,
      syncStatus: me.syncStatus || (me.synced ? 'synced' : 'draft'),
      lastSyncSummary: me.lastSyncSummary || null,
      animated: Boolean(me.animated) || liveActive,
      callPhase,
      messages: [...(liveMatch?.messages || []), ...(reverseLive?.messages || [])].sort(
        (a, b) => (b.timestamp || 0) - (a.timestamp || 0)
      ),
      rawManual: me
    })
  }

  for (const le of liveList) {
    if (consumedLive.has(le.id)) continue
    const relStyle = RELATION_STYLES[le.relation] || RELATION_STYLES.sync
    merged.push({
      id: le.id,
      kind: 'live',
      source: le.source,
      target: le.target,
      relation: le.relation || 'sync',
      label: le.label,
      description: le.messages?.[0]?.bodyPreview || le.label,
      style: 'orthogonal',
      color: le.active ? relStyle.activeColor : relStyle.idleColor,
      synced: false,
      syncedAt: null,
      syncStatus: 'live',
      lastSyncSummary: null,
      animated: Boolean(le.active),
      callPhase: le.callPhase || (le.active ? 'calling' : 'idle'),
      messages: le.messages || [],
      rawManual: null
    })
  }

  return merged
}

function setViewStyle(nextStyle, options = {}) {
  const normalized = nextStyle === 'avatar' ? 'avatar' : 'card'
  state.viewStyle = normalized
  state.layout.viewStyle = normalized
  const bots = state.snapshot?.bots || []
  if (bots.length > 0 && !options.skipRelayout) {
    const expandedHistorySet = new Set(state.layout.expandedHistoryBots || [])
    const { positions } = computeAutoLayout(
      bots,
      state.layout.nodeDomains,
      expandedHistorySet,
      state.settings.showSettledWorkers,
      normalized
    )
    state.layout.positions = positions
  }
  if (!options.silent) {
    persistLayoutDebounced()
    showToast(normalized === 'card' ? '已切换为企业卡片风格' : '已切换为极简头像风格')
  }
  renderCanvas()
  if (!options.skipFit) fitToView()
}

// ===== Rendering =====
function renderToolbar() {
  const snap = state.snapshot
  const m = snap?.metrics || { totalBots: 0, conversingBots: 0, needsYouBots: 0, activeWorkers: 0 }

  el.metricPills.innerHTML = [
    `<span class="orca-stat-chip">${m.totalBots}</span>`,
    m.conversingBots > 0 || m.activeWorkers > 0
      ? `<span class="orca-stat-chip is-live"><span class="orca-dot"></span>${m.conversingBots + m.activeWorkers} 活跃</span>`
      : '',
    m.needsYouBots > 0
      ? `<span class="orca-stat-chip is-warn" id="pillJumpNeeds">⚠ ${m.needsYouBots} 待确认</span>`
      : ''
  ].join('')

  document.getElementById('pillJumpNeeds')?.addEventListener('click', () => {
    const target = (state.snapshot?.bots || []).find((b) => b.needsYouCount > 0)
    if (target) openNeedsYouModal(target.key)
  })

  if (el.styleToggleIcon && el.styleToggleLabel) {
    if (state.viewStyle === 'card') {
      el.styleToggleIcon.textContent = '◯'
      el.styleToggleLabel.textContent = '头像'
      el.btnToggleStyle.title = '当前：企业卡片风格 · 点击切换为极简头像风格'
    } else {
      el.styleToggleIcon.textContent = '⊞'
      el.styleToggleLabel.textContent = '卡片'
      el.btnToggleStyle.title = '当前：极简头像风格 · 点击切换为企业卡片风格'
    }
  }

  if (el.demoMenuLabel) {
    el.demoMenuLabel.textContent = state.demoMode ? '退出 Demo 预览' : '开启 Demo 预览'
  }
}

function renderCanvas() {
  renderToolbar()
  const snap = state.snapshot
  const bots = snap?.bots || []
  const isCardMode = state.viewStyle === 'card'
  el.viewport.classList.toggle('is-card-mode', isCardMode)

  if (!state.bootLoaded && bots.length === 0) {
    el.emptyState.classList.add('is-visible')
    if (el.emptyStateTitle) el.emptyStateTitle.textContent = '正在连接 Orca 运行时…'
    if (el.emptyStateDesc) el.emptyStateDesc.textContent = '正在同步本机与已配对主机的全部 Bot、子 Worker 与协作关系。'
    if (el.emptyStateActions) el.emptyStateActions.style.display = 'none'
  } else if (bots.length === 0) {
    el.emptyState.classList.add('is-visible')
    if (el.emptyStateTitle) el.emptyStateTitle.textContent = '尚未发现运行中的 Orca Bot'
    if (el.emptyStateDesc) el.emptyStateDesc.textContent = '点击右上角「＋ 新建」创建新的 Bot，或开启 Demo 预览体验全景拓扑。'
    if (el.emptyStateActions) el.emptyStateActions.style.display = 'flex'
  } else {
    el.emptyState.classList.remove('is-visible')
  }

  if (el.zonesValueLabel) el.zonesValueLabel.textContent = state.showAutoZones ? '开启' : '隐藏'

  ensureBotPositions(bots)
  const mergedEdges = buildMergedEdges()

  const linkedActiveBots = new Set()
  for (const e of mergedEdges) {
    if (e.animated && e.callPhase !== 'idle') {
      linkedActiveBots.add(e.source)
      linkedActiveBots.add(e.target)
    }
  }

  const expandedHistorySet = new Set(state.layout.expandedHistoryBots || [])
  const { workerPositions, subagentPositions, branchLinks, obstacles } = computeSatelliteLayout(
    bots,
    state.layout.positions,
    expandedHistorySet,
    state.settings.showSettledWorkers,
    state.viewStyle
  )

  // 1. Auto Host/Domain Zone Containers + Custom User Group Frames
  const autoZones = state.showAutoZones
    ? computeZonesAroundPositions(
        bots,
        state.layout.positions,
        state.layout.nodeDomains,
        expandedHistorySet,
        state.settings.showSettledWorkers,
        state.viewStyle
      )
    : []

  const autoZoneHtml = autoZones
    .map(
      (z) => `
      <div class="orca-auto-zone" style="left:${z.x}px;top:${z.y}px;width:${z.width}px;height:${z.height}px">
        <div class="orca-zone-badge">
          <span>${esc(z.title)}</span>
          <span class="orca-zone-count">${z.count}</span>
        </div>
      </div>`
    )
    .join('')

  const customGroupHtml = (state.layout.groups || [])
    .map(
      (g) => `
      <div class="orca-group-frame" data-group-id="${esc(g.id)}"
        style="left:${g.x}px;top:${g.y}px;width:${g.width}px;height:${g.height}px">
        <div class="orca-group-header" data-group-drag="${esc(g.id)}">
          <span data-group-rename="${esc(g.id)}">${esc(g.title)}</span>
          <button class="orca-group-del" data-group-del="${esc(g.id)}" title="删除分组">×</button>
        </div>
        <div class="orca-group-resize" data-group-resize="${esc(g.id)}"></div>
      </div>`
    )
    .join('')

  el.groupsLayer.innerHTML = `${autoZoneHtml}${customGroupHtml}`

  // 2. SVG Edges (Obstacle-aware Corridor Orthogonal Router)
  const svgParts = []
  const markerColors = new Set(['#a3a3a3', '#b5b5b5', '#171717', '#2563eb', '#0284c7', '#10b981', '#d97706'])
  for (const e of mergedEdges) markerColors.add(e.color)

  svgParts.push('<defs>')
  for (const col of markerColors) {
    const id = `arrow-${col.replace('#', '')}`
    svgParts.push(
      `<marker id="${id}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="${col}" /></marker>`
    )
  }
  svgParts.push('</defs>')

  for (const lnk of branchLinks) {
    svgParts.push(`<path class="orca-branch-path ${lnk.active ? 'is-active' : ''}" d="${buildBranchPath(lnk)}" />`)
  }

  const labelHtmlParts = []
  const pairCounts = new Map()
  const placedPills = []

  for (const edge of mergedEdges) {
    const sp = state.layout.positions[edge.source]
    const tp = state.layout.positions[edge.target]
    if (!sp || !tp) continue

    const undirKey = [edge.source, edge.target].sort().join('::')
    const pIdx = pairCounts.get(undirKey) || 0
    pairCounts.set(undirKey, pIdx + 1)

    const srcBotObj = findBot(edge.source)
    const srcHasVisibleWorkers = Boolean(
      srcBotObj &&
        (srcBotObj.workers || []).some(
          (w) => w.isActive || state.settings.showSettledWorkers || expandedHistorySet.has(srcBotObj.key)
        )
    )

    const geom = buildEdgeGeometry(
      edge.source,
      edge.target,
      sp,
      tp,
      edge.style,
      pIdx,
      obstacles,
      placedPills,
      srcHasVisibleWorkers,
      state.viewStyle
    )
    const isSelected = state.selected?.kind === 'edge' && state.selected.id === edge.id
    const markerId = `arrow-${edge.color.replace('#', '')}`

    svgParts.push(
      `<path class="orca-edge-hit" data-edge-id="${esc(edge.id)}" d="${geom.d}" fill="none" stroke="transparent" stroke-width="14" />`
    )
    svgParts.push(
      `<path class="orca-edge-path ${edge.animated ? 'is-animated' : ''} ${isSelected ? 'is-selected' : ''}" d="${geom.d}" stroke="${edge.color}" stroke-dasharray="${RELATION_STYLES[edge.relation]?.dash || '4 4'}" marker-end="url(#${markerId})" />`
    )

    if (edge.animated) {
      svgParts.push(
        `<circle r="3.4" fill="${edge.color}" opacity="0.95"><animateMotion dur="2s" repeatCount="indefinite" path="${geom.d}" /></circle>`
      )
      svgParts.push(
        `<circle r="7" fill="${edge.color}" opacity="0.2"><animateMotion dur="2s" repeatCount="indefinite" path="${geom.d}" /></circle>`
      )
    }

    const statusChip =
      edge.callPhase === 'calling'
        ? '<span class="orca-edge-tag calling">● 调用中</span>'
        : edge.callPhase === 'waiting'
          ? '<span class="orca-edge-tag waiting">● 等待回复</span>'
          : edge.callPhase === 'replied'
            ? '<span class="orca-edge-tag replied">✓ 刚回传</span>'
            : edge.kind === 'manual' && edge.syncStatus === 'modified'
              ? '<span class="orca-edge-tag modified">待同步</span>'
              : ''

    labelHtmlParts.push(`
      <div class="orca-edge-pill ${isSelected ? 'is-selected' : ''}"
        data-edge-id="${esc(edge.id)}"
        style="left:${Math.round(geom.midX)}px;top:${Math.round(geom.midY)}px">
        <span class="orca-edge-pill-text">${esc(edge.label)}</span>
        ${statusChip}
      </div>
    `)
  }

  if (state.wire) {
    const { x1, y1, x2, y2 } = state.wire
    const cx = (x1 + x2) / 2
    svgParts.push(
      `<path d="M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}" fill="none" stroke="#171717" stroke-width="1.6" stroke-dasharray="4 4" marker-end="url(#arrow-171717)" />`
    )
  }

  el.edgesSvg.innerHTML = svgParts.join('')
  el.edgeLabelsLayer.innerHTML = labelHtmlParts.join('')

  // 3. Render Bot Nodes (Enterprise Card OR Minimal Avatar Token) + Tree-Trunk Satellites
  const nodeParts = []

  for (const bot of bots) {
    const pos = state.layout.positions[bot.key] || { x: 100, y: 120 }
    const isSelected = state.selected?.kind === 'bot' && state.selected.id === bot.key
    const isConnectTarget = state.wire?.hoverTargetKey === bot.key
    const isLinked = linkedActiveBots.has(bot.key)

    const glowClass =
      bot.glow === 'conversing'
        ? 'glow-conversing'
        : bot.glow === 'needs-you'
          ? 'glow-needs-you'
          : bot.glow === 'waiting'
            ? 'glow-waiting'
            : isLinked
              ? 'glow-linked'
              : ''

    const totalWorkers = bot.activeWorkerCount + bot.settledWorkerCount
    const subText = state.layout.nodeDomains[bot.key] || bot.host

    if (isCardMode) {
      const cardStatusHtml =
        bot.statusKind === 'needs-you'
          ? `<button type="button" class="orca-card-badge needs" data-open-needs="${esc(bot.key)}" title="点击立即查看待确认问题并回复">待确认 ${bot.needsYouCount || 1}</button>`
          : bot.statusKind === 'working'
            ? '<span class="orca-card-badge live"><span class="orca-dot"></span>运行中</span>'
            : bot.statusKind === 'failed'
              ? '<span class="orca-card-badge fail">异常</span>'
              : bot.statusKind === 'waiting'
                ? '<span class="orca-card-badge wait">等待中</span>'
                : bot.paused
                  ? '<span class="orca-card-badge wait">已暂停</span>'
                  : ''

      const cardWorkerHtml =
        totalWorkers > 0
          ? `<button type="button" class="orca-card-worker-btn ${bot.activeWorkerCount > 0 ? 'is-active' : ''}" data-toggle-history="${esc(bot.key)}" title="展开/收起子 Worker (${bot.activeWorkerCount} 活跃 / ${bot.settledWorkerCount} 历史)">${bot.activeWorkerCount > 0 ? `${bot.activeWorkerCount}W` : `+${bot.settledWorkerCount}`}</button>`
          : `<span class="orca-card-agent">${esc(bot.agent || 'agent')}</span>`

      const descText = bot.specialty || bot.latestSnippet || '空闲待命'

      nodeParts.push(`
        <div class="orca-bot-card ${glowClass} ${bot.paused ? 'is-paused' : ''} ${isSelected ? 'is-selected' : ''} ${isConnectTarget ? 'is-connect-target' : ''}"
          data-bot-key="${esc(bot.key)}"
          style="left:${pos.x}px;top:${pos.y}px">
          <div class="orca-port orca-port-top" data-port-bot="${esc(bot.key)}" title="拖出连线建联"></div>
          <div class="orca-port orca-port-right" data-port-bot="${esc(bot.key)}" title="拖出连线建联"></div>
          <div class="orca-port orca-port-bottom" data-port-bot="${esc(bot.key)}" title="拖出连线建联"></div>
          <div class="orca-port orca-port-left" data-port-bot="${esc(bot.key)}" title="拖出连线建联"></div>
          <div class="orca-card-head">
            <div class="orca-card-avatar-wrap">${renderBotAvatarHtml(bot, 28, state.avatarCache)}</div>
            <div class="orca-card-title-col">
              <div class="orca-card-name" title="${esc(bot.name)}">${esc(bot.name)}</div>
              <div class="orca-card-desc" title="${esc(descText)}">${esc(descText)}</div>
            </div>
            ${cardStatusHtml}
          </div>
          <div class="orca-card-foot">
            <span class="orca-card-host">${esc(subText)}</span>
            <span class="orca-card-foot-right">${cardWorkerHtml}</span>
          </div>
        </div>
      `)
    } else {
      const cornerStatusHtml =
        bot.statusKind === 'needs-you'
          ? `<button type="button" class="orca-token-needs-btn" data-open-needs="${esc(bot.key)}" title="等待确认：点击直接查看问题并提交">${bot.needsYouCount || '!'}</button>`
          : bot.statusKind === 'working'
            ? '<span class="orca-token-live-dot" title="运行/对话中"></span>'
            : bot.statusKind === 'failed'
              ? '<span class="orca-token-fail-dot" title="异常">!</span>'
              : bot.statusKind === 'waiting'
                ? '<span class="orca-token-wait-dot" title="等待外部"></span>'
                : ''

      const workerCornerHtml =
        totalWorkers > 0
          ? `<button type="button" class="orca-token-worker-btn" data-toggle-history="${esc(bot.key)}" title="切换展开/折叠 Worker (${bot.activeWorkerCount} 活跃 / ${bot.settledWorkerCount} 历史)">${bot.activeWorkerCount > 0 ? `${bot.activeWorkerCount}W` : `+${bot.settledWorkerCount}`}</button>`
          : ''

      nodeParts.push(`
        <div class="orca-bot-token ${glowClass} ${bot.paused ? 'is-paused' : ''} ${isSelected ? 'is-selected' : ''} ${isConnectTarget ? 'is-connect-target' : ''}"
          data-bot-key="${esc(bot.key)}"
          style="left:${pos.x}px;top:${pos.y}px">
          <div class="orca-token-tip">
            <div style="font-weight:600;color:var(--fg)">${esc(bot.name)} <span class="orca-host-tag">${esc(bot.host)}</span></div>
            <div style="margin-top:2px;color:var(--muted-fg)">${esc(bot.specialty || bot.statusLabel)}</div>
          </div>
          <div class="orca-token-tile">
            <div class="orca-port orca-port-top" data-port-bot="${esc(bot.key)}" title="拖出连线建联"></div>
            <div class="orca-port orca-port-right" data-port-bot="${esc(bot.key)}" title="拖出连线建联"></div>
            <div class="orca-port orca-port-bottom" data-port-bot="${esc(bot.key)}" title="拖出连线建联"></div>
            <div class="orca-port orca-port-left" data-port-bot="${esc(bot.key)}" title="拖出连线建联"></div>
            ${renderBotAvatarHtml(bot, BOT_AVATAR_SIZE, state.avatarCache)}
            ${cornerStatusHtml}
            ${workerCornerHtml}
          </div>
          <div class="orca-token-label-wrap">
            <div class="orca-token-name">${esc(bot.name)}</div>
            <div class="orca-token-sub">${esc(subText)}${bot.statusKind === 'working' ? ' · 运行中' : bot.statusKind === 'needs-you' ? ' · 待确认' : ''}</div>
          </div>
        </div>
      `)
    }

    // Left-Aligned Tree-Trunk Worker Chips
    for (const w of bot.workers || []) {
      const wp = workerPositions[w.id]
      if (!wp) continue
      const wSel = state.selected?.kind === 'worker' && state.selected.id === w.id
      const dotCol =
        w.state === 'working'
          ? 'var(--sig-live)'
          : w.state === 'blocked' || w.state === 'waiting'
            ? '#f59e0b'
            : w.state === 'failed'
              ? 'var(--sig-danger)'
              : 'var(--faint-fg)'
      nodeParts.push(`
        <div class="orca-worker-chip ${w.isActive ? 'is-active' : ''} ${wSel ? 'is-selected' : ''}"
          data-worker-id="${esc(w.id)}"
          style="left:${wp.x}px;top:${wp.y}px"
          title="Worker (${esc(w.agent)}): ${esc(w.title)}">
          <span class="orca-worker-chip-dot" style="background:${dotCol}"></span>
          <span class="orca-worker-chip-title">${esc(w.title)}</span>
        </div>
      `)

      for (const sub of w.subagents || []) {
        const spSub = subagentPositions[sub.id]
        if (!spSub) continue
        const sSel = state.selected?.kind === 'subagent' && state.selected.id === sub.id
        nodeParts.push(`
          <div class="orca-subagent-pill ${sub.status === 'working' ? 'is-working' : ''} ${sSel ? 'is-selected' : ''}"
            data-subagent-id="${esc(sub.id)}"
            style="left:${spSub.x}px;top:${spSub.y}px"
            title="Subagent: ${esc(sub.role)}">
            <span class="orca-subagent-dot"></span>
            <span class="orca-subagent-name">${esc(sub.role)}</span>
          </div>
        `)
      }
    }

    for (const sub of bot.directSubagents || []) {
      const spSub = subagentPositions[sub.id]
      if (!spSub) continue
      const sSel = state.selected?.kind === 'subagent' && state.selected.id === sub.id
      nodeParts.push(`
        <div class="orca-subagent-pill ${sub.status === 'working' ? 'is-working' : ''} ${sSel ? 'is-selected' : ''}"
          data-subagent-id="${esc(sub.id)}"
          style="left:${spSub.x}px;top:${spSub.y}px">
          <span class="orca-subagent-dot"></span>
          <span class="orca-subagent-name">${esc(sub.role)}</span>
        </div>
      `)
    }
  }

  el.nodesLayer.innerHTML = nodeParts.join('')
  bindCanvasEvents()
  applyTransformNow()
}

function fitToView() {
  const bots = state.snapshot?.bots || []
  if (bots.length === 0) return
  const m = getNodeMetrics(state.viewStyle)
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const b of bots) {
    const p = state.layout.positions[b.key]
    if (!p) continue
    minX = Math.min(minX, p.x - m.padX)
    minY = Math.min(minY, p.y - m.padTop)
    maxX = Math.max(maxX, p.x + m.nodeW + m.padX)
    maxY = Math.max(maxY, p.y + m.nodeH + (b.activeWorkerCount > 0 ? 84 : 24))
  }
  if (!Number.isFinite(minX)) return
  const rect = el.viewport.getBoundingClientRect()
  const drawerOffset = state.selected ? 438 : 0
  const availW = Math.max(320, rect.width - drawerOffset - 88)
  const availH = Math.max(240, rect.height - 118)
  const bw = Math.max(220, maxX - minX)
  const bh = Math.max(180, maxY - minY)
  const scale = Math.min(1.08, Math.max(0.36, Math.min(availW / bw, availH / bh)))
  state.scale = scale
  state.tx = Math.round((rect.width - drawerOffset - bw * scale) / 2 - minX * scale)
  state.ty = Math.round((rect.height - bh * scale) / 2 - minY * scale + 16)
  applyTransformNow()
}

// ===== Floating Right Complete Orca Chat & Inspector Sheet =====
function stopChatPolling() {
  if (state.chatPollTimer) {
    clearInterval(state.chatPollTimer)
    state.chatPollTimer = null
  }
}

async function loadBotChatHistory(bot, chatId, silent = false) {
  if (!bot || !chatId) return
  if (!silent) {
    state.chatLoading = true
    renderDrawer()
  }

  if (state.demoMode && state.demoChats[chatId]) {
    state.chatHistory = state.demoChats[chatId]
    state.chatLoading = false
    renderDrawer()
    scrollChatBottom()
    return
  }

  if (!hasOrca) {
    const c = bot.chats?.find((x) => x.id === chatId)
    state.chatHistory = {
      ok: true,
      chatId,
      agent: bot.agent,
      turnState: bot.statusKind === 'working' ? 'working' : 'done',
      entries: [
        ...(c?.lastAsked ? [{ kind: 'message', role: 'user', text: c.lastAsked }] : []),
        ...(c?.lastSaid ? [{ kind: 'message', role: 'assistant', text: c.lastSaid }] : [])
      ]
    }
    state.chatLoading = false
    renderDrawer()
    return
  }

  try {
    const res = await requestWorker('swarm.readChat', { chatId, environment: bot.environment, limit: 30 })
    if (state.selected?.kind === 'bot' && state.selected.id === bot.key && state.selectedChatId === chatId) {
      state.chatHistory = res
      state.chatLoading = false
      renderDrawer()
      if (!silent) scrollChatBottom()
    }
  } catch (err) {
    state.chatLoading = false
    state.chatHistory = { ok: false, chatId, agent: bot.agent, turnState: 'unknown', entries: [], error: String(err) }
    renderDrawer()
  }
}

function scrollChatBottom() {
  requestAnimationFrame(() => {
    const body = document.getElementById('drawerScrollBody')
    if (body && state.selected?.kind === 'bot' && state.drawerTab === 'chat') {
      body.scrollTop = body.scrollHeight
    }
  })
}

async function loadBotConfigData(bot) {
  state.botFiles = null
  state.botTools = null
  state.botModelsData = null
  if (!hasOrca) {
    state.botFiles = {
      ok: true,
      editable: bot.isLocal,
      soulContent: bot.soulPreview || `# ${bot.name}\n\n${bot.specialty || ''}`,
      memoryContent: '- 已同步协作记忆。'
    }
    state.botTools = { ok: true, agent: bot.agent, own: [], inherited: [] }
    state.botModelsData = {
      ok: true,
      selectedAgent: bot.agent,
      agents: [{ id: bot.agent, name: bot.agent, isDefault: true }],
      models: [
        {
          id: 'gemini-4-neon',
          label: 'Gemini 4 Neon',
          isDefault: true,
          efforts: [
            { value: 'low', label: 'Low' },
            { value: 'medium', label: 'Medium' },
            { value: 'high', label: 'High' },
            { value: 'xhigh', label: 'Extra' }
          ],
          defaultEffort: 'xhigh'
        }
      ]
    }
    renderDrawer()
    return
  }

  const [files, tools, models] = await Promise.all([
    requestWorker('swarm.readBotFiles', { botPath: bot.path, isLocal: bot.isLocal, soulFallback: bot.soulPreview }).catch(() => null),
    requestWorker('swarm.listBotTools', { botName: bot.name, environment: bot.environment }).catch(() => null),
    requestWorker('swarm.listAgentsAndModels', { environment: bot.environment, agent: bot.agent }).catch(() => null)
  ])
  if (state.selected?.kind === 'bot' && state.selected.id === bot.key) {
    state.botFiles = files
    state.botTools = tools
    state.botModelsData = models
    renderDrawer()
  }
}

async function loadEdgeHandshakePreview(edge) {
  const srcBot = findBot(edge.source)
  const dstBot = findBot(edge.target)
  if (!srcBot || !dstBot) return

  const payload = {
    edgeId: edge.id,
    source: { key: srcBot.key, name: srcBot.name, host: srcBot.host, environment: srcBot.environment, isLocal: srcBot.isLocal },
    target: { key: dstBot.key, name: dstBot.name, host: dstBot.host, environment: dstBot.environment, isLocal: dstBot.isLocal },
    relation: edge.relation,
    label: edge.label,
    description: edge.description || edge.label
  }

  if (!hasOrca) {
    const onSrc = srcBot.isLocal ? null : srcBot.environment
    const onDst = dstBot.isLocal ? null : dstBot.environment
    const sendType = edge.relation === 'question' || edge.relation === 'review' ? 'question' : 'handoff'
    const crossFlag = dstBot.environment !== srcBot.environment && !dstBot.isLocal ? ` --on ${dstBot.environment}` : ''
    state.edgePreview = {
      ok: true,
      caller: {
        side: 'caller',
        botName: srcBot.name,
        host: srcBot.host,
        environment: srcBot.environment,
        onServer: onSrc,
        subject: `[Bots Swarm 建联] 已建立至 ${dstBot.name} 的协作连线`,
        body: `主人在 Bots Swarm 白板中为你建立了面向「${dstBot.name}」（主机：${dstBot.host}）的正式协作关系：\n- 协作说明：${payload.description}\n- 推荐调用命令：\n  orca orchestration send${crossFlag} --to "bot:${dstBot.name}" --type ${sendType} --subject "<主题>" --body "<需求>"\n请记录到长期记忆 MEMORY.md。`
      },
      callee: {
        side: 'callee',
        botName: dstBot.name,
        host: dstBot.host,
        environment: dstBot.environment,
        onServer: onDst,
        subject: `[Bots Swarm 建联] ${srcBot.name} 已将你设为协作被调用方`,
        body: `主人在 Bots Swarm 白板中将你设为「${srcBot.name}」（主机：${srcBot.host}）的协作被调用方：\n- 协作职责：${payload.description}\n收到来自对方的 question / handoff 请求时请按职责配合并及时通过 orca orchestration reply 回传结果。`
      }
    }
    state.edgePreviewEdgeId = edge.id
    renderDrawer()
    return
  }

  try {
    const res = await requestWorker('swarm.previewEdgeHandshake', payload)
    state.edgePreview = res
    state.edgePreviewEdgeId = edge.id
    renderDrawer()
  } catch { /* ignore */ }
}

function selectEntity(kind, id, initialTab) {
  stopChatPolling()
  setMoreMenu(false)
  state.selected = kind ? { kind, id } : null

  if (kind === 'bot') {
    const bot = findBot(id)
    state.drawerTab = initialTab || 'chat'
    const homeChat = bot?.chats?.find((c) => c.home) || bot?.chats?.[0] || null
    state.selectedChatId = homeChat?.id || null
    state.chatHistory = null
    renderCanvas()
    renderDrawer()
    if (bot && state.selectedChatId && state.drawerTab === 'chat') {
      void loadBotChatHistory(bot, state.selectedChatId)
    }
    if (bot && state.drawerTab === 'config') {
      void loadBotConfigData(bot)
    }
  } else if (kind === 'edge') {
    state.edgePreview = null
    state.edgePreviewEdgeId = null
    renderCanvas()
    renderDrawer()
    const edge = buildMergedEdges().find((e) => e.id === id)
    if (edge && edge.kind === 'manual') void loadEdgeHandshakePreview(edge)
  } else {
    renderCanvas()
    renderDrawer()
  }
}

function renderInlineNeedsCard(bot, item, prefix = 'inline') {
  const optsHtml = (item.questionOptions || [])
    .map((opt, idx) => {
      const displayLabel = opt.recommended ? opt.label.replace(/\s*\(recommended\)\s*$/i, '').trim() : opt.label
      return `
      <button type="button" class="orca-needs-opt-btn ${opt.recommended ? 'is-rec' : ''}"
        data-needs-choose="${prefix}:${esc(item.uid)}:${idx}">
        <span>${esc(displayLabel)}</span>
        ${opt.recommended ? '<span class="orca-rec-pill">Recommended</span>' : ''}
      </button>`
    })
    .join('')

  return `
    <div class="orca-needs-card" data-needs-item="${esc(item.uid)}">
      <div class="orca-needs-badge">⚠ Needs you · #${item.number} ${esc(item.title)}</div>
      ${item.commentText ? `<div class="orca-needs-comment">${esc(item.commentText)}</div>` : ''}
      <div class="orca-needs-ask">${esc(item.questionText || item.doneMeans || '请确认下一步操作')}</div>
      ${optsHtml ? `<div class="orca-needs-options">${optsHtml}</div>` : ''}
      <div class="orca-needs-custom-row">
        <input type="text" class="orca-input" id="needsCustom_${prefix}_${esc(item.uid)}" placeholder="或输入自定义回复…" />
        <button type="button" class="orca-btn primary" data-needs-custom-submit="${prefix}:${esc(item.uid)}">提交</button>
      </div>
    </div>
  `
}

function renderBotDrawer(bot) {
  const chats = bot.chats || []
  const needsItems = (bot.items || []).filter((i) => i.status === 'needs-you')

  const chatSelectHtml =
    chats.length > 0
      ? `<select class="orca-chat-select" id="drawerChatSelect">${chats
          .map(
            (c) =>
              `<option value="${esc(c.id)}" ${c.id === state.selectedChatId ? 'selected' : ''}>${esc(c.title)}${c.home && c.title !== 'Home' ? ' (Home)' : ''}</option>`
          )
          .join('')}</select>`
      : ''

  let bodyHtml = ''
  let composerHtml = ''

  if (state.drawerTab === 'chat') {
    const pinnedNeeds = needsItems.map((it) => renderInlineNeedsCard(bot, it, 'drawer')).join('')
    let transcriptHtml = ''

    if (state.chatLoading && !state.chatHistory) {
      transcriptHtml = '<div class="orca-muted" style="text-align:center;padding:24px 0">正在读取对话历史…</div>'
    } else if (!state.selectedChatId) {
      transcriptHtml = '<div class="orca-muted" style="text-align:center;padding:24px 0">该 Bot 尚无活跃对话，可点击右上角在 Orca 中打开。</div>'
    } else if (state.chatHistory && !state.chatHistory.ok) {
      transcriptHtml = `<div class="orca-muted" style="padding:12px">暂时无法加载对话（${esc(state.chatHistory.error || '未知错误')}）</div>`
    } else {
      const entries = state.chatHistory?.entries || []
      const parts = []
      let pendingTools = []
      const flushTools = () => {
        if (pendingTools.length === 0) return
        parts.push(
          `<div class="orca-tool-pills">${pendingTools
            .slice(-6)
            .map((t) => `<span class="orca-tool-pill">${t.state === 'running' ? '◌' : '✓'} ${esc(t.name || 'tool')}</span>`)
            .join('')}</div>`
        )
        pendingTools = []
      }
      for (const entry of entries) {
        if (entry.kind === 'tool') { pendingTools.push(entry); continue }
        flushTools()
        if (entry.kind === 'message') {
          if (entry.role === 'user') parts.push(`<div class="orca-msg-user">${esc(entry.text || '')}</div>`)
          else parts.push(`<div class="orca-msg-assistant">${renderMarkdown(entry.text || '')}</div>`)
        }
      }
      flushTools()
      if (state.chatHistory?.turnState === 'working' || state.chatSending) {
        parts.push(`<div class="orca-chat-thinking"><span class="orca-dot"></span>${esc(bot.name)} 正在回复…</div>`)
      }
      transcriptHtml =
        parts.length > 0
          ? `<div class="orca-chat-messages">${parts.join('')}</div>`
          : '<div class="orca-muted" style="text-align:center;padding:24px 0">暂无对话消息，在下方输入开始对话。</div>'
    }

    bodyHtml = `${pinnedNeeds}${transcriptHtml}`
    composerHtml = `
      <div class="orca-chat-composer">
        <div class="orca-composer-box">
          <textarea id="chatComposerInput" class="orca-composer-input" rows="1" placeholder="给 ${esc(bot.name)} 发消息…" ${!state.selectedChatId ? 'disabled' : ''}></textarea>
          <button type="button" class="orca-btn primary" id="btnSendChat" style="height:26px;padding:0 9px" ${!state.selectedChatId || state.chatSending ? 'disabled' : ''}>发送</button>
        </div>
        <div class="orca-composer-hint">
          <span>Enter 发送 · Shift+Enter 换行</span>
          <span>orca agent send</span>
        </div>
      </div>`
  } else if (state.drawerTab === 'items') {
    const itemsHtml =
      (bot.items || []).length > 0
        ? bot.items
            .map(
              (it) => `
          <div class="orca-timeline-item">
            <div class="orca-timeline-head">
              <span>#${it.number} ${esc(it.title)}</span>
              <span class="orca-edge-tag ${it.status === 'needs-you' ? 'waiting' : it.status === 'done' ? 'synced' : ''}">${esc(it.status)}</span>
            </div>
            ${it.waitText ? `<div class="orca-timeline-body">等待：${esc(it.waitText)}</div>` : ''}
            ${it.doneMeans ? `<div class="orca-timeline-body">${esc(it.doneMeans)}</div>` : ''}
          </div>`
            )
            .join('')
        : '<div class="orca-muted">暂无进行中的事项</div>'

    const workersHtml =
      (bot.workers || []).length > 0
        ? bot.workers
            .map(
              (w) => `
          <div class="orca-timeline-item" style="cursor:pointer" data-jump-worker="${esc(w.id)}">
            <div class="orca-timeline-head">
              <span>${w.isActive ? '● ' : ''}${esc(w.title)}</span>
              <span class="orca-muted">${esc(w.agent)} · ${esc(w.state)}</span>
            </div>
            <div class="orca-timeline-body" style="font-family:var(--font-mono)">${esc(w.branch || w.dispatchId || '')}</div>
            ${
              (w.subagents || []).length > 0
                ? `<div class="orca-tool-pills" style="margin-top:4px">${w.subagents
                    .map((s) => `<span class="orca-tool-pill">↳ ${esc(s.role)}</span>`)
                    .join('')}</div>`
                : ''
            }
          </div>`
            )
            .join('')
        : '<div class="orca-muted">暂无裂变子 Worker</div>'

    const relatedEdges = buildMergedEdges().filter((e) => e.source === bot.key || e.target === bot.key)
    const edgesHtml =
      relatedEdges.length > 0
        ? relatedEdges
            .map((e) => {
              const other = findBot(e.source === bot.key ? e.target : e.source)
              const dir = e.source === bot.key ? '→' : '←'
              return `
                <div class="orca-timeline-item" style="cursor:pointer" data-jump-edge="${esc(e.id)}">
                  <div class="orca-timeline-head">
                    <span>${dir} ${esc(other?.name || 'Unknown')}</span>
                    <span class="orca-edge-tag ${e.synced ? 'synced' : ''}">${esc(e.label)}</span>
                  </div>
                </div>`
            })
            .join('')
        : '<div class="orca-muted">暂无连线（拖出头像锚点即可建联）</div>'

    bodyHtml = `
      <div class="orca-section"><div class="orca-section-title"><span>事项 (${bot.items.length})</span></div>${itemsHtml}</div>
      <div class="orca-section"><div class="orca-section-title"><span>子 Worker & Subagents (${bot.workers.length})</span></div>${workersHtml}</div>
      <div class="orca-section">
        <div class="orca-section-title">
          <span>协作连线 (${relatedEdges.length})</span>
          <button type="button" class="orca-btn" id="btnStartWireFromDrawer" style="height:22px;font-size:11px">＋ 连线</button>
        </div>
        ${edgesHtml}
      </div>`
  } else {
    const models = state.botModelsData?.models || []
    const modelOpts = models.map((m) => `<option value="${esc(m.id)}">${esc(m.label)} (${esc(m.id)})</option>`).join('')
    const efforts = models[0]?.efforts || [
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium' },
      { value: 'high', label: 'High' },
      { value: 'xhigh', label: 'Extra' }
    ]
    const effortOpts = efforts.map((ef) => `<option value="${esc(ef.value)}">${esc(ef.label)}</option>`).join('')
    const fileContent =
      state.botFileTab === 'SOUL.md'
        ? state.botFiles?.soulContent ?? bot.soulPreview ?? ''
        : state.botFiles?.memoryContent ?? ''
    const fileEditable = Boolean(state.botFiles?.editable)
    const ownTools = state.botTools?.own || []
    const inheritedTools = state.botTools?.inherited || []

    bodyHtml = `
      <div class="orca-section">
        <div class="orca-section-title">
          <span>模型与推理强度</span>
          <button type="button" class="orca-btn" id="btnOpenNativeSettings" style="height:22px;font-size:11px">原生设置</button>
        </div>
        <div class="orca-grid-2">
          <div class="orca-field">
            <label class="orca-label">Model</label>
            <select class="orca-select" id="cfgModelSelect"><option value="">保持默认</option>${modelOpts}</select>
          </div>
          <div class="orca-field">
            <label class="orca-label">Effort</label>
            <select class="orca-select" id="cfgEffortSelect"><option value="">保持默认</option>${effortOpts}</select>
          </div>
        </div>
        <div class="orca-row" style="justify-content:flex-end">
          <button type="button" class="orca-btn primary" id="btnSaveBotModel">保存配置</button>
        </div>
      </div>

      <div class="orca-section">
        <div class="orca-section-title">
          <span>人设与记忆</span>
          <div class="orca-segmented">
            <button type="button" class="orca-seg-btn ${state.botFileTab === 'SOUL.md' ? 'active' : ''}" data-file-tab="SOUL.md">SOUL.md</button>
            <button type="button" class="orca-seg-btn ${state.botFileTab === 'MEMORY.md' ? 'active' : ''}" data-file-tab="MEMORY.md">MEMORY.md</button>
          </div>
        </div>
        <textarea class="orca-textarea mono" id="cfgBotFileTextarea" ${fileEditable ? '' : 'readonly'}>${esc(fileContent)}</textarea>
        <div class="orca-row" style="justify-content:space-between">
          <span class="orca-muted">${fileEditable ? '本机 Bot 支持直接保存' : esc(state.botFiles?.reason || '远程只读预览')}</span>
          ${fileEditable ? `<button type="button" class="orca-btn primary" id="btnSaveBotFile">保存</button>` : ''}
        </div>
      </div>

      <div class="orca-section">
        <div class="orca-section-title"><span>MCP 工具 (${ownTools.length} 专属 · ${inheritedTools.length} 继承)</span></div>
        ${
          ownTools.length > 0
            ? ownTools
                .map(
                  (t) => `
              <div class="orca-row" style="justify-content:space-between;background:var(--card);padding:5px 8px;border-radius:7px;border:1px solid var(--border)">
                <span style="font-size:11.5px;font-weight:500">${esc(t.name)}</span>
                <button type="button" class="orca-btn danger" style="height:22px;font-size:10.5px" data-rm-tool="${esc(t.name)}">移除</button>
              </div>`
                )
                .join('')
            : '<div class="orca-muted">暂无专属 MCP 工具</div>'
        }
        <div class="orca-row">
          <input type="text" class="orca-input" id="cfgAddToolSource" placeholder="MCP URL 或启动命令" />
          <button type="button" class="orca-btn" id="btnAddBotTool">添加</button>
        </div>
      </div>

      <div class="orca-section">
        <div class="orca-section-title"><span>画布分组标签</span></div>
        <div class="orca-row">
          <input type="text" class="orca-input" id="cfgDomainInput" value="${esc(state.layout.nodeDomains[bot.key] || '')}" placeholder="留空则显示主机名 (${esc(bot.host)})" />
          <button type="button" class="orca-btn" id="btnSaveNodeMeta">保存</button>
        </div>
      </div>

      <div class="orca-section" style="border-color:var(--sig-danger-border);background:var(--sig-danger-bg)">
        <div class="orca-section-title" style="color:var(--sig-danger)"><span>删除 Bot</span></div>
        <div class="orca-muted">优先触发 Orca 原生确认弹窗执行安全删除，绝不绕过安全边界直改数据库。</div>
        <div class="orca-row" style="justify-content:flex-end">
          <button type="button" class="orca-btn danger" id="btnDeleteBot">删除「${esc(bot.name)}」</button>
        </div>
      </div>`
  }

  el.drawer.innerHTML = `
    <div class="orca-drawer-header">
      <div class="orca-drawer-top-row">
        <div class="orca-drawer-title-group">
          ${renderBotAvatarHtml(bot, 32, state.avatarCache)}
          <div style="min-width:0;flex:1">
            <div class="orca-drawer-title">${esc(bot.name)}</div>
            <div class="orca-drawer-sub">
              <span class="orca-host-tag">${esc(bot.host)}</span>
              <span>${esc(bot.statusLabel)}</span>
            </div>
          </div>
        </div>
        <div class="orca-row">
          <button type="button" class="orca-btn" id="btnFocusOrcaBot" title="在 Orca 原生窗口打开">↗ 打开</button>
          <button type="button" class="orca-btn ghost icon-only" id="btnCloseDrawer" title="收起 (Esc)">×</button>
        </div>
      </div>
      <div class="orca-drawer-controls-row">
        <div class="orca-segmented">
          <button type="button" class="orca-seg-btn ${state.drawerTab === 'chat' ? 'active' : ''}" data-drawer-tab="chat">对话</button>
          <button type="button" class="orca-seg-btn ${state.drawerTab === 'items' ? 'active' : ''}" data-drawer-tab="items">事项 & 裂变</button>
          <button type="button" class="orca-seg-btn ${state.drawerTab === 'config' ? 'active' : ''}" data-drawer-tab="config">配置</button>
        </div>
        ${state.drawerTab === 'chat' ? chatSelectHtml : ''}
      </div>
    </div>
    <div class="orca-drawer-body" id="drawerScrollBody">${bodyHtml}</div>
    ${composerHtml}
  `
  bindBotDrawerEvents(bot)
}

function renderEdgeDrawer(edge) {
  const srcBot = findBot(edge.source)
  const dstBot = findBot(edge.target)
  const isManual = edge.kind === 'manual'

  const syncBadge =
    edge.syncStatus === 'synced'
      ? `<span class="orca-edge-tag synced">✓ 已建联 ${edge.syncedAt ? `· ${fmtClock(edge.syncedAt)}` : ''}</span>`
      : edge.syncStatus === 'modified'
        ? '<span class="orca-edge-tag modified">已修改 · 建议重新同步</span>'
        : edge.kind === 'live'
          ? '<span class="orca-edge-tag calling">实时协作</span>'
          : '<span class="orca-edge-tag">草稿 · 尚未建联</span>'

  const previewHtml =
    isManual && state.edgePreview && state.edgePreviewEdgeId === edge.id
      ? `
      <div class="orca-section">
        <div class="orca-section-title"><span>双端建联消息预览</span></div>
        <div class="orca-preview-card">
          <div class="orca-preview-meta">
            <span>① 调用方：${esc(state.edgePreview.caller.botName)}</span>
            <span class="orca-muted">${esc(state.edgePreview.caller.host)}${state.edgePreview.caller.onServer ? ` (--on ${esc(state.edgePreview.caller.onServer)})` : ' (本机)'}</span>
          </div>
          <div class="orca-preview-body">${esc(state.edgePreview.caller.body)}</div>
        </div>
        <div class="orca-preview-card">
          <div class="orca-preview-meta">
            <span>② 被调用方：${esc(state.edgePreview.callee.botName)}</span>
            <span class="orca-muted">${esc(state.edgePreview.callee.host)}${state.edgePreview.callee.onServer ? ` (--on ${esc(state.edgePreview.callee.onServer)})` : ' (本机)'}</span>
          </div>
          <div class="orca-preview-body">${esc(state.edgePreview.callee.body)}</div>
        </div>
        <button type="button" class="orca-btn primary" id="btnConfirmHandshake" style="height:34px" ${state.edgeSending ? 'disabled' : ''}>
          ${state.edgeSending ? '正在通知双方 Bot…' : edge.synced ? '重新通知双方 Bot 同步' : '确认建联并通知双方 Bot'}
        </button>
      </div>`
      : ''

  const timelineHtml =
    (edge.messages || []).length > 0
      ? edge.messages
          .map(
            (m) => `
          <div class="orca-timeline-item">
            <div class="orca-timeline-head">
              <span>${esc(m.fromLabel)} → ${esc(m.toLabel)}</span>
              <span class="orca-muted">${esc(m.type)} ${m.timestamp ? `· ${fmtRelTime(m.timestamp)}` : ''}</span>
            </div>
            <div style="font-size:11.5px;font-weight:500">${esc(m.subject)}</div>
            ${m.bodyPreview ? `<div class="orca-timeline-body">${esc(m.bodyPreview)}</div>` : ''}
          </div>`
          )
          .join('')
      : '<div class="orca-muted">建联后，双方后续发生的 handoff / question / worker_done 调用将自动展示在此并触发流光动效。</div>'

  el.drawer.innerHTML = `
    <div class="orca-drawer-header">
      <div class="orca-drawer-top-row">
        <div>
          <div class="orca-drawer-title">${esc(srcBot?.name || edge.source)} → ${esc(dstBot?.name || edge.target)}</div>
          <div class="orca-drawer-sub">${syncBadge}</div>
        </div>
        <div class="orca-row">
          ${isManual ? '<button type="button" class="orca-btn" id="btnReverseEdge">⇄ 反向</button>' : ''}
          ${isManual ? '<button type="button" class="orca-btn danger" id="btnDeleteEdge">删除</button>' : ''}
          <button type="button" class="orca-btn ghost icon-only" id="btnCloseDrawer">×</button>
        </div>
      </div>
    </div>
    <div class="orca-drawer-body">
      ${
        isManual
          ? `
        <div class="orca-section">
          <div class="orca-section-title"><span>编辑协作关系</span></div>
          <div class="orca-grid-2">
            <div class="orca-field">
              <label class="orca-label">协作模式</label>
              <select class="orca-select" id="edgeRelSelect">
                <option value="dispatch" ${edge.relation === 'dispatch' ? 'selected' : ''}>Dispatch · 派发</option>
                <option value="handoff" ${edge.relation === 'handoff' ? 'selected' : ''}>Handoff · 交接</option>
                <option value="review" ${edge.relation === 'review' ? 'selected' : ''}>Review · 审查</option>
                <option value="question" ${edge.relation === 'question' ? 'selected' : ''}>Question · 咨询</option>
                <option value="sync" ${edge.relation === 'sync' ? 'selected' : ''}>Sync · 同步</option>
              </select>
            </div>
            <div class="orca-field">
              <label class="orca-label">连线路径</label>
              <select class="orca-select" id="edgeStyleSelect">
                <option value="orthogonal" ${edge.style === 'orthogonal' ? 'selected' : ''}>圆角直角折线 (推荐)</option>
                <option value="bezier" ${edge.style === 'bezier' ? 'selected' : ''}>柔和曲线</option>
              </select>
            </div>
          </div>
          <div class="orca-field">
            <label class="orca-label">线中点短标签</label>
            <input type="text" class="orca-input" id="edgeLabelInput" value="${esc(edge.label)}" />
          </div>
          <div class="orca-field">
            <label class="orca-label">协作触发条件与描述（写入建联通知）</label>
            <textarea class="orca-textarea" id="edgeDescInput">${esc(edge.description)}</textarea>
          </div>
          <div class="orca-row" style="justify-content:flex-end">
            <button type="button" class="orca-btn" id="btnRefreshEdgePreview">更新预览</button>
          </div>
        </div>
        ${previewHtml}
      `
          : `
        <div class="orca-section">
          <div class="orca-section-title"><span>实时观测协作</span></div>
          <div class="orca-muted">该连线由 Orca 实时协作消息自动识别，可一键固化为双端正式建联关系。</div>
          <button type="button" class="orca-btn primary" id="btnPromoteLiveEdge">固化为正式建联</button>
        </div>`
      }
      <div class="orca-section">
        <div class="orca-section-title"><span>协作往来时间线 (${edge.messages.length})</span></div>
        ${timelineHtml}
      </div>
    </div>
  `
  bindEdgeDrawerEvents(edge, srcBot, dstBot)
}

function renderWorkerDrawer(found) {
  const { worker: w, bot } = found
  el.drawer.innerHTML = `
    <div class="orca-drawer-header">
      <div class="orca-drawer-top-row">
        <div>
          <div class="orca-drawer-title">${esc(w.title)}</div>
          <div class="orca-drawer-sub">
            <span class="orca-worker-tag">${esc(w.agent)}</span>
            <span>${esc(w.state)}</span>
            ${bot ? `<span>· ${esc(bot.name)}</span>` : ''}
          </div>
        </div>
        <button type="button" class="orca-btn ghost icon-only" id="btnCloseDrawer">×</button>
      </div>
    </div>
    <div class="orca-drawer-body">
      <div class="orca-section">
        <div class="orca-section-title"><span>Worker 详情</span></div>
        <div class="orca-muted">Dispatch: <code style="font-family:var(--font-mono)">${esc(w.dispatchId || '-')}</code></div>
        <div class="orca-muted">Branch: <code style="font-family:var(--font-mono)">${esc(w.branch || '-')}</code></div>
        ${w.runObjective ? `<div class="orca-timeline-body">目标：${esc(w.runObjective)}</div>` : ''}
        ${w.note ? `<div class="orca-timeline-body">备注：${esc(w.note)}</div>` : ''}
        ${w.lastSummary ? `<div class="orca-timeline-body">摘要：${esc(w.lastSummary)}</div>` : ''}
        <div class="orca-row" style="margin-top:4px">
          ${w.workspaceId ? '<button type="button" class="orca-btn primary" id="btnFocusWorkerWs">聚焦工作区</button>' : ''}
          ${w.terminalId ? '<button type="button" class="orca-btn" id="btnFocusWorkerTerm">聚焦终端</button>' : ''}
        </div>
      </div>
      <div class="orca-section">
        <div class="orca-section-title"><span>裂变 Subagents (${w.subagents.length})</span></div>
        ${
          w.subagents.length > 0
            ? w.subagents
                .map(
                  (s) => `
              <div class="orca-timeline-item" style="cursor:pointer" data-jump-sub="${esc(s.id)}">
                <div class="orca-timeline-head"><span>${esc(s.role)}</span><span class="orca-muted">${esc(s.status)}</span></div>
                ${s.promptExcerpt ? `<div class="orca-timeline-body">${esc(s.promptExcerpt)}</div>` : ''}
              </div>`
                )
                .join('')
            : '<div class="orca-muted">暂无子 Agent</div>'
        }
      </div>
    </div>
  `
  document.getElementById('btnCloseDrawer')?.addEventListener('click', () => selectEntity(null, null))
  document.getElementById('btnFocusWorkerWs')?.addEventListener('click', async () => {
    const res = await requestWorker('swarm.focusTarget', { kind: 'workspace', workspaceId: w.workspaceId }).catch((e) => ({ message: String(e) }))
    showToast(res.message)
  })
  document.getElementById('btnFocusWorkerTerm')?.addEventListener('click', async () => {
    const res = await requestWorker('swarm.focusTarget', { kind: 'terminal', terminalId: w.terminalId }).catch((e) => ({ message: String(e) }))
    showToast(res.message)
  })
  el.drawer.querySelectorAll('[data-jump-sub]').forEach((n) => n.addEventListener('click', () => selectEntity('subagent', n.dataset.jumpSub)))
}

function renderSubagentDrawer(found) {
  const { subagent: s, worker, bot } = found
  el.drawer.innerHTML = `
    <div class="orca-drawer-header">
      <div class="orca-drawer-top-row">
        <div>
          <div class="orca-drawer-title">${esc(s.role)}</div>
          <div class="orca-drawer-sub"><span>Subagent · ${esc(s.typeName)}</span><span>${esc(s.status)}</span></div>
        </div>
        <button type="button" class="orca-btn ghost icon-only" id="btnCloseDrawer">×</button>
      </div>
    </div>
    <div class="orca-drawer-body">
      <div class="orca-section">
        <div class="orca-muted">来源：${esc(s.source)} · 主机：${esc(s.host)}</div>
        ${s.model ? `<div class="orca-muted">模型：${esc(s.model)}</div>` : ''}
        ${worker ? `<div class="orca-muted">父 Worker：${esc(worker.title)}</div>` : ''}
        ${bot ? `<div class="orca-muted">所属 Bot：${esc(bot.name)}</div>` : ''}
        ${s.promptExcerpt ? `<div class="orca-timeline-item"><div class="orca-timeline-body">${esc(s.promptExcerpt)}</div></div>` : ''}
      </div>
    </div>
  `
  document.getElementById('btnCloseDrawer')?.addEventListener('click', () => selectEntity(null, null))
}

function renderDrawer() {
  if (!state.selected) {
    el.drawer.classList.remove('is-open')
    return
  }
  el.drawer.classList.add('is-open')

  if (state.selected.kind === 'bot') {
    const bot = findBot(state.selected.id)
    if (!bot) return selectEntity(null, null)
    renderBotDrawer(bot)
  } else if (state.selected.kind === 'edge') {
    const edge = buildMergedEdges().find((e) => e.id === state.selected.id)
    if (!edge) return selectEntity(null, null)
    renderEdgeDrawer(edge)
  } else if (state.selected.kind === 'worker') {
    const found = findWorker(state.selected.id)
    if (!found) return selectEntity(null, null)
    renderWorkerDrawer(found)
  } else if (state.selected.kind === 'subagent') {
    const found = findSubagent(state.selected.id)
    if (!found) return selectEntity(null, null)
    renderSubagentDrawer(found)
  }
}

function bindBotDrawerEvents(bot) {
  document.getElementById('btnCloseDrawer')?.addEventListener('click', () => selectEntity(null, null))
  document.getElementById('btnFocusOrcaBot')?.addEventListener('click', async () => {
    const cid = state.selectedChatId || bot.chats?.[0]?.id
    if (!cid) return showToast('该 Bot 暂无可打开的对话')
    if (!hasOrca) return showToast(`预览模式：将在 Orca 中打开 ${bot.name}`)
    const res = await requestWorker('swarm.focusTarget', { kind: 'bot-chat', botName: bot.name, chatId: cid, environment: bot.environment }).catch((e) => ({ message: String(e) }))
    showToast(res.message)
  })

  el.drawer.querySelectorAll('[data-drawer-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.drawerTab = btn.dataset.drawerTab
      renderDrawer()
      if (state.drawerTab === 'chat' && state.selectedChatId) void loadBotChatHistory(bot, state.selectedChatId)
      else if (state.drawerTab === 'config') void loadBotConfigData(bot)
    })
  })

  document.getElementById('drawerChatSelect')?.addEventListener('change', (e) => {
    state.selectedChatId = e.target.value
    state.chatHistory = null
    void loadBotChatHistory(bot, state.selectedChatId)
  })

  el.drawer.querySelectorAll('[data-needs-choose]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [, uid, idxStr] = btn.dataset.needsChoose.split(':')
      const item = (bot.items || []).find((i) => i.uid === uid)
      const opt = item?.questionOptions?.[Number(idxStr)]
      if (item && opt) void executeNeedsYouAnswer(bot, item, opt.value)
    })
  })

  el.drawer.querySelectorAll('[data-needs-custom-submit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [prefix, uid] = btn.dataset.needsCustomSubmit.split(':')
      const item = (bot.items || []).find((i) => i.uid === uid)
      const inp = document.getElementById(`needsCustom_${prefix}_${uid}`)
      if (item && inp?.value.trim()) void executeNeedsYouAnswer(bot, item, inp.value.trim())
    })
  })

  const composer = document.getElementById('chatComposerInput')
  const sendBtn = document.getElementById('btnSendChat')
  const doSendChat = async () => {
    const text = (composer?.value || '').trim()
    if (!text || !state.selectedChatId || state.chatSending) return
    composer.value = ''
    state.chatSending = true
    if (!state.chatHistory) {
      state.chatHistory = { ok: true, chatId: state.selectedChatId, agent: bot.agent, turnState: 'working', entries: [] }
    }
    state.chatHistory.entries = [...(state.chatHistory.entries || []), { kind: 'message', role: 'user', text }]
    state.chatHistory.turnState = 'working'
    renderDrawer()
    scrollChatBottom()

    if (state.demoMode || !hasOrca) {
      setTimeout(() => {
        state.chatSending = false
        state.chatHistory.turnState = 'done'
        state.chatHistory.entries.push({
          kind: 'message',
          role: 'assistant',
          text: `收到：「${text}」。在真实 Orca 环境中会通过 \`orca agent send\` 直接送达 **${bot.name}** 并点亮头像光晕。`
        })
        renderDrawer()
        scrollChatBottom()
      }, 550)
      return
    }

    try {
      const res = await requestWorker('swarm.sendChat', { chatId: state.selectedChatId, environment: bot.environment, text })
      state.chatSending = false
      if (!res.ok) showToast(res.message)
      else {
        stopChatPolling()
        let ticks = 0
        state.chatPollTimer = setInterval(() => {
          ticks++
          if (ticks > 15 || state.selected?.id !== bot.key) return stopChatPolling()
          void loadBotChatHistory(bot, state.selectedChatId, true)
        }, 2000)
      }
      renderDrawer()
    } catch (err) {
      state.chatSending = false
      showToast(`发送失败：${String(err)}`)
      renderDrawer()
    }
  }
  sendBtn?.addEventListener('click', doSendChat)
  composer?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void doSendChat() }
  })

  el.drawer.querySelectorAll('[data-jump-worker]').forEach((n) => n.addEventListener('click', () => selectEntity('worker', n.dataset.jumpWorker)))
  el.drawer.querySelectorAll('[data-jump-edge]').forEach((n) => n.addEventListener('click', () => selectEntity('edge', n.dataset.jumpEdge)))

  document.getElementById('btnStartWireFromDrawer')?.addEventListener('click', () => {
    const av = getAvatarRect(state.layout.positions[bot.key] || { x: 100, y: 120 })
    state.wire = { sourceKey: bot.key, x1: av.x + av.w, y1: av.y + av.h / 2, x2: av.x + av.w + 50, y2: av.y + av.h / 2, hoverTargetKey: null }
    el.viewport.classList.add('is-connecting')
    showToast(`请点击或拖到目标 Bot 头像以建立来自「${bot.name}」的连线`)
    renderCanvas()
  })

  document.getElementById('btnOpenNativeSettings')?.addEventListener('click', async () => {
    if (!hasOrca) return showToast('预览模式：打开原生 Bot 设置')
    const res = await requestWorker('swarm.triggerNativeUi', { action: 'bot-settings', botName: bot.name, environment: bot.environment, chatId: bot.chats?.[0]?.id }).catch((e) => ({ message: String(e) }))
    showToast(res.message)
  })

  document.getElementById('btnSaveBotModel')?.addEventListener('click', async () => {
    const model = document.getElementById('cfgModelSelect')?.value || undefined
    const effort = document.getElementById('cfgEffortSelect')?.value || undefined
    if (!model && !effort) return showToast('请先选择模型或推理强度')
    if (!hasOrca) return showToast(`预览模式：orca bot set --bot "${bot.name}"`)
    const res = await requestWorker('swarm.updateBotConfig', { botName: bot.name, environment: bot.environment, model, effort }).catch((e) => ({ message: String(e) }))
    showToast(res.message)
  })

  el.drawer.querySelectorAll('[data-file-tab]').forEach((btn) => {
    btn.addEventListener('click', () => { state.botFileTab = btn.dataset.fileTab; renderDrawer() })
  })

  document.getElementById('btnSaveBotFile')?.addEventListener('click', async () => {
    const content = document.getElementById('cfgBotFileTextarea')?.value ?? ''
    if (!hasOrca) return showToast(`预览模式：已保存 ${state.botFileTab}`)
    const res = await requestWorker('swarm.saveBotFile', { botPath: bot.path, isLocal: bot.isLocal, file: state.botFileTab, content }).catch((e) => ({ ok: false, message: String(e) }))
    showToast(res.message)
    if (res.ok && state.botFiles) {
      if (state.botFileTab === 'SOUL.md') state.botFiles.soulContent = content
      else state.botFiles.memoryContent = content
    }
  })

  document.getElementById('btnAddBotTool')?.addEventListener('click', async () => {
    const source = document.getElementById('cfgAddToolSource')?.value?.trim() || ''
    if (!source) return showToast('请输入 MCP URL 或启动命令')
    if (!hasOrca) return showToast(`预览模式：orca bot tools add "${source}"`)
    const res = await requestWorker('swarm.mutateBotTool', { botName: bot.name, environment: bot.environment, action: 'add', source }).catch((e) => ({ ok: false, message: String(e) }))
    showToast(res.message)
    if (res.ok) void loadBotConfigData(bot)
  })

  el.drawer.querySelectorAll('[data-rm-tool]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const name = btn.dataset.rmTool
      if (!hasOrca) return showToast(`预览模式：移除 MCP 工具 ${name}`)
      const res = await requestWorker('swarm.mutateBotTool', { botName: bot.name, environment: bot.environment, action: 'remove', name }).catch((e) => ({ ok: false, message: String(e) }))
      showToast(res.message)
      if (res.ok) void loadBotConfigData(bot)
    })
  })

  document.getElementById('btnSaveNodeMeta')?.addEventListener('click', () => {
    const domain = document.getElementById('cfgDomainInput')?.value?.trim()
    if (domain) state.layout.nodeDomains[bot.key] = domain
    else delete state.layout.nodeDomains[bot.key]
    persistLayoutDebounced()
    renderCanvas()
    showToast('已更新画布分组标签')
  })

  document.getElementById('btnDeleteBot')?.addEventListener('click', async () => {
    if (!window.confirm(`确认要在 Orca 中删除「${bot.name}」吗？\n\n将优先拉起 Orca 原生确认弹窗执行安全删除。`)) return
    if (!hasOrca) return showToast(`预览模式：触发 Orca 原生删除「${bot.name}」`)
    const res = await requestWorker('swarm.triggerNativeUi', { action: 'delete-bot', botName: bot.name, environment: bot.environment, chatId: bot.chats?.[0]?.id }).catch((e) => ({ ok: false, message: String(e) }))
    showToast(res.message, 4200)
    if (res.needsPermission && window.confirm('尚未开启 Orca Computer Use 辅助权限，是否打开系统权限设置？')) {
      void requestWorker('swarm.triggerNativeUi', { action: 'open-permissions' })
    }
  })
}

function bindEdgeDrawerEvents(edge, srcBot, dstBot) {
  document.getElementById('btnCloseDrawer')?.addEventListener('click', () => selectEntity(null, null))
  const updateManualEdge = (patch, refreshPreview = false) => {
    const target = state.layout.manualEdges.find((e) => e.id === edge.id)
    if (!target) return
    Object.assign(target, patch)
    if (target.synced && (patch.description !== undefined || patch.label !== undefined || patch.relation !== undefined)) {
      target.syncStatus = 'modified'
    }
    persistLayoutDebounced()
    renderCanvas()
    if (refreshPreview) {
      const updated = buildMergedEdges().find((e) => e.id === edge.id)
      if (updated) void loadEdgeHandshakePreview(updated)
    }
  }

  document.getElementById('edgeRelSelect')?.addEventListener('change', (e) => updateManualEdge({ relation: e.target.value }, true))
  document.getElementById('edgeStyleSelect')?.addEventListener('change', (e) => updateManualEdge({ style: e.target.value }, false))
  document.getElementById('edgeLabelInput')?.addEventListener('input', (e) => updateManualEdge({ label: e.target.value }, false))
  document.getElementById('edgeDescInput')?.addEventListener('input', (e) => updateManualEdge({ description: e.target.value }, false))
  document.getElementById('btnRefreshEdgePreview')?.addEventListener('click', () => {
    const latest = buildMergedEdges().find((e) => e.id === edge.id)
    if (latest) void loadEdgeHandshakePreview(latest)
  })
  document.getElementById('btnReverseEdge')?.addEventListener('click', () => {
    const target = state.layout.manualEdges.find((e) => e.id === edge.id)
    if (!target) return
    ;[target.source, target.target] = [target.target, target.source]
    if (target.synced) target.syncStatus = 'modified'
    persistLayoutDebounced()
    renderCanvas()
    const latest = buildMergedEdges().find((e) => e.id === edge.id)
    if (latest) { renderDrawer(); void loadEdgeHandshakePreview(latest) }
  })
  document.getElementById('btnDeleteEdge')?.addEventListener('click', () => {
    state.layout.manualEdges = state.layout.manualEdges.filter((e) => e.id !== edge.id)
    persistLayoutDebounced()
    selectEntity(null, null)
    showToast('已删除连线')
  })
  document.getElementById('btnPromoteLiveEdge')?.addEventListener('click', () => {
    const newId = `manual:${Date.now()}`
    state.layout.manualEdges.push({
      id: newId,
      source: edge.source,
      target: edge.target,
      relation: edge.relation,
      label: edge.label,
      description: edge.description || edge.label,
      style: 'bezier',
      animated: false,
      createdAt: Date.now(),
      synced: false,
      syncedAt: null,
      syncStatus: 'draft'
    })
    persistLayoutDebounced()
    selectEntity('edge', newId)
  })
  document.getElementById('btnConfirmHandshake')?.addEventListener('click', async () => {
    if (!srcBot || !dstBot || state.edgeSending) return
    const labelVal = document.getElementById('edgeLabelInput')?.value?.trim() || edge.label
    const descVal = document.getElementById('edgeDescInput')?.value?.trim() || labelVal
    const relVal = document.getElementById('edgeRelSelect')?.value || edge.relation
    state.edgeSending = true
    renderDrawer()

    if (state.demoMode || !hasOrca) {
      setTimeout(() => {
        state.edgeSending = false
        const target = state.layout.manualEdges.find((e) => e.id === edge.id)
        if (target) {
          Object.assign(target, { label: labelVal, description: descVal, relation: relVal, synced: true, syncedAt: Date.now(), syncStatus: 'synced' })
        }
        renderCanvas()
        renderDrawer()
        showToast(`已向「${srcBot.name}」与「${dstBot.name}」双方发送建联通知`)
      }, 400)
      return
    }

    try {
      const res = await requestWorker('swarm.confirmEdgeHandshake', {
        edgeId: edge.id,
        source: { key: srcBot.key, name: srcBot.name, host: srcBot.host, environment: srcBot.environment, isLocal: srcBot.isLocal },
        target: { key: dstBot.key, name: dstBot.name, host: dstBot.host, environment: dstBot.environment, isLocal: dstBot.isLocal },
        relation: relVal,
        label: labelVal,
        description: descVal
      })
      state.edgeSending = false
      const target = state.layout.manualEdges.find((e) => e.id === edge.id)
      if (target) {
        Object.assign(target, {
          label: labelVal,
          description: descVal,
          relation: relVal,
          synced: res.ok,
          syncedAt: res.syncedAt,
          syncStatus: res.ok ? 'synced' : res.partial ? 'partial' : 'failed',
          lastSyncSummary: res.summary
        })
      }
      persistLayoutDebounced()
      showToast(res.summary, 3500)
      renderCanvas()
      renderDrawer()
    } catch (err) {
      state.edgeSending = false
      showToast(`建联发送失败：${String(err)}`, 3500)
      renderDrawer()
    }
  })
}

// ===== 1-Click Needs-You Modal =====
async function executeNeedsYouAnswer(bot, item, answerText) {
  const targetChatId = item.chatId || bot.chats?.find((c) => c.home)?.id || bot.chats?.[0]?.id
  if (!targetChatId) return showToast('找不到对应对话 ID')

  if (state.demoMode || !hasOrca) {
    item.status = 'in-progress'
    bot.needsYouCount = (bot.items || []).filter((i) => i.status === 'needs-you').length
    if (bot.needsYouCount === 0) { bot.statusKind = 'working'; bot.glow = 'conversing'; bot.statusLabel = '对话中' }
    closeNeedsYouModal()
    renderCanvas()
    renderDrawer()
    showToast(`已将选择「${answerText}」发回 ${bot.name}`)
    return
  }

  try {
    const res = await requestWorker('swarm.answerNeedsYou', {
      chatId: targetChatId,
      environment: bot.environment,
      answer: answerText,
      itemNumber: item.number,
      botName: bot.name
    })
    showToast(res.ok ? `已提交给 ${bot.name}：${answerText}` : res.message)
    if (res.ok) { closeNeedsYouModal(); void refreshLiveSnapshot() }
  } catch (err) {
    showToast(`提交失败：${String(err)}`)
  }
}

function openNeedsYouModal(botKey) {
  const bot = findBot(botKey)
  if (!bot) return
  if (!(bot.items || []).some((i) => i.status === 'needs-you')) return selectEntity('bot', botKey, 'chat')
  state.needsModalBotKey = botKey
  state.needsConfirmPending = null
  renderNeedsYouModal()
}

function closeNeedsYouModal() {
  state.needsModalBotKey = null
  state.needsConfirmPending = null
  el.needsModalBackdrop.classList.remove('is-open')
}

function renderNeedsYouModal() {
  const bot = findBot(state.needsModalBotKey)
  if (!bot) return closeNeedsYouModal()
  const needsItems = (bot.items || []).filter((i) => i.status === 'needs-you')
  if (needsItems.length === 0) return closeNeedsYouModal()

  el.needsModalBackdrop.classList.add('is-open')
  el.needsModal.innerHTML = `
    <div class="orca-modal-head">
      <div class="orca-row" style="gap:9px">
        ${renderBotAvatarHtml(bot, 28, state.avatarCache)}
        <div>
          <div class="orca-modal-title">${esc(bot.name)} · 等待你的确认</div>
          <div class="orca-muted">${esc(bot.host)} · ${needsItems.length} 项待拍板</div>
        </div>
      </div>
      <button type="button" class="orca-btn ghost icon-only" id="btnCloseNeedsModal">×</button>
    </div>
    <div class="orca-modal-body">
      ${needsItems.map((it) => renderInlineNeedsCard(bot, it, 'modal')).join('')}
      ${
        state.needsConfirmPending
          ? `
        <div class="orca-section" style="border-color:var(--primary)">
          <div class="orca-section-title"><span>确认发送</span></div>
          <div class="orca-muted">即将通过 <code>orca agent send</code> 回复给 <strong>${esc(bot.name)}</strong>：</div>
          <div style="font-weight:600;font-size:12.5px">「${esc(state.needsConfirmPending.answer)}」</div>
          <div class="orca-row" style="justify-content:flex-end;margin-top:4px">
            <button type="button" class="orca-btn" id="btnCancelNeedsPending">取消</button>
            <button type="button" class="orca-btn primary" id="btnConfirmNeedsPending">确认提交</button>
          </div>
        </div>`
          : ''
      }
    </div>
    <div class="orca-modal-foot">
      <button type="button" class="orca-btn" id="btnNeedsOpenChat">打开完整对话</button>
      <button type="button" class="orca-btn" id="btnCloseNeedsModalFoot">关闭</button>
    </div>
  `

  document.getElementById('btnCloseNeedsModal')?.addEventListener('click', closeNeedsYouModal)
  document.getElementById('btnCloseNeedsModalFoot')?.addEventListener('click', closeNeedsYouModal)
  document.getElementById('btnNeedsOpenChat')?.addEventListener('click', () => {
    const bk = bot.key
    closeNeedsYouModal()
    selectEntity('bot', bk, 'chat')
  })
  el.needsModal.querySelectorAll('[data-needs-choose]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [, uid, idxStr] = btn.dataset.needsChoose.split(':')
      const item = needsItems.find((i) => i.uid === uid)
      const opt = item?.questionOptions?.[Number(idxStr)]
      if (item && opt) { state.needsConfirmPending = { item, answer: opt.value }; renderNeedsYouModal() }
    })
  })
  el.needsModal.querySelectorAll('[data-needs-custom-submit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [prefix, uid] = btn.dataset.needsCustomSubmit.split(':')
      const item = needsItems.find((i) => i.uid === uid)
      const inp = document.getElementById(`needsCustom_${prefix}_${uid}`)
      if (item && inp?.value.trim()) { state.needsConfirmPending = { item, answer: inp.value.trim() }; renderNeedsYouModal() }
    })
  })
  document.getElementById('btnCancelNeedsPending')?.addEventListener('click', () => { state.needsConfirmPending = null; renderNeedsYouModal() })
  document.getElementById('btnConfirmNeedsPending')?.addEventListener('click', () => {
    if (state.needsConfirmPending) void executeNeedsYouAnswer(bot, state.needsConfirmPending.item, state.needsConfirmPending.answer)
  })
}

// ===== Create Bot Modal =====
async function handleNewBotTrigger() {
  setMoreMenu(false)
  if (hasOrca && state.computerUse?.available && state.computerUse?.hasPermission) {
    const res = await requestWorker('swarm.triggerNativeUi', { action: 'create-bot' }).catch(() => null)
    if (res?.usedNative) { showToast(res.message); return }
  }
  await openCreateBotModal()
}

async function openCreateBotModal() {
  state.createModalOpen = true
  const bots = state.snapshot?.bots || []
  if (!state.createForm.hostBotName && bots.length > 0) state.createForm.hostBotName = bots[0].name
  renderCreateBotModal()

  if (hasOrca) {
    const res = await requestWorker('swarm.listAgentsAndModels', { environment: state.createForm.targetEnvironment, agent: state.createForm.agent }).catch(() => null)
    if (res) { state.createAgentsData = res; state.createForm.agent = res.selectedAgent || state.createForm.agent; renderCreateBotModal() }
  } else {
    state.createAgentsData = {
      ok: true,
      selectedAgent: 'antigravity',
      agents: [{ id: 'antigravity', name: 'Antigravity' }, { id: 'claude', name: 'Claude' }, { id: 'codex', name: 'Codex' }],
      models: [{ id: 'gemini-4-neon', label: 'Gemini 4 Neon', efforts: [{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }, { value: 'xhigh', label: 'Extra' }] }]
    }
    renderCreateBotModal()
  }
}

function closeCreateBotModal() {
  state.createModalOpen = false
  el.createBotModalBackdrop.classList.remove('is-open')
}

function renderCreateBotModal() {
  if (!state.createModalOpen) return closeCreateBotModal()
  el.createBotModalBackdrop.classList.add('is-open')

  const envs = state.snapshot?.environments || [{ name: 'local', id: 'local', isLocal: true }]
  const agents = state.createAgentsData?.agents || [{ id: 'antigravity', name: 'Antigravity' }]
  const models = state.createAgentsData?.models || []
  const efforts = (models.find((m) => m.id === state.createForm.model) || models[0])?.efforts || [
    { value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }, { value: 'xhigh', label: 'Extra' }
  ]
  const bots = state.snapshot?.bots || []

  el.createBotModal.innerHTML = `
    <div class="orca-modal-head">
      <div>
        <div class="orca-modal-title">新建 Bot</div>
        <div class="orca-muted">通过官方 CLI 发起原生 Create Bot 确认卡片</div>
      </div>
      <button type="button" class="orca-btn ghost icon-only" id="btnCloseCreateModal">×</button>
    </div>
    <div class="orca-modal-body">
      ${
        !state.computerUse?.hasPermission
          ? `<div class="orca-section" style="flex-direction:row;align-items:center;justify-content:space-between;padding:8px 10px">
              <span class="orca-muted">授权桌面辅助后可直接打开 Orca 原生新建弹窗</span>
              <button type="button" class="orca-btn" id="btnOpenComputerPerms" style="height:24px;font-size:11px">开启辅助授权</button>
            </div>`
          : ''
      }
      <div class="orca-grid-2">
        <div class="orca-field">
          <label class="orca-label">目标主机</label>
          <select class="orca-select" id="cbEnv">
            ${envs.map((e) => `<option value="${esc(e.isLocal ? 'local' : e.name)}" ${state.createForm.targetEnvironment === (e.isLocal ? 'local' : e.name) ? 'selected' : ''}>${esc(e.name)}${e.isLocal ? ' (本机)' : ''}</option>`).join('')}
          </select>
        </div>
        <div class="orca-field">
          <label class="orca-label">名称</label>
          <input type="text" class="orca-input" id="cbName" value="${esc(state.createForm.name)}" placeholder="例如：Release Guardian" />
        </div>
      </div>
      <div class="orca-field">
        <label class="orca-label">职责说明 (Purpose)</label>
        <textarea class="orca-textarea" id="cbPurpose" placeholder="一句话描述这个 Bot 负责什么工作…">${esc(state.createForm.purpose)}</textarea>
      </div>
      <div class="orca-grid-2">
        <div class="orca-field">
          <label class="orca-label">Agent</label>
          <select class="orca-select" id="cbAgent">${agents.map((a) => `<option value="${esc(a.id)}" ${state.createForm.agent === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>
        </div>
        <div class="orca-field">
          <label class="orca-label">Model</label>
          <select class="orca-select" id="cbModel"><option value="">默认模型</option>${models.map((m) => `<option value="${esc(m.id)}" ${state.createForm.model === m.id ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select>
        </div>
      </div>
      <div class="orca-grid-2">
        <div class="orca-field">
          <label class="orca-label">Effort</label>
          <select class="orca-select" id="cbEffort"><option value="">默认强度</option>${efforts.map((ef) => `<option value="${esc(ef.value)}" ${state.createForm.effort === ef.value ? 'selected' : ''}>${esc(ef.label)}</option>`).join('')}</select>
        </div>
        <div class="orca-field">
          <label class="orca-label">承接确认卡的 Bot</label>
          <select class="orca-select" id="cbHostBot">${bots.map((b) => `<option value="${esc(b.name)}" ${state.createForm.hostBotName === b.name ? 'selected' : ''}>${esc(b.name)} (${esc(b.host)})</option>`).join('')}</select>
        </div>
      </div>
    </div>
    <div class="orca-modal-foot">
      <button type="button" class="orca-btn" id="btnCancelCreateModal">取消</button>
      <button type="button" class="orca-btn primary" id="btnSubmitCreateBot">生成确认卡片</button>
    </div>
  `
  document.getElementById('btnCloseCreateModal')?.addEventListener('click', closeCreateBotModal)
  document.getElementById('btnCancelCreateModal')?.addEventListener('click', closeCreateBotModal)
  document.getElementById('btnOpenComputerPerms')?.addEventListener('click', async () => {
    if (!hasOrca) return showToast('预览模式：orca computer permissions')
    const res = await requestWorker('swarm.triggerNativeUi', { action: 'open-permissions' }).catch((e) => ({ message: String(e) }))
    showToast(res.message)
  })
  const syncFields = () => {
    state.createForm.targetEnvironment = document.getElementById('cbEnv')?.value || 'local'
    state.createForm.name = document.getElementById('cbName')?.value || ''
    state.createForm.purpose = document.getElementById('cbPurpose')?.value || ''
    state.createForm.agent = document.getElementById('cbAgent')?.value || 'antigravity'
    state.createForm.model = document.getElementById('cbModel')?.value || ''
    state.createForm.effort = document.getElementById('cbEffort')?.value || ''
    state.createForm.hostBotName = document.getElementById('cbHostBot')?.value || ''
  }
  document.getElementById('cbAgent')?.addEventListener('change', async () => {
    syncFields()
    if (hasOrca) {
      const res = await requestWorker('swarm.listAgentsAndModels', { environment: state.createForm.targetEnvironment, agent: state.createForm.agent }).catch(() => null)
      if (res) { state.createAgentsData = res; renderCreateBotModal() }
    }
  })
  document.getElementById('btnSubmitCreateBot')?.addEventListener('click', async () => {
    syncFields()
    if (!state.createForm.name.trim() || !state.createForm.purpose.trim()) return showToast('请填写名称与职责说明')
    if (state.demoMode || !hasOrca) { closeCreateBotModal(); showToast(`预览模式：已生成 Create Bot 卡片（${state.createForm.name}）`); return }
    const hostBotObj = bots.find((b) => b.name === state.createForm.hostBotName)
    const res = await requestWorker('swarm.createBotOffer', {
      name: state.createForm.name.trim(),
      purpose: state.createForm.purpose.trim(),
      targetEnvironment: state.createForm.targetEnvironment,
      agent: state.createForm.agent,
      model: state.createForm.model || undefined,
      effort: state.createForm.effort || undefined,
      hostBotName: hostBotObj?.name,
      hostBotEnvironment: hostBotObj?.environment
    }).catch((e) => ({ ok: false, message: String(e) }))
    showToast(res.message, 4200)
    if (res.ok) { closeCreateBotModal(); state.createForm.name = ''; state.createForm.purpose = '' }
  })
}

// ===== Canvas Interaction Binding =====
function bindCanvasEvents() {
  el.nodesLayer.querySelectorAll('[data-open-needs]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => e.stopPropagation())
    btn.addEventListener('click', (e) => { e.stopPropagation(); openNeedsYouModal(btn.dataset.openNeeds) })
  })

  el.nodesLayer.querySelectorAll('[data-toggle-history]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => e.stopPropagation())
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      const bk = btn.dataset.toggleHistory
      const list = new Set(state.layout.expandedHistoryBots || [])
      if (list.has(bk)) list.delete(bk)
      else list.add(bk)
      state.layout.expandedHistoryBots = Array.from(list)
      persistLayoutDebounced()
      renderCanvas()
    })
  })

  el.nodesLayer.querySelectorAll('[data-port-bot]').forEach((port) => {
    port.addEventListener('mousedown', (e) => {
      e.stopPropagation()
      e.preventDefault()
      const sourceKey = port.dataset.portBot
      const pt = screenToWorld(e.clientX, e.clientY)
      state.wire = { sourceKey, x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y, hoverTargetKey: null }
      el.viewport.classList.add('is-connecting')
      renderCanvas()
    })
  })

  el.nodesLayer.querySelectorAll('[data-bot-key]').forEach((node) => {
    node.addEventListener('mousedown', (e) => {
      if (state.spacePanning || e.button === 1) return
      if (e.button !== 0) return
      if (e.target.closest('button') || e.target.closest('.orca-port')) return
      e.stopPropagation()
      if (state.wire && state.wire.sourceKey !== node.dataset.botKey) {
        completeManualWire(state.wire.sourceKey, node.dataset.botKey)
        return
      }
      const key = node.dataset.botKey
      const pos = state.layout.positions[key] || { x: 100, y: 120 }
      state.drag = { kind: 'bot', key, startClientX: e.clientX, startClientY: e.clientY, origX: pos.x, origY: pos.y, moved: false }
    })
  })

  el.nodesLayer.querySelectorAll('.orca-worker-chip').forEach((n) => {
    n.addEventListener('mousedown', (e) => e.stopPropagation())
    n.addEventListener('click', (e) => { e.stopPropagation(); selectEntity('worker', n.dataset.workerId) })
  })
  el.nodesLayer.querySelectorAll('.orca-subagent-pill').forEach((n) => {
    n.addEventListener('mousedown', (e) => e.stopPropagation())
    n.addEventListener('click', (e) => { e.stopPropagation(); selectEntity('subagent', n.dataset.subagentId) })
  })
  el.edgeLabelsLayer.querySelectorAll('[data-edge-id]').forEach((p) => {
    p.addEventListener('mousedown', (e) => e.stopPropagation())
    p.addEventListener('click', (e) => { e.stopPropagation(); selectEntity('edge', p.dataset.edgeId) })
  })
  el.edgesSvg.querySelectorAll('[data-edge-id]').forEach((h) => {
    h.addEventListener('mousedown', (e) => e.stopPropagation())
    h.addEventListener('click', (e) => { e.stopPropagation(); selectEntity('edge', h.dataset.edgeId) })
  })

  el.groupsLayer.querySelectorAll('[data-group-drag]').forEach((hdr) => {
    hdr.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return
      e.stopPropagation()
      const g = state.layout.groups.find((x) => x.id === hdr.dataset.groupDrag)
      if (g) state.drag = { kind: 'group-move', id: g.id, startClientX: e.clientX, startClientY: e.clientY, origX: g.x, origY: g.y, moved: false }
    })
  })
  el.groupsLayer.querySelectorAll('[data-group-resize]').forEach((handle) => {
    handle.addEventListener('mousedown', (e) => {
      e.stopPropagation()
      const g = state.layout.groups.find((x) => x.id === handle.dataset.groupResize)
      if (g) state.drag = { kind: 'group-resize', id: g.id, startClientX: e.clientX, startClientY: e.clientY, origW: g.width, origH: g.height, moved: false }
    })
  })
  el.groupsLayer.querySelectorAll('[data-group-rename]').forEach((span) => {
    span.addEventListener('dblclick', (e) => {
      e.stopPropagation()
      const g = state.layout.groups.find((x) => x.id === span.dataset.groupRename)
      if (!g) return
      const next = window.prompt('分组名称', g.title)
      if (next && next.trim()) { g.title = next.trim().slice(0, 60); persistLayoutDebounced(); renderCanvas() }
    })
  })
  el.groupsLayer.querySelectorAll('[data-group-del]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      state.layout.groups = state.layout.groups.filter((g) => g.id !== btn.dataset.groupDel)
      persistLayoutDebounced()
      renderCanvas()
    })
  })
}

function completeManualWire(sourceKey, targetKey) {
  state.wire = null
  el.viewport.classList.remove('is-connecting')
  if (!sourceKey || !targetKey || sourceKey === targetKey) { renderCanvas(); return }
  const existing = state.layout.manualEdges.find((e) => e.source === sourceKey && e.target === targetKey)
  if (existing) return selectEntity('edge', existing.id)

  const srcBot = findBot(sourceKey)
  const dstBot = findBot(targetKey)
  const newId = `manual:${Date.now()}`
  const defaultRel = dstBot?.name.toLowerCase().includes('review') ? 'review' : 'handoff'
  const defaultLabel = defaultRel === 'review' ? '独立代码复审' : `调用 ${dstBot?.name || 'Bot'}`

  state.layout.manualEdges.push({
    id: newId,
    source: sourceKey,
    target: targetKey,
    relation: defaultRel,
    label: defaultLabel,
    description: `当「${srcBot?.name || '调用方'}」需要协助时，调用「${dstBot?.name || '被调用方'}」处理并返回结果。`,
    style: 'orthogonal',
    animated: false,
    createdAt: Date.now(),
    synced: false,
    syncedAt: null,
    syncStatus: 'draft'
  })
  persistLayoutDebounced()
  selectEntity('edge', newId)
  showToast('已建立连线，请在右侧编辑描述并确认通知双方 Bot')
}

// ===== Global Viewport Pointer, Trackpad & Gesture Events =====
el.viewport.addEventListener('mousedown', (e) => {
  if (e.button !== 0 && e.button !== 1) return
  if (e.button === 1) e.preventDefault()
  setMoreMenu(false)
  if (state.wire) {
    state.wire = null
    el.viewport.classList.remove('is-connecting')
    renderCanvas()
    return
  }
  state.drag = { kind: 'pan', startClientX: e.clientX, startClientY: e.clientY, origTx: state.tx, origTy: state.ty, moved: false }
  el.viewport.classList.add('is-panning')
})

window.addEventListener('mousemove', (e) => {
  if (state.wire) {
    const pt = screenToWorld(e.clientX, e.clientY)
    state.wire.x2 = pt.x
    state.wire.y2 = pt.y
    let hitKey = null
    for (const b of state.snapshot?.bots || []) {
      if (b.key === state.wire.sourceKey) continue
      const p = state.layout.positions[b.key]
      if (!p) continue
      const av = getAvatarRect(p, state.viewStyle)
      if (pt.x >= av.x - 14 && pt.x <= av.x + av.w + 14 && pt.y >= av.y - 14 && pt.y <= av.y + av.h + 14) {
        hitKey = b.key
        break
      }
    }
    state.wire.hoverTargetKey = hitKey
    renderCanvas()
    return
  }

  if (!state.drag) return
  const dx = e.clientX - state.drag.startClientX
  const dy = e.clientY - state.drag.startClientY
  if (Math.hypot(dx, dy) > 3) state.drag.moved = true

  if (state.drag.kind === 'pan') {
    state.tx = state.drag.origTx + dx
    state.ty = state.drag.origTy + dy
    updateTransform()
  } else if (state.drag.kind === 'bot') {
    state.layout.positions[state.drag.key] = {
      x: Math.round(state.drag.origX + dx / state.scale),
      y: Math.round(state.drag.origY + dy / state.scale)
    }
    renderCanvas()
  } else if (state.drag.kind === 'group-move') {
    const g = state.layout.groups.find((x) => x.id === state.drag.id)
    if (g) { g.x = Math.round(state.drag.origX + dx / state.scale); g.y = Math.round(state.drag.origY + dy / state.scale); renderCanvas() }
  } else if (state.drag.kind === 'group-resize') {
    const g = state.layout.groups.find((x) => x.id === state.drag.id)
    if (g) { g.width = Math.max(180, Math.round(state.drag.origW + dx / state.scale)); g.height = Math.max(130, Math.round(state.drag.origH + dy / state.scale)); renderCanvas() }
  }
})

window.addEventListener('mouseup', () => {
  if (state.wire) {
    const src = state.wire.sourceKey
    const dst = state.wire.hoverTargetKey
    if (dst) completeManualWire(src, dst)
    else { state.wire = null; el.viewport.classList.remove('is-connecting'); renderCanvas() }
    return
  }
  if (!state.drag) return
  const d = state.drag
  state.drag = null
  el.viewport.classList.remove('is-panning')

  if (d.kind === 'pan' && !d.moved) {
    if (state.selected) selectEntity(null, null)
  } else if (d.kind === 'bot') {
    if (!d.moved) selectEntity('bot', d.key)
    else persistLayoutDebounced()
  } else if ((d.kind === 'group-move' || d.kind === 'group-resize') && d.moved) {
    persistLayoutDebounced()
  }
})

// Silky native macOS Trackpad support:
// - Pinch-to-zoom (ctrlKey/metaKey on wheel, or Safari gesture events): smooth exponential zoom around cursor
// - Two-finger swipe (any speed/deltaY): pure 2D pan, never accidentally jumping into zoom!
el.viewport.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault()
    if (e.ctrlKey || e.metaKey) {
      const clampedDelta = Math.max(-60, Math.min(60, e.deltaY))
      const factor = Math.exp(-clampedDelta * 0.01)
      zoomAroundPoint(e.clientX, e.clientY, factor)
    } else {
      const mul = e.deltaMode === 1 ? 18 : 1
      state.tx -= e.deltaX * mul
      state.ty -= e.deltaY * mul
      updateTransform()
    }
  },
  { passive: false }
)

let lastGestureScale = 1
el.viewport.addEventListener('gesturestart', (e) => {
  e.preventDefault()
  lastGestureScale = e.scale || 1
}, { passive: false })

el.viewport.addEventListener('gesturechange', (e) => {
  e.preventDefault()
  const next = e.scale || 1
  if (lastGestureScale > 0) {
    zoomAroundPoint(e.clientX || window.innerWidth / 2, e.clientY || window.innerHeight / 2, next / lastGestureScale)
  }
  lastGestureScale = next
}, { passive: false })

// Keep left-sidebar auto-collapse flag synced if user manually expands sidebar while canvas is open
let prevViewportWidth = window.innerWidth
window.addEventListener('resize', () => {
  const curW = window.innerWidth
  if (hasOrca && document.visibilityState === 'visible' && prevViewportWidth - curW >= 150) {
    requestWorker('swarm.toggleSidebars', { mode: 'sync-left-open' }).catch(() => {})
  }
  prevViewportWidth = curW
})

function isTypingTarget(target) {
  if (!target || !(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (state.moreMenuOpen) return setMoreMenu(false)
    if (state.createModalOpen) return closeCreateBotModal()
    if (state.needsModalBotKey) return closeNeedsYouModal()
    if (state.wire) { state.wire = null; el.viewport.classList.remove('is-connecting'); renderCanvas(); return }
    if (state.selected) selectEntity(null, null)
    return
  }
  if (e.code === 'Space' && !isTypingTarget(e.target) && !state.spacePanning) {
    state.spacePanning = true
    el.viewport.classList.add('is-space-pan')
    return
  }
  if ((e.metaKey || e.ctrlKey) && !isTypingTarget(e.target)) {
    if (e.key === '0') {
      e.preventDefault()
      fitToView()
    } else if (e.key === '=' || e.key === '+') {
      e.preventDefault()
      zoomAroundPoint(window.innerWidth / 2, window.innerHeight / 2, 1.16)
    } else if (e.key === '-') {
      e.preventDefault()
      zoomAroundPoint(window.innerWidth / 2, window.innerHeight / 2, 1 / 1.16)
    }
  }
})

window.addEventListener('keyup', (e) => {
  if (e.code === 'Space' && state.spacePanning) {
    state.spacePanning = false
    el.viewport.classList.remove('is-space-pan')
  }
})

// ===== Toolbar & Popover Actions =====
el.btnToggleStyle?.addEventListener('click', () => {
  setViewStyle(state.viewStyle === 'card' ? 'avatar' : 'card')
})

el.btnMoreMenu.addEventListener('click', (e) => {
  e.stopPropagation()
  setMoreMenu(!state.moreMenuOpen)
})

document.getElementById('btnNewBot').addEventListener('click', () => void handleNewBotTrigger())
document.getElementById('btnEmptyCreate').addEventListener('click', () => void handleNewBotTrigger())

document.getElementById('btnToggleLeftRail')?.addEventListener('click', async () => {
  if (!hasOrca) return showToast('在 Orca 中点击可一键切换左侧边栏全屏')
  const res = await requestWorker('swarm.toggleSidebars', { mode: 'toggle-left' }).catch((e) => ({ message: String(e) }))
  showToast(res.message)
})

document.getElementById('btnToggleRightRail')?.addEventListener('click', async () => {
  setMoreMenu(false)
  if (!hasOrca) return showToast('在 Orca 中点击可一键切换右侧边栏')
  const res = await requestWorker('swarm.toggleSidebars', { mode: 'toggle-right' }).catch((e) => ({ message: String(e) }))
  showToast(res.message)
})

document.getElementById('btnAddGroup').addEventListener('click', () => {
  setMoreMenu(false)
  const title = window.prompt('输入新分组框名称', '核心协作组')
  if (!title || !title.trim()) return
  const center = screenToWorld(window.innerWidth * 0.45, window.innerHeight * 0.48)
  state.layout.groups.push({
    id: `grp:${Date.now()}`,
    title: title.trim().slice(0, 60),
    x: Math.round(center.x - 180),
    y: Math.round(center.y - 130),
    width: 380,
    height: 260,
    color: '#737373'
  })
  persistLayoutDebounced()
  renderCanvas()
})

document.getElementById('btnToggleZones')?.addEventListener('click', () => {
  state.showAutoZones = !state.showAutoZones
  renderCanvas()
})

document.getElementById('btnAutoLayout').addEventListener('click', () => {
  const expandedHistorySet = new Set(state.layout.expandedHistoryBots || [])
  const { positions } = computeAutoLayout(
    state.snapshot?.bots || [],
    state.layout.nodeDomains,
    expandedHistorySet,
    state.settings.showSettledWorkers,
    state.viewStyle
  )
  state.layout.positions = positions
  persistLayoutDebounced()
  renderCanvas()
  fitToView()
  showToast('已按主机分区工整排列')
})

document.getElementById('btnFit').addEventListener('click', fitToView)

document.getElementById('btnTheme').addEventListener('click', () => {
  const order = ['orca', 'light', 'dark']
  applyTheme(order[(order.indexOf(state.themeMode) + 1) % order.length])
})

document.getElementById('btnExport').addEventListener('click', async () => {
  setMoreMenu(false)
  const jsonText = JSON.stringify(normalizeScene(state.layout), null, 2)
  if (hasOrca && window.orca.files?.saveAs) {
    const res = await window.orca.files.saveAs({ suggestedName: 'bots-swarm-topology.botswarm', mimeType: 'application/json', data: jsonText })
    if (res.status === 'saved') showToast('已导出拓扑 JSON')
    return
  }
  const blob = new Blob([jsonText], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'bots-swarm-topology.botswarm'
  a.click()
  URL.revokeObjectURL(url)
  showToast('已导出拓扑 JSON')
})

document.getElementById('btnImport').addEventListener('click', () => { setMoreMenu(false); el.importFileInput.click() })
el.importFileInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0]
  if (!file) return
  try {
    state.layout = normalizeScene(JSON.parse(await file.text()))
    persistLayoutDebounced()
    renderCanvas()
    fitToView()
    showToast('已导入拓扑布局')
  } catch { showToast('导入失败：JSON 无效') }
  el.importFileInput.value = ''
})

function toggleDemoMode(forceOn) {
  setMoreMenu(false)
  const next = typeof forceOn === 'boolean' ? forceOn : !state.demoMode
  state.demoMode = next
  if (next) {
    const demo = buildDemoBundle()
    state.snapshot = demo.snapshot
    state.layout = normalizeScene(demo.layout)
    state.demoChats = demo.demoChatHistories
    showToast('已开启 12 Bot Demo 全景预览')
  } else {
    state.snapshot = state.liveSnapshot
    state.layout = state.liveLayout
    showToast('已切回实时 Orca 数据')
  }
  selectEntity(null, null)
  renderCanvas()
  fitToView()
}

document.getElementById('btnDemo').addEventListener('click', () => toggleDemoMode())
document.getElementById('btnEmptyDemo').addEventListener('click', () => toggleDemoMode(true))

async function refreshLiveSnapshot() {
  if (!hasOrca) return
  try {
    const snap = await requestWorker('swarm.refresh')
    state.liveSnapshot = snap
    if (!state.demoMode) {
      state.snapshot = snap
      renderCanvas()
      if (state.selected) renderDrawer()
    }
    showToast('已刷新')
  } catch (err) {
    showToast(`刷新失败：${String(err)}`)
  }
}

document.getElementById('btnRefresh').addEventListener('click', () => void refreshLiveSnapshot())

// ===== Bootstrap =====
async function init() {
  if (hasOrca) {
    window.orca.on('theme', (t) => {
      document.documentElement.classList.toggle('dark', t?.colorScheme === 'dark')
    })

    try {
      state.docSession = await startDocumentSession()
      if (state.docSession) {
        state.docSession.onReplace((outsideScene) => {
          if (!state.demoMode && outsideScene) {
            state.layout = normalizeScene(outsideScene)
            state.liveLayout = state.layout
            renderCanvas()
          }
        })
      }
    } catch { /* optional */ }

    window.orca.plugin.on('swarm.snapshot', (snap) => {
      state.liveSnapshot = snap
      state.bootLoaded = true
      if (!state.demoMode) {
        state.snapshot = snap
        renderCanvas()
        if (state.selected?.kind === 'bot' && state.drawerTab !== 'chat') renderDrawer()
        void fetchMissingAvatars(snap?.bots || [])
      }
    })
    window.orca.plugin.on('swarm.layoutUpdated', (layout) => {
      state.liveLayout = normalizeScene(layout)
      if (!state.demoMode) { state.layout = state.liveLayout; renderCanvas() }
    })
    window.orca.plugin.on('swarm.settingsUpdated', (settings) => {
      state.settings = settings
      renderCanvas()
    })

    try {
      const boot = await requestWorker('swarm.getBootstrap', { forceRefresh: false })
      state.bootLoaded = true
      state.settings = boot.settings || state.settings
      state.computerUse = boot.computerUse || state.computerUse
      if (boot.avatars) Object.assign(state.avatarCache, boot.avatars)
      state.liveSnapshot = boot.snapshot
      const docVal = state.docSession?.value ? normalizeScene(state.docSession.value) : createDefaultScene()
      const globalVal = normalizeScene(boot.layout)
      state.liveLayout = globalVal.updatedAt >= docVal.updatedAt ? globalVal : docVal
      state.snapshot = state.liveSnapshot
      state.layout = state.liveLayout
      state.viewStyle = state.layout.viewStyle === 'avatar' ? 'avatar' : 'card'
      applyTheme(state.settings.defaultThemeMode || 'orca')
      renderCanvas()
      fitToView()
      void fetchMissingAvatars(boot.snapshot?.bots || [])
    } catch (err) {
      state.bootLoaded = true
      renderCanvas()
      showToast(`初始化失败：${String(err)}`, 4000)
    }
  } else {
    state.bootLoaded = true
    const injected = window.__BOTS_SWARM_BOOTSTRAP__
    if (injected) {
      if (injected.avatars) Object.assign(state.avatarCache, injected.avatars)
      state.snapshot = injected.snapshot
      state.liveSnapshot = injected.snapshot
      state.layout = normalizeScene(injected.layout)
      state.liveLayout = state.layout
      state.viewStyle = injected.viewStyle || state.layout.viewStyle || 'card'
      state.demoChats = injected.demoChatHistories || {}
      state.demoMode = Boolean(injected.demoMode)
      applyTheme(injected.themeMode || 'light')
    } else {
      const demo = buildDemoBundle()
      state.snapshot = demo.snapshot
      state.liveSnapshot = demo.snapshot
      state.layout = normalizeScene(demo.layout)
      state.liveLayout = state.layout
      state.viewStyle = state.layout.viewStyle || 'card'
      state.demoChats = demo.demoChatHistories
      state.demoMode = true
      applyTheme('light')
    }
    renderCanvas()
    fitToView()

    window.__BOTS_SWARM_API__ = {
      selectEntity,
      openNeedsYouModal,
      closeNeedsYouModal,
      openCreateBotModal,
      closeCreateBotModal,
      applyTheme,
      setViewStyle,
      fitToView,
      setDrawerTab: (tab) => { state.drawerTab = tab; renderDrawer() }
    }
  }
}

void init()
