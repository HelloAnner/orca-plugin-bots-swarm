import { renderBotAvatarHtml, resolveAvatarSrc } from './avatars.js'
import { buildDemoBundle } from './demo-data.js'
import {
  BOT_AVATAR_SIZE,
  RELATION_STYLES,
  buildBranchPath,
  buildEdgeGeometry,
  computeAutoLayout,
  computeBotTreeFootprint,
  computeSatelliteLayout,
  computeZonesAroundPositions,
  getAvatarRect,
  getBotBoundingBox,
  getNodeMetrics,
  getVisibleChatsForBot,
  getVisibleWorkersForBot,
  resolveCollisions
} from './layout.js'
import { formatElapsedDuration, renderMarkdown } from './markdown.js'
import { createDefaultScene, normalizeScene, startDocumentSession } from './sync.js'
import { normalizeTranscript } from './transcript.js'

const hasOrca = typeof window !== 'undefined' && typeof window.orca !== 'undefined'

const DEFAULT_MASCOT_IDS = [
  'mascot:O1',
  'mascot:K2',
  'mascot:E1',
  'mascot:L2',
  'mascot:N1',
  'mascot:A1',
  'mascot:B1',
  'mascot:D1',
  'mascot:F1',
  'mascot:G1',
  'mascot:H1',
  'mascot:I1',
  'mascot:J1',
  'mascot:M1'
]

const BOT_TEMPLATES = [
  {
    id: 'pr-review',
    name: '代码审查专家',
    purpose: '监控本地与远端代码变更，执行独立双盲代码审查，按 P0/P1/P2 分级输出可执行修复建议。'
  },
  {
    id: 'briefing',
    name: '深度调研助手',
    purpose: '持续跟踪技术方案、论文与行业动态，整理对比结论并输出结构化调研简报。'
  },
  {
    id: 'ci-failures',
    name: '运维与 CI 监控',
    purpose: '关注构建、测试与部署异常告警，快速定位失败根因并给出最小恢复与修复方案。'
  },
  {
    id: 'release',
    name: '发布守护官',
    purpose: '统筹版本发布检查清单、变更日志核对与回归验证，确保每次发版平稳可控。'
  },
  {
    id: 'bug-investigation',
    name: 'Bug 根因排查',
    purpose: '收集复现步骤、日志与调用栈信息，深入定位缺陷根因并沉淀回归测试用例。'
  },
  {
    id: 'docs-upkeep',
    name: '技术文档维护',
    purpose: '同步架构设计文档、API 契约与操作手册，及时消除文档与代码实现之间的漂移。'
  }
]

const SVG_HOME_ICON = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.8V20a1 1 0 0 0 1 1h4.5v-6h3v6H18a1 1 0 0 0 1-1V9.8"/></svg>`
const SVG_PENCIL_ICON = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>`
const SVG_MONITOR_ICON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>`
const SVG_CHEVRON_ICON = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>`
const SVG_CLOSE_ICON = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`
const SVG_GRID_ICON = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.2"/><rect x="14" y="3" width="7" height="7" rx="1.2"/><rect x="14" y="14" width="7" height="7" rx="1.2"/><rect x="3" y="14" width="7" height="7" rx="1.2"/></svg>`
const SVG_COPY_ICON = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect width="13" height="13" x="9" y="9" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`
const SVG_CHECK_ICON = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`
const SVG_WRENCH_ICON = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>`
const SVG_SHIELD_ICON = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`
const SVG_PROGRESS_RING = `<svg width="16" height="16" viewBox="0 0 20 20" fill="none"><circle cx="10" cy="10" r="7" stroke="currentColor" stroke-opacity="0.24" stroke-width="2"/><path d="M10 3a7 7 0 0 1 6.5 4.4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`
const SVG_SEARCH_ICON = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7.5"/><path d="m20 20-3.8-3.8"/></svg>`
const SVG_SETTINGS_ICON = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>`

const FALLBACK_AGENT_CATALOG = [
  { id: 'antigravity', name: 'Antigravity', isDefault: true },
  { id: 'claude', name: 'Claude Code', isDefault: false },
  { id: 'codex', name: 'Codex', isDefault: false },
  { id: 'grok', name: 'Grok', isDefault: false },
  { id: 'opencode', name: 'OpenCode', isDefault: false },
  { id: 'omp', name: 'OMP', isDefault: false },
  { id: 'pi', name: 'Pi', isDefault: false },
  { id: 'mimo-code', name: 'MiMo Code', isDefault: false },
  { id: 'gemini', name: 'Gemini', isDefault: false },
  { id: 'dsh', name: 'DeepSeek Harness', isDefault: false },
  { id: 'kimi', name: 'Kimi', isDefault: false }
]

const AGENT_DISPLAY_NAME_MAP = {
  antigravity: 'Antigravity',
  claude: 'Claude Code',
  'claude-code': 'Claude Code',
  'claude-agent-teams': 'Claude Agent Teams',
  codex: 'Codex',
  grok: 'Grok',
  opencode: 'OpenCode',
  omp: 'OMP',
  pi: 'Pi',
  'mimo-code': 'MiMo Code',
  gemini: 'Gemini',
  dsh: 'DeepSeek Harness',
  kimi: 'Kimi'
}

function getAgentDisplayName(agent) {
  if (!agent) return 'Agent'
  const id = String(typeof agent === 'string' ? agent : agent.id || '').trim().toLowerCase()
  const rawName = typeof agent === 'object' && agent.name ? String(agent.name).trim() : ''
  if (id === 'claude') return 'Claude Code'
  return AGENT_DISPLAY_NAME_MAP[id] || rawName || id || 'Agent'
}

function getAgentIconSvg(agentId, size = 16) {
  const id = String(agentId || '').trim().toLowerCase()
  const s = size
  if (id === 'antigravity') {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none"><path d="M12 3.2L4.8 19.2c-.3.7.3 1.4 1 1.1l6.2-2.7 6.2 2.7c.7.3 1.3-.4 1-1.1L12 3.2Z" stroke="#60a5fa" stroke-width="2" stroke-linejoin="round"/><path d="M12 8.2l2.9 6.6-2.9-1.2-2.9 1.2L12 8.2Z" fill="#60a5fa"/></svg>`
  }
  if (id === 'claude' || id === 'claude-code' || id === 'claude-agent-teams') {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none"><path d="M12 2.5v19M3.8 7.2l16.4 9.6M20.2 7.2L3.8 16.8" stroke="#d97757" stroke-width="2.1" stroke-linecap="round"/><circle cx="12" cy="12" r="2.2" fill="#d97757"/></svg>`
  }
  if (id === 'codex') {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8.2" stroke="currentColor" stroke-width="1.8"/><path d="M9 9.5L6.5 12 9 14.5M15 9.5l2.5 2.5-2.5 2.5M13 8.5l-2 7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`
  }
  if (id === 'grok') {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="7.5" stroke="currentColor" stroke-width="1.9"/><path d="M6.5 17.5L17.5 6.5" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/></svg>`
  }
  if (id === 'opencode') {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none"><rect x="3.5" y="4.5" width="17" height="15" rx="3" stroke="#94a3b8" stroke-width="1.8"/><path d="M8 10l2.6 2-2.6 2M12.5 14h3.5" stroke="#94a3b8" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`
  }
  if (id === 'omp') {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none"><path d="M12 3.5L20 12l-8 8.5L4 12 12 3.5Z" stroke="#a78bfa" stroke-width="1.9" stroke-linejoin="round"/><circle cx="12" cy="12" r="2.3" fill="#a78bfa"/></svg>`
  }
  if (id === 'pi') {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none"><path d="M5.5 7.5h13M9.2 7.5v10.5M14.8 7.5v8.2c0 1.4.8 2.2 2 2.2" stroke="#34d399" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>`
  }
  if (id === 'mimo-code') {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none"><path d="M4.5 17.5v-11l4.5 6 4.5-6v11M16.5 11.5h3v6" stroke="#fb923c" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`
  }
  if (id === 'gemini') {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none"><path d="M12 2.5C12.8 8 16 11.2 21.5 12 16 12.8 12.8 16 12 21.5 11.2 16 8 12.8 2.5 12 8 11.2 11.2 8 12 2.5Z" fill="#60a5fa"/></svg>`
  }
  if (id === 'dsh') {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none"><path d="M4.5 14.5c2-4.8 5.2-7.5 9.2-7.5 2.7 0 4.8 1.5 5.8 3.6-1.5.5-2.6 1.2-3.4 2.2 1.2.4 2.4.3 3.4-.2-.9 3.1-3.9 5.4-7.7 5.4-3.3 0-5.8-1.4-7.3-3.5Z" stroke="#38bdf8" stroke-width="1.9" stroke-linejoin="round"/><circle cx="13.5" cy="11.2" r="1.2" fill="#38bdf8"/></svg>`
  }
  if (id === 'kimi') {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none"><path d="M7 5v14M7 12.2L15.8 5M11 9.5L17 19" stroke="#f472b6" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>`
  }
  return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none"><rect x="4" y="6" width="16" height="12" rx="3.5" stroke="currentColor" stroke-width="1.8"/><circle cx="9.5" cy="12" r="1.2" fill="currentColor"/><circle cx="14.5" cy="12" r="1.2" fill="currentColor"/></svg>`
}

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
  demoWorkerChats: {},
  themeMode: 'orca',
  viewStyle: 'card',
  avatarCache: {},
  mascotIds: [...DEFAULT_MASCOT_IDS],
  prewarmedAgents: {}, // env -> AgentsAndModelsResult
  prewarmedModelsByKey: {}, // env::agent -> AgentsAndModelsResult
  prewarmedRepos: {}, // env -> RepoEntry[]
  showAutoZones: true,
  bootLoaded: false,
  spacePanning: false,

  tx: 40,
  ty: 40,
  scale: 1,

  // Keyboard focus bot (persists after modal closes so `N` / `Mod+N` always works)
  focusedBotKey: null,
  // Edge right-drawer selection only (`{ kind: 'edge', id }` or null)
  selected: null,

  // Centered Large Single-Chat / Worker / Config Modal
  chatModalBotKey: null,
  chatModalView: 'chat', // 'chat' | 'draft-chat' | 'config' | 'worker' | 'subagent'
  chatModalEntityId: null,
  chatModalReturnView: null, // { view, entityId, chatId } when entering config from chat/worker
  selectedChatId: null,
  draftChatAgent: null,
  draftChatAgentName: null,
  draftChatBody: '',
  chatHistory: null,
  chatLoading: false,
  chatSending: false,
  workerHistory: null,
  workerLoading: false,
  workerSending: false,
  chatCache: {}, // `${env}::${chatId}` -> AgentChatHistoryResult (0ms SWR cache)
  workerCache: {}, // `${workerId}` -> WorkerChatHistoryResult (0ms SWR cache)
  modalMountKey: null, // currently mounted 3-part shell key
  lastStreamSignature: null,
  lastHeaderSignature: null,
  lastRunningPillSignature: null,
  optimisticPending: null, // { targetKey, text, mediaPreviews, fileNames, startedAtMs }
  hasUnreadBelow: false,
  imageCache: {}, // `${env}::${path}` or `${path}` -> dataUrl
  pendingAttachments: [], // Array<{ id, fileName, mimeType, sizeBytes, isImage, dataBase64, previewUrl }>
  lightboxOpen: false,
  chatPollTimer: null,
  chatPollInFlight: false,
  elapsedTicker: null,

  botFiles: null,
  botFileTab: 'SOUL.md',
  botTools: null,
  botModelsData: null,

  edgePreview: null,
  edgePreviewEdgeId: null,
  edgeSending: false,

  needsModalBotKey: null,
  needsConfirmPending: null,

  // Orca Native Agent Picker for New Chat (triggered by N / Mod+N or right-click Bot -> 新建聊天)
  agentPickerBotKey: null,
  agentPickerQuery: '',
  agentPickerActiveIdx: 0,
  agentPickerLoading: false,

  // Delete / Hide Chat Confirmation Modal
  deleteChatTarget: null, // { botKey, botName, environment, chatId, chatTitle }
  deleteChatResult: null,
  deleteChatBusy: false,

  // Pixel-faithful [Image #2] Create Bot Modal
  createModalOpen: false,
  createSubmitting: false,
  createAvatarPickerOpen: false,
  createRepoPopoverOpen: false,
  createTemplatePopoverOpen: false,
  createForm: {
    avatar: 'mascot:O1',
    name: '',
    purpose: '',
    targetEnvironment: 'local',
    agent: '', // '' === '聊天默认'
    model: '',
    effort: '',
    template: '',
    worktrees: [] // Array<{ path, displayName }>
  },

  moreMenuOpen: false,
  contextMenuOpen: false,
  drag: null,
  dragRaf: null,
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
  contextMenu: document.getElementById('contextMenu'),
  chatModalBackdrop: document.getElementById('chatModalBackdrop'),
  chatModal: document.getElementById('chatModal'),
  agentPickerBackdrop: document.getElementById('agentPickerBackdrop'),
  agentPickerModal: document.getElementById('agentPickerModal'),
  deleteChatModalBackdrop: document.getElementById('deleteChatModalBackdrop'),
  deleteChatModal: document.getElementById('deleteChatModal'),
  toast: document.getElementById('toast'),
  toastDot: document.getElementById('toastDot'),
  toastMsg: document.getElementById('toastMsg'),
  btnCloseToast: document.getElementById('btnCloseToast'),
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
  importFileInput: document.getElementById('importFileInput'),
  imageLightboxBackdrop: document.getElementById('imageLightboxBackdrop'),
  imageLightboxImg: document.getElementById('imageLightboxImg'),
  imageLightboxCap: document.getElementById('imageLightboxCap'),
  btnCloseLightbox: document.getElementById('btnCloseLightbox'),
  chatAttachFileInput: document.getElementById('chatAttachFileInput')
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
function hideToast() {
  if (toastTimer) {
    clearTimeout(toastTimer)
    toastTimer = null
  }
  el.toast?.classList.remove('is-visible')
}

function showToast(msg, ms = 3000, tone = 'auto') {
  if (!el.toast) return
  const text = String(msg ?? '')
  const resolvedTone =
    tone !== 'auto'
      ? tone
      : /(失败|错误|无法|拒绝|超时|异常|上限|无效|缺少)/.test(text)
        ? 'error'
        : /(已创建|已发送|已保存|已更新|已复制|已完成|已恢复|已通知|已刷新)/.test(text)
          ? 'success'
          : 'info'
  if (el.toastMsg) {
    el.toastMsg.textContent = text
  } else {
    el.toast.textContent = text
  }
  el.toast.dataset.tone = resolvedTone
  el.toast.classList.add('is-visible')
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => hideToast(), ms)
}
el.btnCloseToast?.addEventListener('click', (e) => {
  e.stopPropagation()
  hideToast()
})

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

function closeContextMenu() {
  state.contextMenuOpen = false
  if (el.contextMenu) {
    el.contextMenu.classList.remove('is-open')
    el.contextMenu.innerHTML = ''
  }
}

function setFocusedBot(botKey) {
  if (state.focusedBotKey === botKey) return
  state.focusedBotKey = botKey
  // Lightweight DOM class update without full canvas rebuild
  el.nodesLayer.querySelectorAll('[data-bot-key]').forEach((node) => {
    node.classList.toggle('is-focused', node.dataset.botKey === botKey)
  })
}

function getExpandedSets() {
  return {
    expandedHistorySet: new Set(state.layout.expandedHistoryBots || []),
    expandedChatsSet: new Set(state.layout.expandedChatsBots || []),
    hiddenChatIdsSet: new Set(state.layout.hiddenChatIds || [])
  }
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

let layoutSaveInFlight = false
let layoutSaveQueued = false

function flushLayoutToWorkerNow() {
  if (state.demoMode || !hasOrca) return
  if (layoutSaveInFlight) {
    layoutSaveQueued = true
    return
  }
  layoutSaveInFlight = true
  layoutSaveQueued = false
  const payload = normalizeScene(state.layout)
  requestWorker('swarm.saveLayout', { layout: payload })
    .then((res) => {
      if (res?.ok && res.layout && typeof res.layout.updatedAt === 'number') {
        if (res.layout.updatedAt > (state.layout.updatedAt || 0) && !state.drag) {
          state.layout.updatedAt = res.layout.updatedAt
          if (state.liveLayout) state.liveLayout.updatedAt = res.layout.updatedAt
        }
      }
    })
    .catch(() => {})
    .finally(() => {
      layoutSaveInFlight = false
      if (layoutSaveQueued) {
        layoutSaveQueued = false
        flushLayoutToWorkerNow()
      }
    })
}

function persistLayoutNow() {
  if (state.demoMode) return
  if (state.saveTimer) {
    clearTimeout(state.saveTimer)
    state.saveTimer = null
  }
  state.layout.updatedAt = Math.max(Date.now(), (state.layout.updatedAt || 0) + 1)
  const snap = normalizeScene(state.layout)
  state.liveLayout = snap
  if (state.docSession) {
    try { state.docSession.change(snap) } catch { /* read-only */ }
  }
  flushLayoutToWorkerNow()
}

function persistLayoutDebounced() {
  if (state.demoMode) return
  state.layout.updatedAt = Math.max(Date.now(), (state.layout.updatedAt || 0) + 1)
  const snap = normalizeScene(state.layout)
  state.liveLayout = snap
  if (state.docSession) {
    try { state.docSession.change(snap) } catch { /* read-only */ }
  }
  if (state.saveTimer) clearTimeout(state.saveTimer)
  state.saveTimer = setTimeout(() => {
    state.saveTimer = null
    flushLayoutToWorkerNow()
  }, 80)
}

function hasValidPos(pos) {
  return Boolean(pos && typeof pos.x === 'number' && typeof pos.y === 'number' && Number.isFinite(pos.x) && Number.isFinite(pos.y))
}

function ensureBotPositions(bots) {
  if (!bots || bots.length === 0) return
  const missing = bots.filter((b) => !hasValidPos(state.layout.positions[b.key]))
  // NEVER alter or run collision auto-rearrange on already-saved user coordinates during refresh!
  if (missing.length === 0) return

  const { expandedHistorySet, expandedChatsSet, hiddenChatIdsSet } = getExpandedSets()

  if (missing.length === bots.length) {
    const { positions } = computeAutoLayout(
      bots,
      state.layout.nodeDomains,
      expandedHistorySet,
      state.settings.showSettledWorkers,
      state.viewStyle,
      expandedChatsSet,
      hiddenChatIdsSet
    )
    state.layout.positions = positions
    persistLayoutNow()
    return
  }

  // Brand-new bot(s) appeared: place ONLY the missing bot(s) in open space without moving any existing bot!
  const { positions: autoCandidates } = computeAutoLayout(
    bots,
    state.layout.nodeDomains,
    expandedHistorySet,
    state.settings.showSettledWorkers,
    state.viewStyle,
    expandedChatsSet,
    hiddenChatIdsSet
  )
  const existingBoxes = bots
    .filter((b) => hasValidPos(state.layout.positions[b.key]))
    .map((b) =>
      getBotBoundingBox(
        b,
        state.layout.positions[b.key],
        state.viewStyle,
        expandedHistorySet,
        state.settings.showSettledWorkers,
        expandedChatsSet,
        hiddenChatIdsSet
      )
    )
  const overlapsExisting = (box) =>
    existingBoxes.some(
      (eb) =>
        box.x < eb.x + eb.w + 24 &&
        box.x + box.w + 24 > eb.x &&
        box.y < eb.y + eb.h + 24 &&
        box.y + box.h + 24 > eb.y
    )

  for (const b of missing) {
    const cand = autoCandidates[b.key] || { x: 100, y: 120 }
    let placed = { x: Math.round(cand.x), y: Math.round(cand.y) }
    let box = getBotBoundingBox(
      b,
      placed,
      state.viewStyle,
      expandedHistorySet,
      state.settings.showSettledWorkers,
      expandedChatsSet,
      hiddenChatIdsSet
    )
    if (overlapsExisting(box)) {
      const maxRight = existingBoxes.reduce((acc, eb) => Math.max(acc, eb.x + eb.w), 60)
      const minTop = existingBoxes.reduce((acc, eb) => Math.min(acc, eb.y), 100)
      placed = { x: Math.round(maxRight + 48), y: Math.round(minTop) }
      box = getBotBoundingBox(
        b,
        placed,
        state.viewStyle,
        expandedHistorySet,
        state.settings.showSettledWorkers,
        expandedChatsSet,
        hiddenChatIdsSet
      )
    }
    state.layout.positions[b.key] = placed
    existingBoxes.push(box)
  }
  persistLayoutNow()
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
      if (state.chatModalBotKey) {
        const openBot = findBot(state.chatModalBotKey)
        if (openBot) patchChatModalHeader(openBot)
      }
    }
  } catch { /* non-fatal */ }
}

async function prefetchMascotAvatarsInBackground() {
  if (!hasOrca) return
  const missing = (state.mascotIds || []).filter((k) => k && !state.avatarCache[k])
  if (missing.length === 0) return
  // Fetch in small batches of 8 so each IPC frame stays tiny (< 70 KiB)
  for (let i = 0; i < missing.length; i += 8) {
    const chunk = missing.slice(i, i + 8)
    try {
      const res = await requestWorker('swarm.getAvatars', { keys: chunk })
      if (res?.avatars) {
        Object.assign(state.avatarCache, res.avatars)
        if (state.createModalOpen) patchCreateBotAvatarPreview()
      }
    } catch { /* ignore */ }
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
  if (!options.silent) {
    persistLayoutNow()
    showToast(normalized === 'card' ? '已切换为企业卡片风格' : '已切换为极简头像风格')
  }
  renderCanvas()
  if (!options.skipFit) fitToView()
}

function applyCollisionAvoidance(anchorKey, basePositions = null) {
  const bots = state.snapshot?.bots || []
  if (bots.length < 2) return
  const { expandedHistorySet, expandedChatsSet, hiddenChatIdsSet } = getExpandedSets()
  state.layout.positions = resolveCollisions(basePositions || state.layout.positions, bots, {
    anchorKey,
    expandedHistorySet,
    showSettledDefault: state.settings.showSettledWorkers,
    viewStyle: state.viewStyle,
    expandedChatsSet,
    hiddenChatIdsSet
  })
}

function getBotZoneKey(botKey) {
  if (!botKey) return null
  const bot = findBot(botKey)
  if (!bot) return state.layout.nodeDomains?.[botKey] || null
  return state.layout.nodeDomains?.[bot.key] || bot.host || 'local'
}

function setDraggingClasses(dragKey, active) {
  el.viewport.classList.toggle('is-dragging-bot', Boolean(active))
  const nodes = el.nodesLayer.querySelectorAll(
    '[data-bot-key], [data-chat-bot], [data-toggle-chats], [data-worker-bot], [data-subagent-bot]'
  )
  nodes.forEach((node) => {
    const owner =
      node.dataset.botKey ||
      node.dataset.chatBot ||
      node.dataset.toggleChats ||
      node.dataset.workerBot ||
      node.dataset.subagentBot
    node.classList.toggle('is-dragging', Boolean(active && owner === dragKey))
  })
  const dragZoneKey = active ? getBotZoneKey(dragKey) : null
  el.groupsLayer.querySelectorAll('.orca-auto-zone[data-auto-zone-key]').forEach((zoneEl) => {
    zoneEl.classList.toggle(
      'is-expanding',
      Boolean(active && dragZoneKey && zoneEl.dataset.autoZoneKey === dragZoneKey)
    )
  })
}

function bindCustomGroupEvents() {
  // Custom group frame controls (idempotent across in-place zone patches)
  el.groupsLayer.querySelectorAll('[data-group-drag]').forEach((hdr) => {
    if (hdr.dataset.groupBound) return
    hdr.dataset.groupBound = '1'
    hdr.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return
      e.stopPropagation()
      const g = state.layout.groups.find((x) => x.id === hdr.dataset.groupDrag)
      if (g) state.drag = { kind: 'group-move', id: g.id, startClientX: e.clientX, startClientY: e.clientY, origX: g.x, origY: g.y, moved: false }
    })
  })
  el.groupsLayer.querySelectorAll('[data-group-resize]').forEach((handle) => {
    if (handle.dataset.groupBound) return
    handle.dataset.groupBound = '1'
    handle.addEventListener('mousedown', (e) => {
      e.stopPropagation()
      const g = state.layout.groups.find((x) => x.id === handle.dataset.groupResize)
      if (g) state.drag = { kind: 'group-resize', id: g.id, startClientX: e.clientX, startClientY: e.clientY, origW: g.width, origH: g.height, moved: false }
    })
  })
  el.groupsLayer.querySelectorAll('[data-group-rename]').forEach((span) => {
    if (span.dataset.groupBound) return
    span.dataset.groupBound = '1'
    span.addEventListener('dblclick', (e) => {
      e.stopPropagation()
      const g = state.layout.groups.find((x) => x.id === span.dataset.groupRename)
      if (!g) return
      const next = window.prompt('分组名称', g.title)
      if (next && next.trim()) { g.title = next.trim().slice(0, 60); persistLayoutNow(); renderCanvas() }
    })
  })
  el.groupsLayer.querySelectorAll('[data-group-del]').forEach((btn) => {
    if (btn.dataset.groupBound) return
    btn.dataset.groupBound = '1'
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      state.layout.groups = state.layout.groups.filter((g) => g.id !== btn.dataset.groupDel)
      persistLayoutNow()
      renderCanvas()
    })
  })
}

function renderZonesAndEdges(bots, mergedEdges, satellites) {
  const { expandedHistorySet, expandedChatsSet, hiddenChatIdsSet } = getExpandedSets()
  const { branchLinks, obstacles } = satellites

  // 1. Auto Host/Domain Zone Containers (passive visual overlay, auto-expanding live in-place)
  //    + Custom User Group Frames
  const autoZones = state.showAutoZones
    ? computeZonesAroundPositions(
        bots,
        state.layout.positions,
        state.layout.nodeDomains,
        expandedHistorySet,
        state.settings.showSettledWorkers,
        state.viewStyle,
        expandedChatsSet,
        hiddenChatIdsSet
      )
    : []

  const activeDragZoneKey =
    state.drag?.kind === 'bot' && state.drag.dragStarted ? getBotZoneKey(state.drag.key) : null
  const customGroups = state.layout.groups || []
  const existingAutoZoneEls = Array.from(el.groupsLayer.querySelectorAll('.orca-auto-zone[data-auto-zone-key]'))
  const existingCustomGroupEls = Array.from(el.groupsLayer.querySelectorAll('.orca-group-frame[data-group-id]'))
  const autoZoneMap = new Map(existingAutoZoneEls.map((node) => [node.dataset.autoZoneKey, node]))
  const customGroupMap = new Map(existingCustomGroupEls.map((node) => [node.dataset.groupId, node]))

  const canPatchGroupsLayer =
    el.groupsLayer.children.length === autoZones.length + customGroups.length &&
    existingAutoZoneEls.length === autoZones.length &&
    existingCustomGroupEls.length === customGroups.length &&
    autoZones.every((z) => autoZoneMap.has(z.key)) &&
    customGroups.every((g) => customGroupMap.has(g.id))

  if (canPatchGroupsLayer) {
    for (const z of autoZones) {
      const zoneEl = autoZoneMap.get(z.key)
      zoneEl.style.left = `${z.x}px`
      zoneEl.style.top = `${z.y}px`
      zoneEl.style.width = `${z.width}px`
      zoneEl.style.height = `${z.height}px`
      zoneEl.classList.toggle('is-expanding', Boolean(activeDragZoneKey && z.key === activeDragZoneKey))
      const titleEl = zoneEl.querySelector('.orca-zone-title')
      if (titleEl && titleEl.textContent !== z.title) titleEl.textContent = z.title
      const countEl = zoneEl.querySelector('.orca-zone-count')
      const nextCount = String(z.count)
      if (countEl && countEl.textContent !== nextCount) countEl.textContent = nextCount
    }
    for (const g of customGroups) {
      const grpEl = customGroupMap.get(g.id)
      grpEl.style.left = `${g.x}px`
      grpEl.style.top = `${g.y}px`
      grpEl.style.width = `${g.width}px`
      grpEl.style.height = `${g.height}px`
      const renameEl = grpEl.querySelector('[data-group-rename]')
      if (renameEl && renameEl.textContent !== g.title) renameEl.textContent = g.title
    }
  } else {
    const autoZoneHtml = autoZones
      .map(
        (z) => `
      <div class="orca-auto-zone${activeDragZoneKey && z.key === activeDragZoneKey ? ' is-expanding' : ''}" data-auto-zone-key="${esc(z.key)}" style="left:${z.x}px;top:${z.y}px;width:${z.width}px;height:${z.height}px">
        <div class="orca-zone-badge">
          <span class="orca-zone-title">${esc(z.title)}</span>
          <span class="orca-zone-count">${z.count}</span>
        </div>
      </div>`
      )
      .join('')

    const customGroupHtml = customGroups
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
    bindCustomGroupEvents()
  }

  // 2. SVG Edges & Tree Branches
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
    const cls = [
      'orca-branch-path',
      lnk.active ? 'is-active' : '',
      lnk.needsYou ? 'is-needs' : '',
      lnk.tier ? `tier-${lnk.tier}` : ''
    ].filter(Boolean).join(' ')
    svgParts.push(`<path class="${cls}" d="${buildBranchPath(lnk)}" />`)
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
    const srcHasBottomChildren = Boolean(
      srcBotObj &&
        (getVisibleChatsForBot(srcBotObj, expandedChatsSet, hiddenChatIdsSet).visibleChats.length > 0 ||
          getVisibleWorkersForBot(srcBotObj, expandedHistorySet, state.settings.showSettledWorkers).length > 0 ||
          (srcBotObj.directSubagents || []).length > 0)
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
      srcHasBottomChildren,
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
}

function applyLiveDragFrame(dragKey, targetX, targetY, basePositions) {
  const bots = state.snapshot?.bots || []
  if (bots.length === 0) return
  const candidate = {}
  for (const [k, v] of Object.entries(basePositions || state.layout.positions)) {
    if (v) candidate[k] = { x: v.x, y: v.y }
  }
  candidate[dragKey] = { x: targetX, y: targetY }

  const { expandedHistorySet, expandedChatsSet, hiddenChatIdsSet } = getExpandedSets()
  state.layout.positions = resolveCollisions(candidate, bots, {
    anchorKey: dragKey,
    expandedHistorySet,
    showSettledDefault: state.settings.showSettledWorkers,
    viewStyle: state.viewStyle,
    expandedChatsSet,
    hiddenChatIdsSet
  })

  const satellites = computeSatelliteLayout(
    bots,
    state.layout.positions,
    expandedHistorySet,
    state.settings.showSettledWorkers,
    state.viewStyle,
    expandedChatsSet,
    hiddenChatIdsSet
  )

  // Patch existing DOM left/top in-place so non-dragged nodes animate smoothly via CSS transitions!
  el.nodesLayer.querySelectorAll('[data-bot-key]').forEach((node) => {
    const p = state.layout.positions[node.dataset.botKey]
    if (p) {
      node.style.left = `${p.x}px`
      node.style.top = `${p.y}px`
    }
  })
  el.nodesLayer.querySelectorAll('.orca-chat-chip').forEach((node) => {
    const cp = satellites.chatPositions[`${node.dataset.chatBot}::${node.dataset.chatId}`]
    if (cp) {
      node.style.left = `${cp.x}px`
      node.style.top = `${cp.y}px`
    }
  })
  const foldByBot = new Map(satellites.chatFoldChips.map((fc) => [fc.botKey, fc]))
  el.nodesLayer.querySelectorAll('[data-toggle-chats]').forEach((node) => {
    const fc = foldByBot.get(node.dataset.toggleChats)
    if (fc) {
      node.style.left = `${fc.x}px`
      node.style.top = `${fc.y}px`
    }
  })
  el.nodesLayer.querySelectorAll('.orca-worker-chip').forEach((node) => {
    const wp = satellites.workerPositions[node.dataset.workerId]
    if (wp) {
      node.style.left = `${wp.x}px`
      node.style.top = `${wp.y}px`
    }
  })
  el.nodesLayer.querySelectorAll('.orca-subagent-pill').forEach((node) => {
    const spSub = satellites.subagentPositions[node.dataset.subagentId]
    if (spSub) {
      node.style.left = `${spSub.x}px`
      node.style.top = `${spSub.y}px`
    }
  })

  renderZonesAndEdges(bots, buildMergedEdges(), satellites)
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
    if (el.emptyStateDesc) el.emptyStateDesc.textContent = '正在同步本机与已配对主机的全部 Bot、聊天与子 Worker。'
    if (el.emptyStateActions) el.emptyStateActions.style.display = 'none'
  } else if (bots.length === 0) {
    el.emptyState.classList.add('is-visible')
    if (el.emptyStateTitle) el.emptyStateTitle.textContent = '尚未发现运行中的 Orca Bot'
    if (el.emptyStateDesc) el.emptyStateDesc.textContent = '点击右上角「＋ 新建」或右键空白画布创建新的 Bot。'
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

  const { expandedHistorySet, expandedChatsSet, hiddenChatIdsSet } = getExpandedSets()
  const satellites = computeSatelliteLayout(
    bots,
    state.layout.positions,
    expandedHistorySet,
    state.settings.showSettledWorkers,
    state.viewStyle,
    expandedChatsSet,
    hiddenChatIdsSet
  )
  const { chatPositions, chatFoldChips, workerPositions, subagentPositions } = satellites

  renderZonesAndEdges(bots, mergedEdges, satellites)

  // 3. Render Bot Nodes + Chat Nodes + Fold Chips + Worker Chips + Subagent Pills
  const nodeParts = []

  for (const bot of bots) {
    const pos = state.layout.positions[bot.key] || { x: 100, y: 120 }
    const isFocused = state.focusedBotKey === bot.key
    const isModalOpen = state.chatModalBotKey === bot.key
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
        <div class="orca-bot-card ${glowClass} ${bot.paused ? 'is-paused' : ''} ${isModalOpen ? 'is-selected' : ''} ${isFocused ? 'is-focused' : ''} ${isConnectTarget ? 'is-connect-target' : ''}"
          data-bot-key="${esc(bot.key)}"
          tabindex="0"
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
        <div class="orca-bot-token ${glowClass} ${bot.paused ? 'is-paused' : ''} ${isModalOpen ? 'is-selected' : ''} ${isFocused ? 'is-focused' : ''} ${isConnectTarget ? 'is-connect-target' : ''}"
          data-bot-key="${esc(bot.key)}"
          tabindex="0"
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

    // Tier 2: Non-Home Chat Chips (Home is opened directly by clicking the Bot card)
    const { visibleChats } = getVisibleChatsForBot(bot, expandedChatsSet, hiddenChatIdsSet)
    const activeWorkerChatIds = new Set(
      (bot.workers || []).filter((w) => w.isActive && w.chatId).map((w) => w.chatId)
    )
    for (const chat of visibleChats) {
      if (chat.home) continue
      const cp = chatPositions[`${bot.key}::${chat.id}`]
      if (!cp) continue
      const isLive = chat.state === 'working' || activeWorkerChatIds.has(chat.id)
      const isNeeds = (chat.needsYouCount || 0) > 0 || chat.state === 'blocked'
      const isChatSelected = state.chatModalBotKey === bot.key && state.selectedChatId === chat.id && state.chatModalView === 'chat'
      const leadIcon = `<span class="orca-chat-status-dot ${isNeeds ? 'is-needs' : isLive ? 'is-live' : ''}"></span>`
      const delBtn = `<button type="button" class="orca-chat-del-btn" data-del-chat-bot="${esc(bot.key)}" data-del-chat-id="${esc(chat.id)}" title="删除或隐藏此聊天">×</button>`

      nodeParts.push(`
        <div class="orca-chat-chip ${isLive ? 'is-live' : ''} ${isNeeds ? 'is-needs' : ''} ${isChatSelected ? 'is-selected' : ''}"
          data-chat-bot="${esc(bot.key)}"
          data-chat-id="${esc(chat.id)}"
          style="left:${cp.x}px;top:${cp.y}px"
          title="${esc(chat.title)}">
          ${leadIcon}
          <span class="orca-chat-chip-title">${esc(chat.title)}</span>
          ${delBtn}
        </div>
      `)
    }

    // Tier 3: Worker Chips & Tier 4: Subagent Pills
    for (const w of bot.workers || []) {
      const wp = workerPositions[w.id]
      if (!wp) continue
      const wSel = state.chatModalBotKey === bot.key && state.chatModalView === 'worker' && state.chatModalEntityId === w.id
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
          data-worker-bot="${esc(bot.key)}"
          style="left:${wp.x}px;top:${wp.y}px"
          title="Worker (${esc(w.agent)}): ${esc(w.title)}">
          <span class="orca-worker-chip-dot" style="background:${dotCol}"></span>
          <span class="orca-worker-chip-title">${esc(w.title)}</span>
        </div>
      `)

      for (const sub of w.subagents || []) {
        const spSub = subagentPositions[sub.id]
        if (!spSub) continue
        const sSel = state.chatModalBotKey === bot.key && state.chatModalView === 'subagent' && state.chatModalEntityId === sub.id
        nodeParts.push(`
          <div class="orca-subagent-pill ${sub.status === 'working' ? 'is-working' : ''} ${sSel ? 'is-selected' : ''}"
            data-subagent-id="${esc(sub.id)}"
            data-subagent-bot="${esc(bot.key)}"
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
      const sSel = state.chatModalBotKey === bot.key && state.chatModalView === 'subagent' && state.chatModalEntityId === sub.id
      nodeParts.push(`
        <div class="orca-subagent-pill ${sub.status === 'working' ? 'is-working' : ''} ${sSel ? 'is-selected' : ''}"
          data-subagent-id="${esc(sub.id)}"
          data-subagent-bot="${esc(bot.key)}"
          style="left:${spSub.x}px;top:${spSub.y}px">
          <span class="orca-subagent-dot"></span>
          <span class="orca-subagent-name">${esc(sub.role)}</span>
        </div>
      `)
    }
  }

  // Overflow `+N 个聊天` / `收起聊天` chips
  for (const fc of chatFoldChips) {
    const label = fc.isExpanded ? '收起多余聊天' : `+${fc.hiddenCount} 个聊天`
    nodeParts.push(`
      <button type="button" class="orca-chat-more-chip"
        data-toggle-chats="${esc(fc.botKey)}"
        style="left:${fc.x}px;top:${fc.y}px"
        title="${fc.isExpanded ? '收起至默认 4 条聊天' : `展开全部 ${fc.hiddenCount} 个折叠聊天`}">
        <span>${esc(label)}</span>
      </button>
    `)
  }

  el.nodesLayer.innerHTML = nodeParts.join('')
  bindCanvasEvents()
  applyTransformNow()
}

function fitToView() {
  const bots = state.snapshot?.bots || []
  if (bots.length === 0) return
  const m = getNodeMetrics(state.viewStyle)
  const { expandedHistorySet, expandedChatsSet, hiddenChatIdsSet } = getExpandedSets()
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const b of bots) {
    const p = state.layout.positions[b.key]
    if (!p) continue
    const fp = computeBotTreeFootprint(
      b,
      expandedHistorySet,
      state.settings.showSettledWorkers,
      state.viewStyle,
      expandedChatsSet,
      hiddenChatIdsSet
    )
    minX = Math.min(minX, p.x - m.padX)
    minY = Math.min(minY, p.y - m.padTop)
    maxX = Math.max(maxX, p.x + m.nodeW + fp.extraRight + m.padX)
    maxY = Math.max(maxY, p.y + m.nodeH + fp.extraHeight + m.padBottom)
  }
  if (!Number.isFinite(minX)) return
  const rect = el.viewport.getBoundingClientRect()
  const drawerOffset = state.selected?.kind === 'edge' ? 438 : 0
  const availW = Math.max(320, rect.width - drawerOffset - 80)
  const availH = Math.max(240, rect.height - 110)
  const bw = Math.max(220, maxX - minX)
  const bh = Math.max(180, maxY - minY)
  const scale = Math.min(1.06, Math.max(0.32, Math.min(availW / bw, availH / bh)))
  state.scale = scale
  state.tx = Math.round((rect.width - drawerOffset - bw * scale) / 2 - minX * scale)
  state.ty = Math.round((rect.height - bh * scale) / 2 - minY * scale + 16)
  applyTransformNow()
}

// ===== Right-Click Context Menus =====
function showContextMenu(clientX, clientY, headerText, items) {
  setMoreMenu(false)
  const parts = []
  if (headerText) {
    parts.push(`<div class="orca-ctx-header">${esc(headerText)}</div>`)
  }
  items.forEach((item, idx) => {
    if (item.sep) {
      parts.push('<div class="orca-menu-sep"></div>')
      return
    }
    parts.push(`
      <button type="button" class="orca-ctx-item ${item.danger ? 'danger' : ''}" data-ctx-idx="${idx}">
        <span class="orca-ctx-item-left">
          ${item.icon ? `<span class="orca-ctx-ico">${item.icon}</span>` : ''}
          <span>${esc(item.label)}</span>
        </span>
        ${item.kbd ? `<kbd class="orca-kbd">${esc(item.kbd)}</kbd>` : ''}
      </button>
    `)
  })
  el.contextMenu.innerHTML = parts.join('')
  el.contextMenu.classList.add('is-open')
  state.contextMenuOpen = true

  // Measure and clamp inside viewport
  const mw = el.contextMenu.offsetWidth || 210
  const mh = el.contextMenu.offsetHeight || 180
  const left = Math.max(10, Math.min(window.innerWidth - mw - 10, clientX))
  const top = Math.max(10, Math.min(window.innerHeight - mh - 10, clientY))
  el.contextMenu.style.left = `${left}px`
  el.contextMenu.style.top = `${top}px`

  el.contextMenu.querySelectorAll('[data-ctx-idx]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      const idx = Number(btn.dataset.ctxIdx)
      const action = items[idx]?.action
      closeContextMenu()
      if (action) action()
    })
  })
}

function openBotContextMenu(botKey, clientX, clientY) {
  const bot = findBot(botKey)
  if (!bot) return
  setFocusedBot(bot.key)
  showContextMenu(clientX, clientY, `${bot.name} · ${bot.host}`, [
    {
      icon: SVG_HOME_ICON,
      label: '打开主对话 (Home)',
      action: () => openBotChatModal(bot.key)
    },
    {
      icon: '＋',
      label: '新建聊天',
      kbd: 'N',
      action: () => openAgentPicker(bot.key)
    },
    {
      icon: '↗',
      label: '发起连线',
      action: () => startWireFromBot(bot)
    },
    {
      icon: '⚙',
      label: '编辑配置',
      action: () => openBotChatModal(bot.key, null, 'config')
    },
    { sep: true },
    {
      icon: '⧉',
      label: '在 Orca 中打开',
      action: () => void openBotInOrcaNative(bot, null)
    }
  ])
}

function openChatContextMenu(botKey, chatId, clientX, clientY) {
  const bot = findBot(botKey)
  const chat = bot?.chats?.find((c) => c.id === chatId)
  if (!bot || !chat) return
  setFocusedBot(bot.key)
  const items = [
    {
      icon: '💬',
      label: '打开此聊天',
      action: () => openBotChatModal(bot.key, chat.id)
    },
    {
      icon: '＋',
      label: `在「${bot.name}」新建聊天`,
      kbd: 'N',
      action: () => openAgentPicker(bot.key)
    },
    {
      icon: '⧉',
      label: '在 Orca 中打开',
      action: () => void openBotInOrcaNative(bot, chat.id)
    }
  ]
  if (!chat.home) {
    items.push({ sep: true })
    items.push({
      icon: '×',
      label: '删除 / 隐藏聊天',
      danger: true,
      action: () => openDeleteChatModal(bot.key, chat.id)
    })
  }
  showContextMenu(clientX, clientY, `${bot.name} / ${chat.title}`, items)
}

function openBlankContextMenu(clientX, clientY) {
  showContextMenu(clientX, clientY, 'Bots Swarm 画布', [
    {
      icon: '＋',
      label: '新建 Bot',
      action: () => openCreateBotModal()
    },
    { sep: true },
    {
      icon: '⊡',
      label: '适配全图',
      kbd: '⌘0',
      action: () => fitToView()
    },
    {
      icon: '↻',
      label: '刷新',
      action: () => void refreshLiveSnapshot()
    }
  ])
}

function startWireFromBot(bot) {
  const av = getAvatarRect(state.layout.positions[bot.key] || { x: 100, y: 120 }, state.viewStyle)
  state.wire = {
    sourceKey: bot.key,
    x1: av.x + av.w,
    y1: av.y + av.h / 2,
    x2: av.x + av.w + 56,
    y2: av.y + av.h / 2,
    hoverTargetKey: null
  }
  el.viewport.classList.add('is-connecting')
  showToast(`请点击或拖到目标 Bot 卡片以建立来自「${bot.name}」的连线`)
  renderCanvas()
}

async function openBotInOrcaNative(bot, chatId) {
  const cid = chatId || bot.chats?.find((c) => c.home)?.id || bot.chats?.[0]?.id
  if (!cid) return showToast('该 Bot 暂无可打开的对话')
  if (!hasOrca) return showToast(`预览模式：将在 Orca 中打开 ${bot.name}`)
  const res = await requestWorker('swarm.focusTarget', {
    kind: 'bot-chat',
    botName: bot.name,
    chatId: cid,
    environment: bot.environment
  }).catch((e) => ({ message: String(e) }))
  showToast(res.message)
}

// ===== Centered Large Single-Chat / Worker / Subagent / Config Modal =====
function stopChatPolling() {
  if (state.chatPollTimer) {
    clearInterval(state.chatPollTimer)
    state.chatPollTimer = null
  }
  state.chatPollInFlight = false
  if (state.elapsedTicker) {
    clearInterval(state.elapsedTicker)
    state.elapsedTicker = null
  }
}

function ensureElapsedTickerRunning() {
  if (state.elapsedTicker) return
  state.elapsedTicker = setInterval(() => {
    if (!state.chatModalBotKey) {
      clearInterval(state.elapsedTicker)
      state.elapsedTicker = null
      return
    }
    const spans = el.chatModal.querySelectorAll('[data-live-elapsed-from]')
    if (spans.length === 0) return
    const now = Date.now()
    spans.forEach((sp) => {
      if (sp.dataset.liveActive !== '1') return
      const startMs = Number(sp.dataset.liveElapsedFrom)
      if (Number.isFinite(startMs) && startMs > 0) {
        sp.textContent = formatElapsedDuration(Math.max(0, now - startMs))
      }
    })
  }, 1000)
}

function syncComposerActionButtons() {
  const sendBtn =
    document.getElementById('btnSendChat') ||
    document.getElementById('btnSendWorkerMsg') ||
    document.getElementById('btnSendDraftChat')
  const stopBtn = document.getElementById('btnStopSession')
  if (!sendBtn) return
  const inp = document.getElementById('chatComposerInput')
  const hasContent = Boolean((inp?.value || '').trim()) || state.pendingAttachments.length > 0
  const isBusy = state.chatSending || state.workerSending
  if (stopBtn) {
    const showStop = stopBtn.dataset.canStop === '1' && !hasContent && !isBusy
    stopBtn.style.display = showStop ? 'inline-flex' : 'none'
    sendBtn.style.display = showStop ? 'none' : 'inline-flex'
  }
  if (state.chatModalView === 'chat') {
    sendBtn.disabled = !state.selectedChatId || state.chatSending
  } else if (state.chatModalView === 'draft-chat') {
    sendBtn.disabled = state.chatSending || !hasContent
  } else if (state.chatModalView === 'worker') {
    sendBtn.disabled = state.workerSending
  }
}

function closeChatModal() {
  stopChatPolling()
  state.chatModalBotKey = null
  state.chatModalEntityId = null
  state.chatModalReturnView = null
  state.draftChatAgent = null
  state.draftChatAgentName = null
  state.draftChatBody = ''
  state.workerHistory = null
  state.workerLoading = false
  state.workerSending = false
  state.chatLoading = false
  state.chatSending = false
  state.modalMountKey = null
  state.lastStreamSignature = null
  state.lastHeaderSignature = null
  state.lastRunningPillSignature = null
  state.optimisticPending = null
  state.hasUnreadBelow = false
  state.pendingAttachments = []
  el.chatModalBackdrop.classList.remove('is-open')
  renderCanvas()
}

function openImageLightbox(src, caption = '') {
  if (!src || !el.imageLightboxBackdrop || !el.imageLightboxImg) return
  el.imageLightboxImg.src = src
  el.imageLightboxImg.alt = caption || '图片预览'
  if (el.imageLightboxCap) el.imageLightboxCap.textContent = caption || '图片预览'
  el.imageLightboxBackdrop.classList.add('is-open')
  state.lightboxOpen = true
}

function closeImageLightbox() {
  if (!el.imageLightboxBackdrop) return
  el.imageLightboxBackdrop.classList.remove('is-open')
  if (el.imageLightboxImg) el.imageLightboxImg.removeAttribute('src')
  state.lightboxOpen = false
}

function fmtFileSize(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function estimateBase64Bytes(b64) {
  if (!b64) return 0
  const clean = b64.replace(/\s+/g, '')
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding)
}

function replaceFileExt(fileName, newExt) {
  const idx = fileName.lastIndexOf('.')
  if (idx > 0) return `${fileName.slice(0, idx)}${newExt}`
  return `${fileName}${newExt}`
}

const MAX_UPLOAD_ATTACHMENT_BYTES = 8 * 1024 * 1024 // 8 MiB supported via chunked IPC upload
const AUTO_COMPRESS_IMAGE_THRESHOLD_BYTES = 7.5 * 1024 * 1024 // Only compress ultra-huge > 7.5 MiB raw images
const MAX_IPC_IMAGE_DIM = 3840
const UPLOAD_CHUNK_BASE64_LEN = 96 * 1024 // 98,304 base64 chars (~72 KB raw) -> every IPC request stays < 105 KB

function loadImageElementFromDataUrl(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('无法解码图片内容'))
    img.src = dataUrl
  })
}

async function compressImageDataUrlIfNeeded(dataUrl, fileName, mimeType) {
  const commaIdx = dataUrl.indexOf(',')
  const origB64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl
  const origBytes = estimateBase64Bytes(origB64)
  const isAnimatedOrVector =
    /image\/(gif|svg\+xml)/i.test(mimeType || '') || /\.(gif|svg)$/i.test(fileName || '')
  if (isAnimatedOrVector || origBytes <= AUTO_COMPRESS_IMAGE_THRESHOLD_BYTES) {
    return {
      dataUrl,
      dataBase64: origB64,
      fileName,
      mimeType: mimeType || 'image/png',
      sizeBytes: origBytes,
      compressed: false
    }
  }

  const img = await loadImageElementFromDataUrl(dataUrl)
  const natW = img.naturalWidth || img.width || 0
  const natH = img.naturalHeight || img.height || 0
  if (natW === 0 || natH === 0) {
    return {
      dataUrl,
      dataBase64: origB64,
      fileName,
      mimeType: mimeType || 'image/png',
      sizeBytes: origBytes,
      compressed: false
    }
  }

  let scale = Math.min(1, MAX_IPC_IMAGE_DIM / Math.max(natW, natH))
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    return {
      dataUrl,
      dataBase64: origB64,
      fileName,
      mimeType: mimeType || 'image/png',
      sizeBytes: origBytes,
      compressed: false
    }
  }

  const encodeCandidate = (targetScale, format, quality) => {
    const w = Math.max(1, Math.round(natW * targetScale))
    const h = Math.max(1, Math.round(natH * targetScale))
    canvas.width = w
    canvas.height = h
    if (format === 'image/jpeg') {
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, w, h)
    } else {
      ctx.clearRect(0, 0, w, h)
    }
    ctx.drawImage(img, 0, 0, w, h)
    const outUrl = canvas.toDataURL(format, quality)
    const ci = outUrl.indexOf(',')
    const b64 = ci >= 0 ? outUrl.slice(ci + 1) : ''
    const actualMime = outUrl.slice(5, outUrl.indexOf(';')) || format
    return { outUrl, b64, bytes: estimateBase64Bytes(b64), mime: actualMime }
  }

  let preferredFmt = 'image/jpeg'
  try {
    const probe = encodeCandidate(scale, 'image/webp', 0.9)
    if (probe.mime === 'image/webp' && probe.bytes > 0) preferredFmt = 'image/webp'
  } catch { /* fallback to jpeg */ }

  let best = encodeCandidate(scale, preferredFmt, 0.9)
  const qualities = [0.84, 0.76, 0.68]
  for (const q of qualities) {
    if (best.bytes <= AUTO_COMPRESS_IMAGE_THRESHOLD_BYTES) break
    best = encodeCandidate(scale, preferredFmt, q)
  }
  while (best.bytes > AUTO_COMPRESS_IMAGE_THRESHOLD_BYTES && scale > 0.35) {
    scale *= 0.8
    best = encodeCandidate(scale, 'image/jpeg', 0.8)
  }

  const outExt = best.mime === 'image/webp' ? '.webp' : '.jpg'
  return {
    dataUrl: best.outUrl,
    dataBase64: best.b64,
    fileName: replaceFileExt(fileName, outExt),
    mimeType: best.mime,
    sizeBytes: best.bytes,
    compressed: true
  }
}

function renderPendingAttachmentsInner() {
  if (!state.pendingAttachments || state.pendingAttachments.length === 0) return ''
  return state.pendingAttachments
    .map((att) => {
      if (att.isImage && att.previewUrl) {
        return `
          <div class="orca-attach-img-item" title="${esc(att.fileName)} (${esc(fmtFileSize(att.sizeBytes))})">
            <img class="orca-attach-thumb" src="${esc(att.previewUrl)}" alt="${esc(att.fileName)}" data-lightbox-src="${esc(att.previewUrl)}" data-lightbox-cap="${esc(att.fileName)}" />
            <button type="button" class="orca-attach-rm-btn" data-rm-attach="${esc(att.id)}" title="移除附件">×</button>
          </div>
        `
      }
      return `
        <div class="orca-attach-file-item" title="${esc(att.fileName)}">
          <span>📎</span>
          <span class="orca-attach-file-name">${esc(att.fileName)}</span>
          <span class="orca-attach-file-size">${esc(fmtFileSize(att.sizeBytes))}</span>
          <button type="button" class="orca-attach-file-rm" data-rm-attach="${esc(att.id)}" title="移除附件">×</button>
        </div>
      `
    })
    .join('')
}

function patchAttachmentStripUI() {
  const strip = document.getElementById('composerAttachStrip')
  if (!strip) return
  if (state.pendingAttachments.length === 0) {
    strip.style.display = 'none'
    strip.innerHTML = ''
    syncComposerActionButtons()
    return
  }
  strip.style.display = 'flex'
  strip.innerHTML = renderPendingAttachmentsInner()
  syncComposerActionButtons()
  strip.querySelectorAll('[data-rm-attach]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      const id = btn.dataset.rmAttach
      state.pendingAttachments = state.pendingAttachments.filter((a) => a.id !== id)
      patchAttachmentStripUI()
    })
  })
  strip.querySelectorAll('[data-lightbox-src]').forEach((img) => {
    img.addEventListener('click', (e) => {
      e.stopPropagation()
      openImageLightbox(img.dataset.lightboxSrc, img.dataset.lightboxCap || img.alt || '')
    })
  })
}

function addFilesAsPendingAttachments(fileList) {
  const files = Array.from(fileList || [])
  if (files.length === 0) return
  const MAX_RAW_IMAGE_BYTES = 20 * 1024 * 1024
  for (const file of files) {
    if (!file) continue
    const fallbackName = file.name || `pasted-${Date.now()}.png`
    const isImage = /^image\//i.test(file.type) || /\.(png|jpe?g|webp|gif|svg)$/i.test(fallbackName)
    if (isImage && file.size > MAX_RAW_IMAGE_BYTES) {
      showToast(`图片「${fallbackName}」超过 20 MiB 上限，已跳过`, 3600)
      continue
    }
    if (!isImage && file.size > MAX_UPLOAD_ATTACHMENT_BYTES) {
      showToast(`文件「${fallbackName}」超过 8 MiB 上传上限 (${fmtFileSize(file.size)})`, 4000)
      continue
    }

    const reader = new FileReader()
    reader.onerror = () => {
      showToast(`读取附件「${fallbackName}」失败：${reader.error?.message || '文件不可读'}`, 4000)
    }
    reader.onload = async () => {
      try {
        const rawDataUrl = typeof reader.result === 'string' ? reader.result : ''
        if (!rawDataUrl) {
          showToast(`附件「${fallbackName}」读取结果为空`, 3600)
          return
        }
        let finalName = fallbackName
        let finalMime = file.type || (isImage ? 'image/png' : 'application/octet-stream')
        let finalPreviewUrl = isImage ? rawDataUrl : null
        const commaIdx = rawDataUrl.indexOf(',')
        let finalBase64 = commaIdx >= 0 ? rawDataUrl.slice(commaIdx + 1) : rawDataUrl
        let finalBytes = estimateBase64Bytes(finalBase64) || file.size || 0

        if (isImage) {
          const opt = await compressImageDataUrlIfNeeded(rawDataUrl, fallbackName, finalMime)
          finalName = opt.fileName
          finalMime = opt.mimeType
          finalBase64 = opt.dataBase64
          finalPreviewUrl = opt.dataUrl
          finalBytes = opt.sizeBytes
          if (opt.compressed) {
            showToast(`已自动优化超大图片「${fallbackName}」至 ${fmtFileSize(finalBytes)}`, 2400)
          }
          if (finalBytes > MAX_UPLOAD_ATTACHMENT_BYTES) {
            showToast(`图片「${fallbackName}」超过 8 MiB 上传上限 (${fmtFileSize(finalBytes)})`, 4000)
            return
          }
        }

        state.pendingAttachments.push({
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          fileName: finalName,
          mimeType: finalMime,
          sizeBytes: finalBytes,
          isImage,
          dataBase64: finalBase64,
          previewUrl: finalPreviewUrl
        })
        patchAttachmentStripUI()
      } catch (err) {
        showToast(`处理图片「${fallbackName}」失败：${err instanceof Error ? err.message : String(err)}`, 4000)
      }
    }
    reader.readAsDataURL(file)
  }
}

async function uploadSingleAttachmentChunked(env, att) {
  const cleanB64 = String(att.dataBase64 || '')
    .trim()
    .replace(/^data:[^;]+;base64,/i, '')
    .replace(/\s+/g, '')
  if (!cleanB64) {
    return { ok: false, error: '附件内容为空' }
  }

  // Small payload: single-shot IPC request (well under 256 KiB limit)
  if (cleanB64.length <= UPLOAD_CHUNK_BASE64_LEN) {
    return await requestWorker('swarm.uploadChatAttachment', {
      environment: env,
      fileName: att.fileName,
      mimeType: att.mimeType,
      dataBase64: cleanB64
    }).catch((err) => ({ ok: false, error: err instanceof Error ? err.message : String(err) }))
  }

  // Larger payload: split into <= 96 KB base64 slices so every IPC frame stays < 105 KB
  const uploadId = `up_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
  const totalChunks = Math.ceil(cleanB64.length / UPLOAD_CHUNK_BASE64_LEN)
  let lastRes = null
  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
    const start = chunkIndex * UPLOAD_CHUNK_BASE64_LEN
    const slice = cleanB64.slice(start, start + UPLOAD_CHUNK_BASE64_LEN)
    const res = await requestWorker('swarm.uploadChatAttachment', {
      environment: env,
      fileName: att.fileName,
      mimeType: att.mimeType,
      dataBase64: slice,
      uploadId,
      chunkIndex,
      totalChunks
    }).catch((err) => ({ ok: false, error: err instanceof Error ? err.message : String(err) }))
    if (!res || !res.ok) {
      return {
        ok: false,
        error: res?.error || `分片 ${chunkIndex + 1}/${totalChunks} 上传失败`
      }
    }
    lastRes = res
  }
  return lastRes || { ok: false, error: '分片上传未返回路径' }
}

async function uploadPendingAttachmentsAndBuildText(bot, rawText, pendingList) {
  const pending = [...(pendingList || [])]
  if (pending.length === 0) return { ok: true, text: rawText, uploadedPaths: [] }
  const lines = rawText ? [rawText] : []
  const uploadedPaths = []

  for (const att of pending) {
    let uploadedPath = null
    if (state.demoMode || !hasOrca) {
      uploadedPath = `/Users/anner/.orca/chat-scratch/swarm-uploads/${Date.now()}-${att.fileName}`
      if (att.isImage && att.previewUrl) {
        state.imageCache[`${bot.environment}::${uploadedPath}`] = att.previewUrl
        state.imageCache[uploadedPath] = att.previewUrl
      }
    } else {
      const res = await uploadSingleAttachmentChunked(bot.environment, att)
      if (!res || !res.ok || !res.path) {
        return { ok: false, error: `上传附件「${att.fileName}」失败：${res?.error || '未知错误'}` }
      }
      uploadedPath = res.path
      if (att.isImage && att.previewUrl) {
        state.imageCache[`${bot.environment}::${uploadedPath}`] = att.previewUrl
        state.imageCache[uploadedPath] = att.previewUrl
      }
    }
    uploadedPaths.push(uploadedPath)
    lines.push(att.isImage ? `[附件图片: ${uploadedPath}]` : `[附件文件: ${uploadedPath}]`)
  }

  return { ok: true, text: lines.join('\n'), uploadedPaths }
}

const inFlightImageReads = new Map()

async function fetchLocalImageDataUrl(absPath, env) {
  const cacheKey = `${env}::${absPath}`
  if (inFlightImageReads.has(cacheKey)) {
    return await inFlightImageReads.get(cacheKey)
  }

  const task = (async () => {
    const first = await requestWorker('swarm.readLocalImage', { path: absPath, environment: env })
    if (!first || !first.ok) {
      return { ok: false, error: first?.error || '文件不可访问' }
    }
    if (first.dataUrl) {
      return { ok: true, dataUrl: first.dataUrl }
    }
    if (first.chunked && typeof first.totalChunks === 'number' && first.totalChunks > 0) {
      const chunks = [first.chunkDataBase64 || '']
      for (let idx = 1; idx < first.totalChunks; idx++) {
        const next = await requestWorker('swarm.readLocalImageChunk', {
          path: absPath,
          environment: env,
          chunkIndex: idx
        })
        if (!next || !next.ok || typeof next.chunkDataBase64 !== 'string') {
          return { ok: false, error: next?.error || `图片分片 ${idx + 1}/${first.totalChunks} 读取失败` }
        }
        chunks.push(next.chunkDataBase64)
      }
      const mime = first.mime || 'image/png'
      return { ok: true, dataUrl: `data:${mime};base64,${chunks.join('')}` }
    }
    return { ok: false, error: '图片响应格式无效' }
  })().finally(() => {
    inFlightImageReads.delete(cacheKey)
  })

  inFlightImageReads.set(cacheKey, task)
  return await task
}

function getImageResolverForEnv(env) {
  return (absPath) => state.imageCache[`${env}::${absPath}`] || state.imageCache[absPath] || null
}

function hydrateChatImages(env) {
  const mount = document.getElementById('chatStreamMount') || el.chatModal
  const cards = mount.querySelectorAll('[data-local-img-path]')
  cards.forEach((card) => {
    const absPath = card.dataset.localImgPath
    const alt = card.dataset.imgAlt || absPath
    if (!absPath) return

    const applyImage = (dataUrl) => {
      card.classList.remove('is-loading')
      card.removeAttribute('data-local-img-path')
      const img = document.createElement('img')
      img.className = 'orca-md-img'
      img.src = dataUrl
      img.alt = alt
      img.dataset.lightboxSrc = dataUrl
      img.dataset.lightboxCap = alt
      img.dataset.lbBound = '1'
      img.addEventListener('click', (e) => {
        e.stopPropagation()
        openImageLightbox(dataUrl, alt)
      })
      const ph = card.querySelector('.orca-md-img-placeholder')
      if (ph) ph.replaceWith(img)
      else card.prepend(img)
    }

    const cacheKey = `${env}::${absPath}`
    const cached = state.imageCache[cacheKey] || state.imageCache[absPath]
    if (cached) {
      applyImage(cached)
      return
    }

    if (!hasOrca) {
      const ph = card.querySelector('.orca-md-img-placeholder')
      if (ph) ph.textContent = `🖼 本地图片：${alt}`
      card.classList.remove('is-loading')
      return
    }

    fetchLocalImageDataUrl(absPath, env)
      .then((res) => {
        if (res?.ok && res.dataUrl) {
          state.imageCache[cacheKey] = res.dataUrl
          if (document.body.contains(card)) applyImage(res.dataUrl)
        } else if (document.body.contains(card)) {
          const ph = card.querySelector('.orca-md-img-placeholder')
          if (ph) ph.textContent = `🖼 无法预览 (${res?.error || '文件不可访问'})`
          card.classList.remove('is-loading')
        }
      })
      .catch(() => {
        if (document.body.contains(card)) {
          const ph = card.querySelector('.orca-md-img-placeholder')
          if (ph) ph.textContent = '🖼 图片读取失败'
          card.classList.remove('is-loading')
        }
      })
  })

  // Also bind Lightbox clicks on synchronously rendered cached/direct images
  mount.querySelectorAll('img[data-lightbox-src]').forEach((img) => {
    if (img.dataset.lbBound) return
    img.dataset.lbBound = '1'
    img.addEventListener('click', (e) => {
      e.stopPropagation()
      openImageLightbox(img.dataset.lightboxSrc, img.dataset.lightboxCap || img.alt || '')
    })
  })
}

function buildSwrChatSeed(bot, chatId) {
  const c = (bot?.chats || []).find((x) => x.id === chatId)
  const entries = []
  if (c?.lastAsked) {
    entries.push({ kind: 'message', role: 'user', text: c.lastAsked, timestamp: c.lastActivityAt || null })
  }
  if (c?.lastSaid) {
    entries.push({ kind: 'message', role: 'assistant', text: c.lastSaid, timestamp: c.lastActivityAt || null })
  }
  if (entries.length === 0) return null
  return {
    ok: true,
    chatId,
    agent: bot.agent || '',
    turnState: c?.state === 'working' ? 'working' : 'done',
    entries,
    startedAtMs: c?.state === 'working' ? c.lastActivityAt || Date.now() : null,
    _isSwrSeed: true
  }
}

function openBotChatModal(botKey, chatId = null, view = 'chat') {
  const bot = findBot(botKey)
  if (!bot) return
  stopChatPolling()
  closeContextMenu()
  setMoreMenu(false)
  if (state.selected?.kind === 'edge') {
    state.selected = null
    renderEdgeDrawerPanel()
  }

  setFocusedBot(bot.key)
  state.chatModalBotKey = bot.key
  state.chatModalView = view
  state.chatModalEntityId = null
  state.chatModalReturnView = null
  state.workerHistory = null
  state.workerLoading = false
  state.optimisticPending = null
  state.hasUnreadBelow = false

  if (view === 'draft-chat') {
    state.selectedChatId = null
    state.chatHistory = null
    state.chatLoading = false
  } else {
    const targetChat =
      (chatId ? (bot.chats || []).find((c) => c.id === chatId) : null) ||
      (bot.chats || []).find((c) => c.home) ||
      (bot.chats || [])[0] ||
      null
    state.selectedChatId = targetChat?.id || null
    const cacheKey = state.selectedChatId ? `${bot.environment}::${state.selectedChatId}` : null
    const cached =
      (state.selectedChatId && state.demoChats[state.selectedChatId]) ||
      (cacheKey && state.chatCache[cacheKey]) ||
      null
    if (cached) {
      state.chatHistory = cached
      state.chatLoading = false
    } else {
      // 0ms cold-start SWR seed from snapshot lastAsked/lastSaid (zero blank loading wait!)
      state.chatHistory = state.selectedChatId ? buildSwrChatSeed(bot, state.selectedChatId) : null
      state.chatLoading = Boolean(state.selectedChatId)
    }
  }

  renderCanvas()
  renderChatModal({ forceScrollBottom: true })

  if (view === 'chat' && state.selectedChatId) {
    // Revalidate in background silently if we already painted SWR cache or seed
    const hasInitialPaint = Boolean(state.chatHistory)
    void loadBotChatHistory(bot, state.selectedChatId, hasInitialPaint)
    requestAnimationFrame(() => document.getElementById('chatComposerInput')?.focus())
  } else if (view === 'config') {
    void loadBotConfigData(bot)
  } else if (view === 'draft-chat') {
    requestAnimationFrame(() => document.getElementById('chatComposerInput')?.focus())
  }
}

function openWorkerInModal(workerId) {
  const found = findWorker(workerId)
  if (!found || !found.bot) return
  stopChatPolling()
  closeContextMenu()
  setMoreMenu(false)
  if (state.selected?.kind === 'edge') {
    state.selected = null
    renderEdgeDrawerPanel()
  }
  setFocusedBot(found.bot.key)
  state.chatModalBotKey = found.bot.key
  state.chatModalView = 'worker'
  state.chatModalEntityId = found.worker.id
  state.chatModalReturnView = null
  state.workerSending = false
  state.optimisticPending = null
  state.hasUnreadBelow = false

  const demoHit =
    (found.worker.dispatchId && state.demoWorkerChats[found.worker.dispatchId]) ||
    state.demoWorkerChats[found.worker.id] ||
    (found.worker.orcaSessionId && state.demoWorkerChats[found.worker.orcaSessionId]) ||
    null
  const cached = demoHit || state.workerCache[found.worker.id] || null
  if (cached) {
    state.workerHistory = cached
    state.workerLoading = false
  } else {
    // 0ms instant SWR seed from Worker runObjective / lastSummary
    const seed = buildFallbackWorkerHistory(found.worker)
    state.workerHistory = { ...seed, _isSwrSeed: true }
    state.workerLoading = true
  }

  renderCanvas()
  renderChatModal({ forceScrollBottom: true })
  void loadWorkerChatHistory(found.bot, found.worker, Boolean(state.workerHistory))
}

function openSubagentInModal(subagentId) {
  const found = findSubagent(subagentId)
  if (!found || !found.bot) return
  stopChatPolling()
  closeContextMenu()
  setMoreMenu(false)
  if (state.selected?.kind === 'edge') {
    state.selected = null
    renderEdgeDrawerPanel()
  }
  setFocusedBot(found.bot.key)
  state.chatModalBotKey = found.bot.key
  state.chatModalView = 'subagent'
  state.chatModalEntityId = found.subagent.id
  state.chatModalReturnView = null
  renderCanvas()
  renderChatModal({ forceScrollBottom: true })
}

function buildFallbackWorkerHistory(worker) {
  const entries = []
  if (worker?.runObjective) {
    entries.push({ kind: 'message', role: 'user', text: worker.runObjective })
  }
  const summaryParts = []
  if (worker?.lastSummary) summaryParts.push(worker.lastSummary)
  if (worker?.note && worker.note !== worker.lastSummary) summaryParts.push(`> 备注：${worker.note}`)
  if (summaryParts.length > 0) {
    entries.push({ kind: 'message', role: 'assistant', text: summaryParts.join('\n\n') })
  }
  const isLive = Boolean(worker?.isActive)
  const canReply = isLive || Boolean(worker?.orcaSessionId)
  return {
    ok: true,
    dispatchId: worker?.dispatchId || null,
    chatId: worker?.orcaSessionId || worker?.id || '',
    source: 'fallback',
    agent: worker?.agent || 'worker',
    effectiveModel: worker?.model || null,
    turnState: worker?.state === 'working' ? 'working' : 'done',
    workerStatus: worker?.state || 'settled',
    liveness: isLive ? 'live' : 'settled',
    canReply,
    replyMode: worker?.dispatchId && isLive ? 'dispatch' : worker?.orcaSessionId ? 'agent' : 'readonly',
    entries
  }
}

async function loadWorkerChatHistory(bot, worker, silent = false) {
  if (!bot || !worker) return
  if (silent && state.chatPollInFlight) return
  if (!silent) {
    state.workerLoading = true
    patchChatModalHeader(bot)
    patchChatModalStream(bot)
  }

  const demoHit =
    (worker.dispatchId && state.demoWorkerChats[worker.dispatchId]) ||
    state.demoWorkerChats[worker.id] ||
    (worker.orcaSessionId && state.demoWorkerChats[worker.orcaSessionId]) ||
    null

  if (demoHit) {
    state.workerHistory = demoHit
    state.workerCache[worker.id] = demoHit
    state.workerLoading = false
    patchChatModalHeader(bot)
    patchChatModalStream(bot, { forceScrollBottom: !silent })
    return
  }

  if (!hasOrca) {
    const fb = buildFallbackWorkerHistory(worker)
    state.workerHistory = fb
    state.workerCache[worker.id] = fb
    state.workerLoading = false
    patchChatModalHeader(bot)
    patchChatModalStream(bot, { forceScrollBottom: !silent })
    return
  }

  state.chatPollInFlight = true
  try {
    const res = await requestWorker('swarm.readWorkerChat', {
      dispatchId: worker.dispatchId || undefined,
      orcaSessionId: worker.orcaSessionId || undefined,
      environment: bot.environment,
      limit: 60,
      agent: worker.agent || bot.agent,
      title: worker.title,
      runObjective: worker.runObjective || undefined,
      lastSummary: worker.lastSummary || undefined,
      note: worker.note || undefined,
      state: worker.state,
      isActive: Boolean(worker.isActive)
    })
    state.chatPollInFlight = false
    if (res?.ok) {
      state.workerCache[worker.id] = res
    }
    if (
      state.chatModalBotKey === bot.key &&
      state.chatModalView === 'worker' &&
      state.chatModalEntityId === worker.id
    ) {
      const wasSeed = Boolean(state.workerHistory?._isSwrSeed)
      state.workerHistory = res
      state.workerLoading = false
      patchChatModalHeader(bot)
      patchWorkerFooterAvailability(res)
      patchChatModalStream(bot, { forceScrollBottom: !silent || wasSeed, smoothScroll: silent && !wasSeed })
      syncComposerActionButtons()

      if (res.turnState === 'working' || res.outcome === 'in_progress') {
        startWorkerReplyPolling(bot, worker)
      } else if (silent) {
        stopChatPolling()
      }
    }
  } catch (err) {
    state.chatPollInFlight = false
    state.workerLoading = false
    if (!state.workerHistory || state.workerHistory._isSwrSeed) {
      state.workerHistory = {
        ...buildFallbackWorkerHistory(worker),
        error: String(err)
      }
    }
    if (state.chatModalBotKey === bot.key && state.chatModalView === 'worker') {
      patchChatModalHeader(bot)
      patchChatModalStream(bot)
    }
  }
}

async function loadBotChatHistory(bot, chatId, silent = false) {
  if (!bot || !chatId) return
  if (silent && state.chatPollInFlight) return
  const cacheKey = `${bot.environment}::${chatId}`
  if (!silent) {
    state.chatLoading = true
    patchChatModalHeader(bot)
    patchChatModalStream(bot)
  }

  if (state.demoChats[chatId]) {
    state.chatHistory = state.demoChats[chatId]
    state.chatCache[cacheKey] = state.demoChats[chatId]
    state.chatLoading = false
    patchChatModalHeader(bot)
    patchChatModalStream(bot, { forceScrollBottom: !silent })
    return
  }

  if (!hasOrca) {
    const c = bot.chats?.find((x) => x.id === chatId)
    const fallback = {
      ok: true,
      chatId,
      agent: bot.agent,
      turnState: c?.state === 'working' ? 'working' : 'done',
      entries: [
        ...(c?.lastAsked ? [{ kind: 'message', role: 'user', text: c.lastAsked }] : []),
        ...(c?.lastSaid ? [{ kind: 'message', role: 'assistant', text: c.lastSaid }] : [])
      ]
    }
    state.chatHistory = fallback
    state.chatCache[cacheKey] = fallback
    state.chatLoading = false
    patchChatModalHeader(bot)
    patchChatModalStream(bot, { forceScrollBottom: !silent })
    return
  }

  state.chatPollInFlight = true
  try {
    const res = await requestWorker('swarm.readChat', { chatId, environment: bot.environment, limit: 40 })
    state.chatPollInFlight = false
    if (res?.ok) {
      state.chatCache[cacheKey] = res
    }
    if (state.chatModalBotKey === bot.key && state.selectedChatId === chatId && state.chatModalView === 'chat') {
      const wasSeed = Boolean(state.chatHistory?._isSwrSeed)
      state.chatHistory = res
      state.chatLoading = false
      patchChatModalHeader(bot)
      patchChatModalStream(bot, { forceScrollBottom: !silent || wasSeed, smoothScroll: silent && !wasSeed })
      syncComposerActionButtons()

      if (res.turnState === 'working') {
        startChatReplyPolling(bot, chatId)
      } else if (silent) {
        stopChatPolling()
      }
    }
  } catch (err) {
    state.chatPollInFlight = false
    state.chatLoading = false
    if (!state.chatHistory || state.chatHistory._isSwrSeed) {
      state.chatHistory = { ok: false, chatId, agent: bot.agent, turnState: 'unknown', entries: [], error: String(err) }
    }
    if (state.chatModalBotKey === bot.key && state.chatModalView === 'chat') {
      patchChatModalHeader(bot)
      patchChatModalStream(bot)
    }
  }
}

function scrollChatBottom(smooth = false) {
  requestAnimationFrame(() => {
    const body = document.getElementById('chatModalScrollBody')
    if (body && state.chatModalBotKey && (state.chatModalView === 'chat' || state.chatModalView === 'worker')) {
      if (smooth && typeof body.scrollTo === 'function') {
        body.scrollTo({ top: body.scrollHeight, behavior: 'smooth' })
      } else {
        body.scrollTop = body.scrollHeight
      }
      state.hasUnreadBelow = false
      document.getElementById('btnJumpChatBottom')?.classList.remove('is-visible')
    }
  })
}

function localizeEffortLabel(effort) {
  const key = String(effort || '').trim().toLowerCase()
  if (!key) return ''
  const map = {
    minimal: '极低',
    low: '低',
    medium: '中',
    med: '中',
    high: '高',
    xhigh: '极高',
    extra: '极高',
    'extra-high': '极高',
    'extra high': '极高',
    max: '极高'
  }
  return map[key] || effort
}

function humanizeModelId(modelId) {
  const raw = String(modelId || '').trim()
  if (!raw) return ''
  if (/[A-Z]/.test(raw) && raw.includes(' ')) return raw
  const known = {
    'gemini-4-neon': 'Gemini 4 Neon',
    'gemini-4-carbon': 'Gemini 4 Carbon',
    'gemini-4-hydrogen': 'Gemini 4 Hydrogen',
    'gpt-6.2-astra': 'GPT-6.2 Astra'
  }
  if (known[raw.toLowerCase()]) return known[raw.toLowerCase()]
  return raw
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => (/^(gpt|o\d)$/i.test(part) ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1)))
    .join(' ')
}

function resolveDisplayModelMeta(bot, worker = null, history = null) {
  const agentName = history?.agent || worker?.agent || bot?.agent || 'agent'
  const explicitModel = history?.effectiveModel || worker?.model || bot?.model || null
  const explicitEffort = history?.effectiveEffort || bot?.effort || null
  const env = bot?.environment || 'local'
  const envData =
    state.prewarmedModelsByKey[`${env}::${agentName}`] ||
    (state.prewarmedAgents[env]?.models?.length ? state.prewarmedAgents[env] : null) ||
    state.prewarmedModelsByKey[`local::${agentName}`] ||
    (state.prewarmedAgents.local?.models?.length ? state.prewarmedAgents.local : null) ||
    null
  const models = envData?.models || []
  const matched =
    (explicitModel ? models.find((m) => m.id === explicitModel || m.label === explicitModel) : null) ||
    models.find((m) => m.isDefault) ||
    models[0] ||
    null
  const modelLabel = matched?.label || (explicitModel ? humanizeModelId(explicitModel) : null) || null
  const effortVal = explicitEffort || matched?.defaultEffort || null
  const effortLabel = effortVal ? localizeEffortLabel(effortVal) : ''
  return { agentName, modelLabel, effortLabel }
}

function patchComposerModelMeta(bot) {
  if (!bot || !state.chatModalBotKey || state.chatModalBotKey !== bot.key) return
  const textEl = document.getElementById('composerModelMetaText')
  if (!textEl) return
  const isWorker = state.chatModalView === 'worker'
  const w = isWorker ? findWorker(state.chatModalEntityId)?.worker : null
  const hist = isWorker ? state.workerHistory : state.chatHistory
  const mm = resolveDisplayModelMeta(bot, w, hist)
  const label = [mm.modelLabel || mm.agentName, mm.effortLabel].filter(Boolean).join(' ')
  if (textEl.textContent !== label) {
    textEl.textContent = label
  }
}

function prewarmAllEnvModelsInBackground(snapshot) {
  if (!hasOrca || !snapshot) return
  const pairs = new Map() // `${env}::${agent}` -> { env, agent }
  for (const e of snapshot.environments || []) {
    if (!e.reachable) continue
    const env = e.isLocal ? 'local' : e.name
    pairs.set(`${env}::`, { env, agent: '' })
  }
  for (const b of snapshot.bots || []) {
    const env = b.environment || 'local'
    const agent = b.agent || ''
    pairs.set(`${env}::${agent}`, { env, agent })
  }
  if (!pairs.size) pairs.set('local::', { env: 'local', agent: '' })

  for (const { env, agent } of pairs.values()) {
    const cacheKey = agent ? `${env}::${agent}` : null
    if (cacheKey && state.prewarmedModelsByKey[cacheKey]?.models?.length) continue
    if (!agent && state.prewarmedAgents[env]?.models?.length) continue

    requestWorker('swarm.listAgentsAndModels', agent ? { environment: env, agent } : { environment: env })
      .then((res) => {
        if (!res?.ok) return
        if (!agent || !state.prewarmedAgents[env]?.models?.length) {
          state.prewarmedAgents[env] = res
        }
        const resolvedAgent = agent || res.selectedAgent
        if (resolvedAgent) {
          state.prewarmedModelsByKey[`${env}::${resolvedAgent}`] = res
        }
        if (state.chatModalBotKey) {
          const openBot = findBot(state.chatModalBotKey)
          if (openBot) patchComposerModelMeta(openBot)
        }
      })
      .catch(() => {})
  }
}

function buildLiveToolsSummaryText(stats, isWorking) {
  if (!stats || !stats.totalCount) return ''
  const segs = []
  if (stats.readCount > 0) {
    segs.push(`${isWorking ? '正在读取' : '已读取'} ${stats.readCount} 个文件`)
  }
  if (stats.commandCount > 0) {
    segs.push(`${isWorking ? '正在运行' : '已运行'} ${stats.commandCount} 条命令`)
  }
  let base = segs.join(' 和 ')
  if (!base && stats.editCount > 0) {
    base = `${isWorking ? '正在编辑' : '已编辑'} ${stats.editCount} 处文件`
  } else if (base && stats.editCount > 0) {
    base += ` · 编辑 ${stats.editCount} 次`
  }
  if (!base) {
    base = `已调用 ${stats.totalCount} 个工具`
  }
  return base
}

function renderLiveTelemetryBlock(history, isWorking) {
  if (!history) return ''
  const stats = history.liveStats
  const startMs = history.startedAtMs || null
  const endMs = !isWorking && history.completedAtMs ? history.completedAtMs : Date.now()
  const elapsedMs = startMs ? Math.max(0, endMs - startMs) : null
  const tools = (history.entries || []).filter((e) => e.kind === 'tool')
  const showElapsed = elapsedMs !== null && (isWorking || elapsedMs >= 1000)
  const showTools = Boolean(stats && stats.totalCount > 0 && (isWorking || tools.length > 0))
  const showThinking = Boolean(isWorking && (stats?.isThinking ?? true))

  if (!showElapsed && !showTools && !showThinking) return ''

  const toolRowsHtml = tools
    .slice(-24)
    .map((t) => {
      const icon = t.isError ? '✗' : t.state === 'running' ? '◌' : '✓'
      return `
        <div class="orca-tool-row ${t.isError ? 'is-err' : ''}">
          <span>${icon}</span>
          <strong>${esc(t.name || 'tool')}</strong>
          ${t.detail ? `<span class="orca-tool-row-detail" title="${esc(t.detail)}">${esc(t.detail)}</span>` : ''}
        </div>`
    })
    .join('')

  const toolsSummary = showTools ? buildLiveToolsSummaryText(stats, isWorking) : ''
  const cmdPreview = stats?.latestCommandPreview ? esc(stats.latestCommandPreview) : ''

  return `
    <div class="orca-live-telemetry">
      ${
        showElapsed
          ? `<div class="orca-live-elapsed">已工作 <span data-live-elapsed-from="${startMs}" data-live-active="${isWorking ? '1' : '0'}">${esc(formatElapsedDuration(elapsedMs))}</span></div>`
          : ''
      }
      ${
        showTools
          ? `
            <details class="orca-live-tools-disclosure" data-detail-key="live-tools">
              <summary>
                <span class="orca-live-tools-ico">${SVG_WRENCH_ICON}</span>
                <span class="orca-live-tools-text">${esc(toolsSummary)}</span>
                ${cmdPreview ? `<span class="orca-live-tools-cmd">${cmdPreview}</span>` : ''}
              </summary>
              <div class="orca-tool-collapse-body">${toolRowsHtml}</div>
            </details>
          `
          : ''
      }
      ${
        showThinking
          ? `<div class="orca-live-thinking"><span class="orca-think-spinner"></span><span>思考中</span></div>`
          : ''
      }
    </div>
  `
}

function renderUserAttachmentsHtml(attachments, mdOpts) {
  if (!Array.isArray(attachments) || attachments.length === 0) return ''
  const richImages = []
  const chipItems = []
  for (const att of attachments) {
    if (att.kind === 'image' && (att.path || att.url)) {
      if (att.path) {
        richImages.push(`[附件图片: ${att.path}]`)
      } else if (att.url) {
        richImages.push(`![${att.label || '图片'}](${att.url})`)
      }
    } else if (att.kind === 'image') {
      chipItems.push(`<span class="orca-md-img-pill">🖼 ${esc(att.label || '图片附件')}</span>`)
    } else if (att.kind === 'file') {
      chipItems.push(`<span class="orca-md-file-chip" title="${esc(att.path || att.label)}">📎 ${esc(att.label || '附件')}</span>`)
    }
  }
  const mediaCardsHtml = richImages.length > 0 ? `<div class="orca-msg-user-media">${renderMarkdown(richImages.join('\n'), mdOpts)}</div>` : ''
  const pillsHtml = chipItems.length > 0 ? `<div class="orca-msg-user-chips">${chipItems.join('')}</div>` : ''
  return `${mediaCardsHtml}${pillsHtml}`
}

function renderUserBubbleHtml(mainText, options = {}) {
  const { mdOpts = null, msgIdx = null, attachments = [] } = options
  const idxAttr = msgIdx != null ? ` data-msg-idx="${msgIdx}" data-msg-role="user"` : ''
  const attHtml = renderUserAttachmentsHtml(attachments, mdOpts)
  const cleanText = String(mainText || '').trim()

  if (!cleanText && attHtml) {
    return `<div class="orca-msg-user is-rich is-media-only"${idxAttr}>${attHtml}</div>`
  }
  if (attHtml || hasMarkdownSyntax(cleanText)) {
    return `<div class="orca-msg-user is-rich"${idxAttr}>${attHtml}${cleanText ? renderMarkdown(cleanText, mdOpts) : ''}</div>`
  }
  return `<div class="orca-msg-user"${idxAttr}>${esc(cleanText)}</div>`
}

function renderOptimisticPendingHtml(opt, mdOpts) {
  if (!opt) return ''
  const mediaHtml =
    opt.mediaPreviews && opt.mediaPreviews.length > 0
      ? `<div class="orca-msg-user-media">${opt.mediaPreviews
          .map(
            (m) =>
              `<figure class="orca-md-img-card"><img class="orca-md-img" src="${esc(m.previewUrl)}" alt="${esc(m.fileName)}" data-lightbox-src="${esc(m.previewUrl)}" data-lightbox-cap="${esc(m.fileName)}" /><figcaption class="orca-md-img-cap">${esc(m.fileName)}</figcaption></figure>`
          )
          .join('')}</div>`
      : ''
  const fileHtml =
    opt.fileNames && opt.fileNames.length > 0
      ? `<div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:4px">${opt.fileNames
          .map((fn) => `<span class="orca-md-file-chip">📎 ${esc(fn)}</span>`)
          .join('')}</div>`
      : ''
  const textHtml = opt.text
    ? hasMarkdownSyntax(opt.text)
      ? renderMarkdown(opt.text, mdOpts)
      : `<div>${esc(opt.text)}</div>`
    : ''
  const isRich = Boolean(mediaHtml || fileHtml || hasMarkdownSyntax(opt.text || ''))
  const elapsedMs = Math.max(0, Date.now() - (opt.startedAtMs || Date.now()))
  return `
    <div class="orca-msg-user ${isRich ? 'is-rich' : ''} orca-msg-optimistic" data-msg-idx="opt" data-msg-role="user">
      ${mediaHtml}${textHtml}${fileHtml}
    </div>
    <div class="orca-live-telemetry">
      <div class="orca-live-elapsed">已工作 <span data-live-elapsed-from="${opt.startedAtMs}" data-live-active="1">${esc(formatElapsedDuration(elapsedMs))}</span></div>
      <div class="orca-live-thinking"><span class="orca-think-spinner"></span><span>思考中</span></div>
    </div>
  `
}

function hasMarkdownSyntax(text) {
  if (!text) return false
  return /(^|\n)\s*(#{1,4}\s|[-*•]\s|\d+[.)]\s|>\s|```|---)|(\*\*[^*\n]+\*\*)|(`[^`\n]+`)|(\|.*\|)/m.test(text)
}

function renderWorkStepsDisclosure(workSteps, summaryLabel, detailKey) {
  if (!Array.isArray(workSteps) || workSteps.length === 0 || !summaryLabel) return ''
  const rowsHtml = workSteps
    .map((s) => {
      if (s.kind === 'tool') {
        const icon = s.isError ? '✗' : s.state === 'running' ? '◌' : '✓'
        return `
          <div class="orca-tool-row ${s.isError ? 'is-err' : ''}">
            <span class="orca-tool-row-ico">${icon}</span>
            <strong>${esc(s.name || 'tool')}</strong>
            ${s.detail ? `<span class="orca-tool-row-detail" title="${esc(s.detail)}">${esc(s.detail)}</span>` : ''}
          </div>`
      }
      if (s.kind === 'note') {
        const note = String(s.text || '').replace(/\s+/g, ' ').trim()
        if (!note) return ''
        const snippet = note.length > 220 ? `${note.slice(0, 219)}…` : note
        return `<div class="orca-tool-row is-prose"><span class="orca-tool-row-ico">·</span><span class="orca-tool-row-detail">${esc(snippet)}</span></div>`
      }
      const thought = String(s.text || '').trim()
      if (!thought) return ''
      const snippet = thought.length > 180 ? `${thought.slice(0, 179)}…` : thought
      return `<div class="orca-tool-row is-prose"><span class="orca-tool-row-ico">💭</span><span class="orca-tool-row-detail">${esc(snippet)}</span></div>`
    })
    .filter(Boolean)
    .join('')

  if (!rowsHtml) return ''
  return `
    <details class="orca-work-disclosure" data-detail-key="${esc(detailKey)}">
      <summary>
        <span class="orca-work-ico">${SVG_WRENCH_ICON}</span>
        <span class="orca-work-label">${esc(summaryLabel)}</span>
        <span class="orca-work-chev">›</span>
      </summary>
      <div class="orca-work-timeline">${rowsHtml}</div>
    </details>
  `
}

function renderSystemMetaDisclosures(metaList, sysSeqRef) {
  if (!Array.isArray(metaList) || metaList.length === 0) return ''
  return metaList
    .map((m) => {
      const sKey = `sys:${sysSeqRef.count++}`
      return `
        <details class="orca-sys-collapse" data-detail-key="${sKey}">
          <summary><span class="orca-sys-collapse-label">${esc(m.label || '系统说明')}</span><span class="orca-sys-collapse-chev">›</span></summary>
          <div class="orca-sys-collapse-body">${esc(m.body || '')}</div>
        </details>
      `
    })
    .join('')
}

function renderTranscriptMessages(entries, options = {}) {
  const {
    isWorking = false,
    emptyText = '暂无对话消息，在下方输入开始交流。',
    suppressTrailingWork = false,
    mdOpts = null,
    hasOptimistic = false
  } = options

  const turns = normalizeTranscript(entries || [], { suppressTrailingWork })
  const parts = []
  let workSeq = 0
  let evSeq = 0
  let msgSeq = 0
  const sysSeqRef = { count: 0 }

  for (const turn of turns) {
    if (turn.kind === 'system-event') {
      const eKey = `ev:${evSeq++}`
      parts.push(`
        <details class="orca-sys-event-collapse" data-detail-key="${eKey}">
          <summary>
            <span class="orca-sys-event-dot"></span>
            <span class="orca-sys-event-label" title="${esc(turn.label)}">${esc(turn.label)}</span>
            <span class="orca-sys-event-chev">›</span>
          </summary>
          <div class="orca-sys-event-body">${renderMarkdown(turn.detailText || '', mdOpts)}</div>
        </details>
      `)
      continue
    }

    if (turn.kind === 'user') {
      const metaHtml = renderSystemMetaDisclosures(turn.systemMeta, sysSeqRef)
      if (metaHtml) parts.push(metaHtml)
      if (turn.text || (turn.attachments && turn.attachments.length > 0)) {
        const curMsgIdx = msgSeq++
        parts.push(
          renderUserBubbleHtml(turn.text, {
            mdOpts,
            msgIdx: curMsgIdx,
            attachments: turn.attachments
          })
        )
      }
      continue
    }

    if (turn.kind === 'assistant-turn') {
      const metaHtml = renderSystemMetaDisclosures(turn.systemMeta, sysSeqRef)
      const workHtml = renderWorkStepsDisclosure(turn.workSteps, turn.workSummary, `work:${workSeq++}`)
      const bodyText = (turn.messages || []).map((m) => m.text).filter(Boolean).join('\n\n')
      const timeStr = turn.timestamp ? fmtClock(turn.timestamp) : ''
      if (!bodyText && !workHtml && !metaHtml) continue
      const curMsgIdx = msgSeq++
      parts.push(`
        <div class="orca-msg-assistant-wrap" data-msg-idx="${curMsgIdx}" data-msg-role="assistant">
          ${metaHtml}
          ${workHtml}
          ${bodyText ? `<div class="orca-msg-assistant">${renderMarkdown(bodyText, mdOpts)}</div>` : ''}
          ${
            bodyText
              ? `<div class="orca-msg-foot">
                  <button type="button" class="orca-msg-copy-btn" data-copy-msg="1" title="复制回答" aria-label="复制回答">${SVG_COPY_ICON}</button>
                  ${timeStr ? `<span class="orca-msg-time">${esc(timeStr)}</span>` : ''}
                </div>`
              : ''
          }
        </div>
      `)
      continue
    }

    if (turn.kind === 'trailing-work') {
      const workHtml = renderWorkStepsDisclosure(turn.workSteps, turn.workSummary, `work:${workSeq++}`)
      if (workHtml) parts.push(workHtml)
    }
  }

  return parts.length > 0
    ? `<div class="orca-chat-messages">${parts.join('')}</div>`
    : (suppressTrailingWork && isWorking) || hasOptimistic
      ? ''
      : `<div class="orca-muted" style="text-align:center;padding:56px 0">${esc(emptyText)}</div>`
}

function computeEntriesFingerprint(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return '0'
  const last = entries[entries.length - 1]
  let totalTextLen = 0
  let toolSig = ''
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]
    if (e.text) totalTextLen += e.text.length
    if (e.kind === 'tool') {
      toolSig += `${e.name || ''}:${e.state || ''}:${e.isError ? 1 : 0};`
    }
  }
  const tailText = last?.text ? last.text.slice(-96) : ''
  return `${entries.length}|${totalTextLen}|${last?.kind || ''}|${last?.role || ''}|${last?.timestamp || 0}|${tailText}|${toolSig}`
}

function computeStreamSignature(payload) {
  const { view, targetId, loading, history, isWorking, needsItems, optimistic, subagents } = payload
  const stats = history?.liveStats
  const statsSig = stats
    ? `${stats.readCount}:${stats.commandCount}:${stats.editCount}:${stats.totalCount}:${stats.runningTool || ''}:${stats.latestCommandPreview || ''}:${stats.isThinking ? 1 : 0}`
    : 'none'
  const needsSig = (needsItems || []).map((i) => `${i.uid}:${i.status}:${i.questionText || ''}`).join(',')
  const optSig = optimistic
    ? `${optimistic.targetKey}:${optimistic.startedAtMs}:${optimistic.text.length}:${optimistic.mediaPreviews?.length || 0}:${optimistic.fileNames?.length || 0}`
    : 'none'
  const subSig = (subagents || []).map((s) => `${s.id}:${s.status}`).join(',')
  return [
    view,
    targetId || '',
    loading ? 1 : 0,
    history?.ok === false ? `err:${history.error || ''}` : 'ok',
    history?._isSwrSeed ? 'seed' : 'full',
    isWorking ? 1 : 0,
    history?.outcome || '',
    history?.startedAtMs || 0,
    history?.completedAtMs || 0,
    computeEntriesFingerprint(history?.entries),
    statsSig,
    needsSig,
    optSig,
    subSig
  ].join('||')
}

async function loadBotConfigData(bot) {
  state.botFiles = null
  state.botTools = null
  state.botModelsData = state.prewarmedModelsByKey[`${bot.environment}::${bot.agent}`] || state.prewarmedAgents[bot.environment] || null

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
    if (state.chatModalBotKey === bot.key && state.chatModalView === 'config') renderChatModal({ forceRemount: true })
    return
  }

  const [files, tools, models] = await Promise.all([
    requestWorker('swarm.readBotFiles', { botPath: bot.path, isLocal: bot.isLocal, soulFallback: bot.soulPreview }).catch(() => null),
    requestWorker('swarm.listBotTools', { botName: bot.name, environment: bot.environment }).catch(() => null),
    requestWorker('swarm.listAgentsAndModels', { environment: bot.environment, agent: bot.agent }).catch(() => null)
  ])
  if (models?.ok) {
    state.prewarmedModelsByKey[`${bot.environment}::${bot.agent}`] = models
  }
  if (state.chatModalBotKey === bot.key && state.chatModalView === 'config') {
    state.botFiles = files
    state.botTools = tools
    state.botModelsData = models
    renderChatModal({ forceRemount: true })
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

function getCurrentModalMountKey(bot) {
  if (!bot) return null
  if (state.chatModalView === 'chat') return `chat::${bot.key}::${state.selectedChatId || 'none'}`
  if (state.chatModalView === 'worker') return `worker::${bot.key}::${state.chatModalEntityId || 'none'}`
  if (state.chatModalView === 'subagent') return `subagent::${bot.key}::${state.chatModalEntityId || 'none'}`
  if (state.chatModalView === 'draft-chat') return `draft-chat::${bot.key}`
  return `config::${bot.key}`
}

function buildRunningPillHtml(bot) {
  const activeWorkers = (bot?.workers || []).filter((w) => w.isActive)
  if (activeWorkers.length === 0) return ''
  return `
    <div class="orca-running-pill-wrap">
      ${
        activeWorkers.length > 1
          ? `<div class="orca-running-pop" id="runningWorkersPop">${activeWorkers
              .map(
                (rw) => `<button type="button" class="orca-running-pop-item" data-jump-worker="${esc(rw.id)}"><span class="orca-dot" style="background:var(--sig-live)"></span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1">${esc(rw.title)}</span><span class="orca-muted">${esc(rw.agent)}</span></button>`
              )
              .join('')}</div>`
          : ''
      }
      <button type="button" class="orca-running-pill" id="btnJumpRunningWorker" data-single-worker="${activeWorkers.length === 1 ? esc(activeWorkers[0].id) : ''}">
        <span class="orca-running-pill-ico">⋮⋮</span>
        <span>${activeWorkers.length} 个运行中</span>
        <span class="orca-running-pill-chev">⌃</span>
      </button>
    </div>
  `
}

function patchRunningWorkersSlot(bot) {
  if (state.chatModalView !== 'chat') return
  const slot = document.getElementById('runningWorkersSlot')
  if (!slot) return
  const activeWorkers = (bot?.workers || []).filter((w) => w.isActive)
  const sig = activeWorkers.map((w) => `${w.id}:${w.title}:${w.agent}`).join('|')
  if (sig === state.lastRunningPillSignature) return
  state.lastRunningPillSignature = sig
  slot.innerHTML = buildRunningPillHtml(bot)
  document.getElementById('btnJumpRunningWorker')?.addEventListener('click', (e) => {
    e.stopPropagation()
    const singleWid = e.currentTarget?.dataset?.singleWorker
    if (singleWid) {
      openWorkerInModal(singleWid)
      return
    }
    document.getElementById('runningWorkersPop')?.classList.toggle('is-open')
  })
  slot.querySelectorAll('[data-jump-worker]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      openWorkerInModal(btn.dataset.jumpWorker)
    })
  })
}

function patchWorkerFooterAvailability(history) {
  if (state.chatModalView !== 'worker') return
  const card = document.getElementById('composerDropZone')
  const ro = document.getElementById('workerReadonlyBanner')
  if (!card || !ro) return
  const found = findWorker(state.chatModalEntityId)
  const w = found?.worker
  const canReply = history ? Boolean(history.canReply) : Boolean(w?.isActive || w?.orcaSessionId)
  card.style.display = canReply ? 'flex' : 'none'
  ro.style.display = canReply ? 'none' : 'block'
}

function patchChatModalHeader(bot) {
  if (!bot || !state.chatModalBotKey || state.chatModalBotKey !== bot.key) return
  if (state.chatModalView !== 'chat' && state.chatModalView !== 'worker') return

  const statusSlot = document.getElementById('chatHeaderStatusSlot')
  const syncBadge = document.getElementById('chatSwrSyncBadge')
  const stopBtn = document.getElementById('btnStopSession')
  const avatarSlot = document.getElementById('chatHeaderAvatarSlot')

  if (state.chatModalView === 'chat') {
    const activeChat = (bot.chats || []).find((c) => c.id === state.selectedChatId) || (bot.chats || []).find((c) => c.home) || (bot.chats || [])[0] || null
    const isWorking = Boolean(
      state.chatHistory?.turnState === 'working' ||
      state.chatSending ||
      state.optimisticPending?.targetKey === `chat::${bot.key}::${state.selectedChatId}` ||
      activeChat?.state === 'working'
    )
    const isNeeds = (activeChat?.needsYouCount || 0) > 0 || activeChat?.state === 'blocked'
    const syncing = Boolean(state.chatLoading && state.chatHistory?._isSwrSeed)
    const avatarSrc = resolveAvatarSrc(bot, state.avatarCache) || ''
    const headerSig = `chat|${activeChat?.title || 'Home'}|${isWorking ? 1 : 0}|${isNeeds ? 1 : 0}|${syncing ? 1 : 0}|${avatarSrc.length}`

    if (headerSig !== state.lastHeaderSignature) {
      state.lastHeaderSignature = headerSig
      if (avatarSlot) avatarSlot.innerHTML = renderBotAvatarHtml(bot, 22, state.avatarCache)
      const titleEl = document.getElementById('chatHeaderTitle')
      if (titleEl) {
        const t = activeChat?.home ? `${bot.name}` : activeChat?.title || bot.name
        titleEl.textContent = t
        titleEl.title = t
      }
      if (statusSlot) {
        statusSlot.innerHTML = isWorking
          ? '<span class="orca-chat-status-inline is-live"><span class="orca-dot"></span>回复中</span>'
          : isNeeds
            ? '<span class="orca-chat-status-inline is-needs">待拍板</span>'
            : ''
      }
      if (syncBadge) syncBadge.style.display = syncing ? 'inline' : 'none'
      if (stopBtn) stopBtn.dataset.canStop = isWorking ? '1' : '0'
      syncComposerActionButtons()
    }
    patchRunningWorkersSlot(bot)
    patchComposerModelMeta(bot)
  } else if (state.chatModalView === 'worker') {
    const found = findWorker(state.chatModalEntityId)
    const w = found?.worker
    const wh = state.workerHistory
    const effectiveState = wh?.workerStatus || w?.state || 'settled'
    const isWorking = Boolean(
      wh?.turnState === 'working' ||
      wh?.outcome === 'in_progress' ||
      state.workerSending ||
      state.optimisticPending?.targetKey === `worker::${bot.key}::${state.chatModalEntityId}` ||
      w?.state === 'working'
    )
    const syncing = Boolean(state.workerLoading && wh?._isSwrSeed)
    const avatarSrc = resolveAvatarSrc(bot, state.avatarCache) || ''
    const headerSig = `worker|${w?.title || ''}|${effectiveState}|${isWorking ? 1 : 0}|${syncing ? 1 : 0}|${avatarSrc.length}`

    if (headerSig !== state.lastHeaderSignature) {
      state.lastHeaderSignature = headerSig
      if (avatarSlot) avatarSlot.innerHTML = renderBotAvatarHtml(bot, 22, state.avatarCache)
      const ctxAv = document.getElementById('workerCtxAvatarSlot')
      if (ctxAv) ctxAv.innerHTML = renderBotAvatarHtml(bot, 18, state.avatarCache)
      if (statusSlot) {
        statusSlot.innerHTML = isWorking
          ? '<span class="orca-chat-status-inline is-live"><span class="orca-dot"></span>运行中</span>'
          : effectiveState === 'blocked' || effectiveState === 'waiting'
            ? '<span class="orca-chat-status-inline is-needs">等待中</span>'
            : effectiveState === 'failed'
              ? '<span class="orca-chat-status-inline is-fail">异常</span>'
              : '<span class="orca-chat-status-inline">已完成</span>'
      }
      if (syncBadge) syncBadge.style.display = syncing ? 'inline' : 'none'
      if (stopBtn) stopBtn.dataset.canStop = isWorking ? '1' : '0'
      syncComposerActionButtons()
    }
    patchWorkerFooterAvailability(wh)
    patchComposerModelMeta(bot)
  }
}

let railScrollRaf = 0
function syncPositionRailActive() {
  const body = document.getElementById('chatModalScrollBody')
  const rail = document.getElementById('chatPositionRail')
  if (!body || !rail) return
  const distFromBottom = body.scrollHeight - body.scrollTop - body.clientHeight
  const jumpBtn = document.getElementById('btnJumpChatBottom')
  if (distFromBottom <= 100) {
    state.hasUnreadBelow = false
    jumpBtn?.classList.remove('is-visible')
  } else if (state.hasUnreadBelow || distFromBottom > 380) {
    jumpBtn?.classList.add('is-visible')
  }

  const ticks = rail.querySelectorAll('.orca-msg-rail-tick')
  if (ticks.length === 0) return
  const msgNodes = body.querySelectorAll('[data-msg-idx]')
  if (msgNodes.length === 0) return
  const bodyRect = body.getBoundingClientRect()
  const anchorY = bodyRect.top + bodyRect.height * 0.34
  let activeIdx = msgNodes[0].dataset.msgIdx
  let bestDist = Infinity
  msgNodes.forEach((node) => {
    const r = node.getBoundingClientRect()
    const d = Math.abs(r.top - anchorY)
    if (d < bestDist) {
      bestDist = d
      activeIdx = node.dataset.msgIdx
    }
  })
  ticks.forEach((t) => {
    t.classList.toggle('is-active', t.dataset.railMsg === activeIdx)
  })
}

function updateChatPositionRail() {
  const rail = document.getElementById('chatPositionRail')
  const mount = document.getElementById('chatStreamMount')
  if (!rail || !mount) return
  const msgNodes = Array.from(mount.querySelectorAll('[data-msg-idx]'))
  if (msgNodes.length < 2) {
    rail.classList.remove('is-visible')
    rail.innerHTML = ''
    return
  }
  // Cap visible ticks to 24 evenly sampled markers for super-long transcripts
  const sampled =
    msgNodes.length <= 24
      ? msgNodes
      : Array.from({ length: 24 }, (_, i) => msgNodes[Math.min(msgNodes.length - 1, Math.round((i * (msgNodes.length - 1)) / 23))])

  rail.innerHTML = sampled
    .map((node) => {
      const idx = node.dataset.msgIdx
      const role = node.dataset.msgRole === 'user' ? 'user' : 'assistant'
      const preview = (node.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 42)
      const tip = `${role === 'user' ? '我' : '回复'}：${preview || '消息'}`
      return `<button type="button" class="orca-msg-rail-tick is-${role}" data-rail-msg="${esc(idx)}" title="${esc(tip)}"><span class="orca-msg-rail-bar"></span></button>`
    })
    .join('')
  rail.classList.add('is-visible')

  rail.querySelectorAll('.orca-msg-rail-tick').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      const target = mount.querySelector(`[data-msg-idx="${btn.dataset.railMsg}"]`)
      if (target && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
    })
  })
  syncPositionRailActive()
}

function bindStreamEvents(bot) {
  const mount = document.getElementById('chatStreamMount')
  if (!mount) return

  mount.querySelectorAll('[data-copy-code]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      const codeEl = btn.closest('.orca-md-code-block')?.querySelector('pre code')
      const codeText = codeEl?.textContent ?? ''
      void copyTextToClipboard(codeText).then(() => {
        btn.classList.add('is-copied')
        btn.textContent = '已复制'
        setTimeout(() => {
          btn.classList.remove('is-copied')
          btn.textContent = '复制'
        }, 1600)
      })
    })
  })

  mount.querySelectorAll('[data-copy-msg]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      const msgEl = btn.closest('.orca-msg-assistant-wrap')?.querySelector('.orca-msg-assistant')
      const text = msgEl?.innerText ?? msgEl?.textContent ?? ''
      void copyTextToClipboard(text).then(() => {
        btn.classList.add('is-copied')
        btn.innerHTML = SVG_CHECK_ICON
        setTimeout(() => {
          btn.classList.remove('is-copied')
          btn.innerHTML = SVG_COPY_ICON
        }, 1500)
      })
    })
  })

  mount.querySelectorAll('[data-modal-sub]').forEach((btn) => {
    btn.addEventListener('click', () => openSubagentInModal(btn.dataset.modalSub))
  })

  mount.querySelectorAll('[data-needs-choose]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [, uid, idxStr] = btn.dataset.needsChoose.split(':')
      const item = (bot.items || []).find((i) => i.uid === uid)
      const opt = item?.questionOptions?.[Number(idxStr)]
      if (item && opt) void executeNeedsYouAnswer(bot, item, opt.value)
    })
  })

  mount.querySelectorAll('[data-needs-custom-submit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [prefix, uid] = btn.dataset.needsCustomSubmit.split(':')
      const item = (bot.items || []).find((i) => i.uid === uid)
      const inp = document.getElementById(`needsCustom_${prefix}_${uid}`)
      if (item && inp?.value.trim()) void executeNeedsYouAnswer(bot, item, inp.value.trim())
    })
  })
}

function patchChatModalStream(bot, opts = {}) {
  if (!bot || !state.chatModalBotKey || state.chatModalBotKey !== bot.key) return
  if (state.chatModalView !== 'chat' && state.chatModalView !== 'worker') return
  const mount = document.getElementById('chatStreamMount')
  const scrollBody = document.getElementById('chatModalScrollBody')
  if (!mount || !scrollBody) return

  const mdOpts = { resolveLocalImage: getImageResolverForEnv(bot.environment) }
  let sig = ''
  let nextHtml = ''
  let isLiveActive = false

  if (state.chatModalView === 'chat') {
    const activeChat = (bot.chats || []).find((c) => c.id === state.selectedChatId) || (bot.chats || []).find((c) => c.home) || (bot.chats || [])[0] || null
    const targetKey = `chat::${bot.key}::${state.selectedChatId}`
    const opt = state.optimisticPending?.targetKey === targetKey ? state.optimisticPending : null
    const isChatWorking = Boolean(
      state.chatHistory?.turnState === 'working' || state.chatSending || opt || activeChat?.state === 'working'
    )
    const needsItems = (bot.items || []).filter(
      (i) => i.status === 'needs-you' && (!i.chatId || !activeChat || i.chatId === activeChat.id || activeChat.home)
    )

    sig = computeStreamSignature({
      view: 'chat',
      targetId: state.selectedChatId,
      loading: state.chatLoading,
      history: state.chatHistory,
      isWorking: isChatWorking,
      needsItems,
      optimistic: opt
    })
    if (!opts.forcePatch && sig === state.lastStreamSignature) {
      if (isChatWorking) ensureElapsedTickerRunning()
      return
    }
    state.lastStreamSignature = sig
    isLiveActive = isChatWorking

    const pinnedNeeds = needsItems.map((it) => renderInlineNeedsCard(bot, it, 'modalchat')).join('')
    const liveTelemetryHtml = !opt && isChatWorking ? renderLiveTelemetryBlock(state.chatHistory, true) : ''

    let transcriptHtml = ''
    if (state.chatLoading && !state.chatHistory && !opt) {
      transcriptHtml = '<div class="orca-muted" style="text-align:center;padding:56px 0">正在读取对话历史…</div>'
    } else if (!state.selectedChatId) {
      transcriptHtml = '<div class="orca-muted" style="text-align:center;padding:56px 0">该 Bot 尚无活跃聊天，按 N 可快速发起新对话。</div>'
    } else if (state.chatHistory && !state.chatHistory.ok && !opt) {
      transcriptHtml = `<div class="orca-muted" style="padding:20px">暂时无法加载对话（${esc(state.chatHistory.error || '未知错误')}）</div>`
    } else {
      transcriptHtml = renderTranscriptMessages(state.chatHistory?.entries || [], {
        activeLabel: bot.name,
        isWorking: isChatWorking,
        suppressTrailingWork: Boolean(liveTelemetryHtml),
        emptyText: '暂无对话消息，在下方输入开始交流。',
        mdOpts,
        hasOptimistic: Boolean(opt)
      })
    }

    const optHtml = opt ? renderOptimisticPendingHtml(opt, mdOpts) : ''
    const swrFoot =
      state.chatLoading && state.chatHistory?._isSwrSeed
        ? '<div class="orca-swr-stream-foot"><span class="orca-think-spinner" style="width:11px;height:11px"></span><span>正在拉取完整对话历史…</span></div>'
        : ''
    nextHtml = `${transcriptHtml}${optHtml}${liveTelemetryHtml}${pinnedNeeds}${swrFoot}`
  } else {
    const found = findWorker(state.chatModalEntityId)
    const w = found?.worker
    const wh = state.workerHistory
    const targetKey = `worker::${bot.key}::${state.chatModalEntityId}`
    const opt = state.optimisticPending?.targetKey === targetKey ? state.optimisticPending : null
    const isWorking = Boolean(
      wh?.turnState === 'working' || wh?.outcome === 'in_progress' || state.workerSending || opt || w?.state === 'working'
    )

    sig = computeStreamSignature({
      view: 'worker',
      targetId: state.chatModalEntityId,
      loading: state.workerLoading,
      history: wh,
      isWorking,
      optimistic: opt,
      subagents: w?.subagents || []
    })
    if (!opts.forcePatch && sig === state.lastStreamSignature) {
      if (isWorking) ensureElapsedTickerRunning()
      return
    }
    state.lastStreamSignature = sig
    isLiveActive = isWorking

    const liveTelemetryHtml = !opt && isWorking ? renderLiveTelemetryBlock(wh, true) : ''
    let transcriptHtml = ''
    if (state.workerLoading && !wh && !opt) {
      transcriptHtml = '<div class="orca-muted" style="text-align:center;padding:56px 0">正在读取 Worker 对话记录…</div>'
    } else {
      transcriptHtml = renderTranscriptMessages(wh?.entries || [], {
        activeLabel: w?.title || 'Worker',
        isWorking,
        suppressTrailingWork: Boolean(liveTelemetryHtml && isWorking),
        emptyText: '该 Worker 暂无对话记录。',
        mdOpts,
        hasOptimistic: Boolean(opt)
      })
    }

    const optHtml = opt ? renderOptimisticPendingHtml(opt, mdOpts) : ''
    const subagentFootHtml =
      (w?.subagents || []).length > 0
        ? `
          <div style="display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding-top:4px">
            <span class="orca-muted" style="font-size:11px">子 Agent:</span>
            ${w.subagents
              .map(
                (s) => `<button type="button" class="orca-btn" style="height:24px;font-size:11px;padding:0 9px" data-modal-sub="${esc(s.id)}">${esc(s.role)} · ${esc(s.status)}</button>`
              )
              .join('')}
          </div>
        `
        : ''
    const swrFoot =
      state.workerLoading && wh?._isSwrSeed
        ? '<div class="orca-swr-stream-foot"><span class="orca-think-spinner" style="width:11px;height:11px"></span><span>正在拉取完整 Worker 轨迹…</span></div>'
        : ''
    nextHtml = `${transcriptHtml}${optHtml}${liveTelemetryHtml}${subagentFootHtml}${swrFoot}`
  }

  // Smart sticky-bottom scroll snapshot BEFORE patching stream DOM
  const prevDistFromBottom = scrollBody.scrollHeight - scrollBody.scrollTop - scrollBody.clientHeight
  const wasNearBottom = prevDistFromBottom <= 100
  const savedScrollTop = scrollBody.scrollTop

  // Preserve open state of every `<details data-detail-key="...">` inside stream
  const openDetailKeys = new Set()
  mount.querySelectorAll('details[data-detail-key][open]').forEach((d) => {
    openDetailKeys.add(d.dataset.detailKey)
  })

  // ONLY update `#chatStreamMount` — NEVER touch `#chatModalFooter` or `#chatComposerInput`!
  mount.innerHTML = nextHtml

  if (openDetailKeys.size > 0) {
    mount.querySelectorAll('details[data-detail-key]').forEach((d) => {
      if (openDetailKeys.has(d.dataset.detailKey)) d.open = true
    })
  }

  bindStreamEvents(bot)
  hydrateChatImages(bot.environment)
  updateChatPositionRail()

  if (opts.forceScrollBottom || wasNearBottom) {
    scrollChatBottom(Boolean(opts.smoothScroll))
  } else {
    scrollBody.scrollTop = savedScrollTop
    state.hasUnreadBelow = true
    document.getElementById('btnJumpChatBottom')?.classList.add('is-visible')
  }

  if (isLiveActive || mount.querySelector('[data-live-active="1"]')) {
    ensureElapsedTickerRunning()
  }
}

function mountPersistentChatOrWorkerShell(bot, mountKey) {
  const isWorker = state.chatModalView === 'worker'
  const activeChat = !isWorker
    ? (bot.chats || []).find((c) => c.id === state.selectedChatId) || (bot.chats || []).find((c) => c.home) || (bot.chats || [])[0] || null
    : null
  const found = isWorker ? findWorker(state.chatModalEntityId) : null
  const w = found?.worker || null
  const wh = isWorker ? state.workerHistory : null
  const canReply = isWorker ? (wh ? Boolean(wh.canReply) : Boolean(w?.isActive || w?.orcaSessionId)) : true

  const headerTitle = isWorker ? w?.title || 'Worker' : activeChat?.home ? bot.name : activeChat?.title || bot.name
  const headerSub = isWorker ? `${bot.name} · ${bot.host}` : activeChat?.home ? `${bot.host} · Home` : `${bot.name} · ${bot.host}`
  const mm = resolveDisplayModelMeta(bot, w, isWorker ? wh : state.chatHistory)
  const modelMetaLabel = [mm.modelLabel || mm.agentName, mm.effortLabel].filter(Boolean).join(' ')

  const workerCtxRowHtml = isWorker
    ? `
      <details class="orca-worker-ctx-row" id="chatWorkerCtxRow">
        <summary>
          <span id="workerCtxAvatarSlot">${renderBotAvatarHtml(bot, 18, state.avatarCache)}</span>
          <span>任务</span>
          <span class="orca-worker-ctx-bot">${esc(bot.name)}</span>
          <span class="orca-worker-ctx-title" title="${esc(w?.title || 'Worker')}">${esc(w?.title || 'Worker')}</span>
          <span class="orca-worker-ctx-chev">›</span>
        </summary>
        <div class="orca-worker-ctx-detail">
          <div class="orca-worker-subbar-meta">
            ${w?.branch ? `<span class="orca-worker-subbar-code" title="${esc(w.branch)}">${esc(w.branch)}</span>` : ''}
            ${w?.dispatchId ? `<span>·</span><span class="orca-worker-subbar-code">${esc(w.dispatchId)}</span>` : ''}
            ${w?.workspacePath ? `<span>·</span><span class="orca-worker-subbar-code" title="${esc(w.workspacePath)}">${esc(w.workspacePath)}</span>` : ''}
          </div>
          <div class="orca-row">
            ${w?.workspaceId ? '<button type="button" class="orca-btn" style="height:24px;font-size:11px;padding:0 9px" id="btnFocusWorkerWs">聚焦工作区</button>' : ''}
            ${w?.terminalId ? '<button type="button" class="orca-btn" style="height:24px;font-size:11px;padding:0 9px" id="btnFocusWorkerTerm">聚焦终端</button>' : ''}
          </div>
        </div>
      </details>
    `
    : ''

  const openNativeBtn = isWorker
    ? w?.workspaceId || w?.orcaSessionId
      ? '<button type="button" class="orca-text-ghost" id="btnFocusWorkerOrca" title="在 Orca 中聚焦">↗ 在 Orca 打开</button>'
      : ''
    : '<button type="button" class="orca-text-ghost" id="btnFocusOrcaBot" title="在 Orca 原生窗口打开">↗ 在 Orca 打开</button>'

  el.chatModal.innerHTML = `
    <div class="orca-chat-topbar" id="chatModalHeader">
      <div class="orca-chat-topbar-left">
        <span id="chatHeaderAvatarSlot">${renderBotAvatarHtml(bot, 22, state.avatarCache)}</span>
        <div class="orca-chat-topbar-title-wrap">
          <span class="orca-chat-topbar-title" id="chatHeaderTitle" title="${esc(headerTitle)}">${esc(headerTitle)}</span>
          <span class="orca-chat-header-sep">·</span>
          <span class="orca-chat-header-sub">${esc(headerSub)}</span>
          <span id="chatHeaderStatusSlot"></span>
          <span class="orca-swr-sync-pill" id="chatSwrSyncBadge" style="display:none">同步中…</span>
        </div>
      </div>
      <div class="orca-chat-topbar-actions">
        <button type="button" class="orca-icon-ghost" id="${isWorker ? 'btnReloadWorkerChat' : 'btnReloadChat'}" title="刷新消息">↻</button>
        <button type="button" class="orca-icon-ghost" id="btnModalOpenConfig" title="Bot 配置 / SOUL / MCP">⚙</button>
        ${openNativeBtn}
        <button type="button" class="orca-icon-ghost" id="btnCloseChatModal" title="关闭 (Esc)">×</button>
      </div>
    </div>
    ${workerCtxRowHtml}
    <div class="orca-chat-body-wrap">
      <div class="orca-chat-body" id="chatModalScrollBody">
        <div class="orca-chat-stream" id="chatStreamMount"></div>
      </div>
      <nav class="orca-msg-rail" id="chatPositionRail" aria-label="消息位置导航"></nav>
      <button type="button" class="orca-jump-bottom-btn" id="btnJumpChatBottom" title="回到底部">↓ 最新消息</button>
    </div>
    <div class="orca-chat-composer-lg" id="chatModalFooter">
      <div class="orca-chat-composer-inner">
        ${isWorker ? '' : '<div id="runningWorkersSlot"></div>'}
        <div class="orca-native-composer-card" id="composerDropZone" style="${canReply ? 'display:flex' : 'display:none'}">
          <div class="orca-attach-strip" id="composerAttachStrip" style="${state.pendingAttachments.length > 0 ? 'display:flex' : 'display:none'}">${renderPendingAttachmentsInner()}</div>
          <textarea id="chatComposerInput" class="orca-native-composer-input" rows="2" placeholder="有问题尽管问，@ 或 /" ${!isWorker && !state.selectedChatId ? 'disabled' : ''}></textarea>
          <div class="orca-native-composer-bar">
            <div class="orca-native-composer-meta">
              <button type="button" class="orca-composer-attach-btn" id="btnAddAttachment" title="添加图片或文件 (支持粘贴/拖拽)" ${!isWorker && !state.selectedChatId ? 'disabled' : ''}>＋</button>
              <span class="orca-composer-shield-btn" title="${isWorker ? 'Worker 受控执行 · 支持剪贴板粘贴与拖拽上传' : '标准权限与沙盒保护 · 支持剪贴板粘贴与拖拽上传'}">${SVG_SHIELD_ICON}</span>
            </div>
            <div class="orca-native-composer-actions">
              <span class="orca-composer-meta-pill" id="composerModelMetaPill"><span class="orca-composer-meta-dot"></span><span id="composerModelMetaText">${esc(modelMetaLabel)}</span></span>
              <span class="orca-composer-ring" title="实时上下文状态">${SVG_PROGRESS_RING}</span>
              <button type="button" class="orca-composer-stop-btn" id="btnStopSession" data-can-stop="0" title="${isWorker ? '停止当前 Worker' : '停止当前运行回合'}" style="display:none"><span class="orca-composer-stop-sq"></span></button>
              <button type="button" class="orca-composer-send-circle" id="${isWorker ? 'btnSendWorkerMsg' : 'btnSendChat'}" title="${isWorker ? '发送补充指令 (Enter)' : '发送消息 (Enter)'}">↑</button>
            </div>
          </div>
        </div>
        ${isWorker ? `<div class="orca-readonly-footer" id="workerReadonlyBanner" style="${canReply ? 'display:none' : 'display:block'}">该 Worker 已结束并释放（只读会话记录）</div>` : ''}
      </div>
    </div>
  `

  state.modalMountKey = mountKey
  state.lastStreamSignature = null
  state.lastHeaderSignature = null
  state.lastRunningPillSignature = null
  bindPersistentChatOrWorkerEvents(bot)
}

function renderChatModal(opts = {}) {
  const bot = findBot(state.chatModalBotKey)
  if (!bot) {
    el.chatModalBackdrop.classList.remove('is-open')
    state.modalMountKey = null
    return
  }

  el.chatModalBackdrop.classList.add('is-open')

  const targetMountKey = getCurrentModalMountKey(bot)

  // Persistent 3-part zero-flicker path for `chat` and `worker` views!
  if (state.chatModalView === 'chat' || state.chatModalView === 'worker') {
    const needsMount = opts.forceRemount || state.modalMountKey !== targetMountKey || !document.getElementById('chatStreamMount')
    if (needsMount) {
      mountPersistentChatOrWorkerShell(bot, targetMountKey)
    }
    patchChatModalHeader(bot)
    patchChatModalStream(bot, {
      forcePatch: needsMount,
      forceScrollBottom: Boolean(opts.forceScrollBottom),
      smoothScroll: Boolean(opts.smoothScroll)
    })
    return
  }

  // Non-streaming static views (`draft-chat`, `subagent`, `config`)
  state.modalMountKey = targetMountKey
  state.lastStreamSignature = null
  state.lastHeaderSignature = null
  state.lastRunningPillSignature = null

  const hiddenSet = new Set(state.layout.hiddenChatIds || [])
  const allUnclosedChats = (bot.chats || []).filter((c) => !c.closed)
  const hiddenCountForBot = allUnclosedChats.filter((c) => !c.home && hiddenSet.has(c.id)).length
  let mainHtml = ''

  if (state.chatModalView === 'draft-chat') {
    const chosenAgentId = state.draftChatAgent || bot.agent || 'antigravity'
    const chosenAgentName = state.draftChatAgentName || getAgentDisplayName(chosenAgentId)
    const isSideAgent = chosenAgentId.toLowerCase() !== (bot.agent || '').toLowerCase()
    const mm = resolveDisplayModelMeta(bot, null, { agent: chosenAgentId })
    const modelMetaLabel = isSideAgent
      ? chosenAgentName
      : [mm.modelLabel || chosenAgentName, mm.effortLabel].filter(Boolean).join(' ')
    const optHtml =
      state.optimisticPending?.targetKey === `draft-chat::${bot.key}`
        ? `<div class="orca-chat-messages">${renderOptimisticPendingHtml(state.optimisticPending, { resolveLocalImage: getImageResolverForEnv(bot.environment) })}</div>`
        : ''
    mainHtml = `
      <div class="orca-chat-topbar" id="chatModalHeader">
        <div class="orca-chat-topbar-left">
          ${renderBotAvatarHtml(bot, 22, state.avatarCache)}
          <div class="orca-chat-topbar-title-wrap">
            <span class="orca-chat-topbar-title">${esc(bot.name)}</span>
            <span class="orca-chat-header-sep">·</span>
            <span class="orca-chat-header-sub">新聊天</span>
            <span class="orca-draft-agent-badge" title="智能体：${esc(chosenAgentName)}">${getAgentIconSvg(chosenAgentId, 13)}<span>${esc(chosenAgentName)}</span></span>
          </div>
        </div>
        <div class="orca-chat-topbar-actions">
          <button type="button" class="orca-icon-ghost" id="btnSwitchDraftAgent" title="切换智能体">⇄</button>
          <button type="button" class="orca-icon-ghost" id="btnCloseChatModal" title="关闭 (Esc)">×</button>
        </div>
      </div>
      <div class="orca-chat-body-wrap">
        <div class="orca-chat-body" id="chatModalScrollBody">
          <div class="orca-chat-stream" id="chatStreamMount">
            ${
              optHtml ||
              `
              <div class="orca-chat-empty-draft">
                ${renderBotAvatarHtml(bot, 48, state.avatarCache)}
                <div class="orca-chat-empty-draft-title">${esc(bot.name)}</div>
                <div class="orca-chat-empty-draft-sub">${
                  isSideAgent
                    ? `支线聊天 · ${esc(chosenAgentName)}（发送首条消息后创建，直接关闭不留空会话）`
                    : '发送首条消息开始对话，直接关闭不留空会话'
                }</div>
              </div>
              `
            }
          </div>
        </div>
      </div>
      <div class="orca-chat-composer-lg" id="chatModalFooter">
        <div class="orca-chat-composer-inner">
          <div class="orca-native-composer-card" id="composerDropZone">
            <div class="orca-attach-strip" id="composerAttachStrip" style="${state.pendingAttachments.length > 0 ? 'display:flex' : 'display:none'}">${renderPendingAttachmentsInner()}</div>
            <textarea id="chatComposerInput" class="orca-native-composer-input" rows="2" placeholder="有问题尽管问，@ 或 /">${esc(state.draftChatBody)}</textarea>
            <div class="orca-native-composer-bar">
              <div class="orca-native-composer-meta">
                <button type="button" class="orca-composer-attach-btn" id="btnAddAttachment" title="添加图片或文件 (支持粘贴/拖拽)">＋</button>
                <span class="orca-composer-shield-btn" title="支持剪贴板粘贴与拖拽上传">${SVG_SHIELD_ICON}</span>
              </div>
              <div class="orca-native-composer-actions">
                <span class="orca-composer-meta-pill" id="composerModelMetaPill">${getAgentIconSvg(chosenAgentId, 13)}<span id="composerModelMetaText">${esc(modelMetaLabel)}</span></span>
                <button type="button" class="orca-composer-send-circle" id="btnSendDraftChat" title="发送消息 (Enter)" ${state.chatSending ? 'disabled' : ''}>↑</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `
  } else if (state.chatModalView === 'subagent') {
    const found = findSubagent(state.chatModalEntityId)
    const s = found?.subagent
    const subEntries = []
    if (s?.promptExcerpt) {
      subEntries.push({ kind: 'message', role: 'user', text: s.promptExcerpt })
    }
    const metaLines = [
      `**状态**：${s?.status || 'unknown'}`,
      s?.model ? `**模型**：\`${s.model}\`` : null,
      `**来源**：${s?.source || '-'} · 主机 \`${s?.host || bot.host}\``,
      found?.worker ? `**父 Worker**：${found.worker.title}` : null
    ].filter(Boolean)
    subEntries.push({ kind: 'message', role: 'assistant', text: metaLines.join('\n\n') })

    mainHtml = `
      <div class="orca-chat-topbar" id="chatModalHeader">
        <div class="orca-chat-topbar-left">
          ${renderBotAvatarHtml(bot, 26, state.avatarCache)}
          <div class="orca-chat-topbar-title-wrap">
            <span class="orca-chat-topbar-title">${esc(s?.role || 'Subagent')}</span>
            <span class="orca-chat-header-sep">·</span>
            <span class="orca-chat-header-sub">Subagent · ${esc(s?.typeName || s?.source || 'agent')}</span>
            <span class="orca-chat-status-inline">${esc(s?.status || '')}</span>
          </div>
        </div>
        <div class="orca-chat-topbar-actions">
          ${found?.worker ? `<button type="button" class="orca-text-ghost" id="btnBackToParentWorker" data-parent-worker="${esc(found.worker.id)}">← 返回父 Worker</button>` : ''}
          <button type="button" class="orca-icon-ghost" id="btnCloseChatModal" title="关闭 (Esc)">×</button>
        </div>
      </div>
      <div class="orca-chat-body" id="chatModalScrollBody">
        <div class="orca-chat-stream" id="chatStreamMount">
          ${renderTranscriptMessages(subEntries, {
            activeLabel: s?.role || 'Subagent',
            isWorking: s?.status === 'working',
            emptyText: '暂无 Subagent 详情。',
            mdOpts: { resolveLocalImage: getImageResolverForEnv(bot.environment) }
          })}
        </div>
      </div>
      <div class="orca-readonly-footer" id="chatModalFooter">Subagent 会话摘要（只读）</div>
    `
  } else {
    // Standalone 'config' view inside spacious Center Modal
    const models = state.botModelsData?.models || []
    const modelOpts = models.map((m) => `<option value="${esc(m.id)}">${esc(m.label)} (${esc(m.id)})</option>`).join('')
    const efforts = models[0]?.efforts || [
      { value: 'low', label: '低 (Low)' },
      { value: 'medium', label: '中 (Medium)' },
      { value: 'high', label: '高 (High)' },
      { value: 'xhigh', label: '极高 (Extra)' }
    ]
    const effortOpts = efforts.map((ef) => `<option value="${esc(ef.value)}">${esc(localizeEffortLabel(ef.value))} (${esc(ef.label)})</option>`).join('')
    const fileContent =
      state.botFileTab === 'SOUL.md'
        ? state.botFiles?.soulContent ?? bot.soulPreview ?? ''
        : state.botFiles?.memoryContent ?? ''
    const fileEditable = Boolean(state.botFiles?.editable)
    const ownTools = state.botTools?.own || []
    const inheritedTools = state.botTools?.inherited || []

    mainHtml = `
      <div class="orca-chat-topbar" id="chatModalHeader">
        <div class="orca-chat-topbar-left">
          <button type="button" class="orca-text-ghost" id="btnBackToChat">← 返回对话</button>
          ${renderBotAvatarHtml(bot, 26, state.avatarCache)}
          <span class="orca-chat-topbar-title">Bot 配置 · ${esc(bot.name)}</span>
          <span class="orca-chat-header-sep">·</span>
          <span class="orca-chat-header-sub">${esc(bot.host)}</span>
        </div>
        <div class="orca-chat-topbar-actions">
          <button type="button" class="orca-text-ghost" id="btnOpenNativeSettings">原生设置</button>
          <button type="button" class="orca-icon-ghost" id="btnCloseChatModal" title="关闭 (Esc)">×</button>
        </div>
      </div>
      <div class="orca-chat-body">
        <div class="orca-chat-stream">
          <div class="orca-section">
            <div class="orca-section-title"><span>模型与推理强度</span></div>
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
            <textarea class="orca-textarea mono" id="cfgBotFileTextarea" style="min-height:170px" ${fileEditable ? '' : 'readonly'}>${esc(fileContent)}</textarea>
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
                  <div class="orca-row" style="justify-content:space-between;background:var(--card);padding:6px 10px;border-radius:7px;border:1px solid var(--border)">
                    <span style="font-size:12px;font-weight:500">${esc(t.name)}</span>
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
            ${
              hiddenCountForBot > 0
                ? `<div class="orca-row" style="justify-content:space-between;padding-top:4px"><span class="orca-muted">该 Bot 有 ${hiddenCountForBot} 个聊天已从画布隐藏</span><button type="button" class="orca-btn" id="btnRestoreHiddenChats">恢复全部显示</button></div>`
                : ''
            }
          </div>

          <div class="orca-section" style="border-color:var(--sig-danger-border);background:var(--sig-danger-bg)">
            <div class="orca-section-title" style="color:var(--sig-danger)"><span>删除 Bot</span></div>
            <div class="orca-muted">优先触发 Orca 原生确认弹窗执行安全删除，绝不绕过安全边界直改数据库。</div>
            <div class="orca-row" style="justify-content:flex-end">
              <button type="button" class="orca-btn danger" id="btnDeleteBot">删除「${esc(bot.name)}」</button>
            </div>
          </div>
        </div>
      </div>
    `
  }

  el.chatModal.innerHTML = mainHtml
  bindStaticModalEvents(bot)
  if (state.chatModalView === 'subagent') {
    bindStreamEvents(bot)
    hydrateChatImages(bot.environment)
  }
}

function copyTextToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).catch(() => fallbackCopyText(text))
  }
  return Promise.resolve(fallbackCopyText(text))
}

function fallbackCopyText(text) {
  const ta = document.createElement('textarea')
  ta.value = text
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.select()
  try { document.execCommand('copy') } catch { /* ignore */ }
  ta.remove()
}

function bindPersistentChatOrWorkerEvents(bot) {
  document.getElementById('btnCloseChatModal')?.addEventListener('click', closeChatModal)

  // Scroll body passive listener for position rail + smart sticky-bottom tracking
  const scrollBody = document.getElementById('chatModalScrollBody')
  scrollBody?.addEventListener('scroll', () => {
    if (!railScrollRaf) {
      railScrollRaf = window.requestAnimationFrame(() => {
        railScrollRaf = 0
        syncPositionRailActive()
      })
    }
  }, { passive: true })

  document.getElementById('btnJumpChatBottom')?.addEventListener('click', () => {
    scrollChatBottom(true)
  })

  // Auto-grow persistent composer textarea + dynamic ■/↑ toggle
  const composer = document.getElementById('chatComposerInput')
  if (composer) {
    composer.addEventListener('input', () => {
      composer.style.height = 'auto'
      composer.style.height = `${Math.min(180, Math.max(38, composer.scrollHeight))}px`
      syncComposerActionButtons()
    })
  }

  // Safe confirmed Stop button `■` for active Chat / Worker
  document.getElementById('btnStopSession')?.addEventListener('click', async () => {
    const isWorkerView = state.chatModalView === 'worker'
    const w = isWorkerView ? findWorker(state.chatModalEntityId)?.worker : null
    const targetLabel = isWorkerView ? `Worker「${w?.title || 'Worker'}」` : `「${bot.name}」的当前回合`
    if (!window.confirm(`确认要停止 ${targetLabel} 吗？`)) return
    if (!hasOrca || state.demoMode) {
      showToast(`预览模式：已发送停止指令（${targetLabel}）`)
      return
    }
    const res = await requestWorker('swarm.stopSession', {
      kind: isWorkerView ? 'worker' : 'chat',
      chatId: isWorkerView ? w?.orcaSessionId || undefined : state.selectedChatId || undefined,
      dispatchId: isWorkerView ? w?.dispatchId || undefined : undefined,
      environment: bot.environment
    }).catch((err) => ({ ok: false, message: String(err) }))
    showToast(res.message)
    if (res.ok) {
      if (isWorkerView && w) void loadWorkerChatHistory(bot, w, true)
      else if (state.selectedChatId) void loadBotChatHistory(bot, state.selectedChatId, true)
    }
  })

  document.getElementById('btnAddAttachment')?.addEventListener('click', () => {
    el.chatAttachFileInput?.click()
  })
  patchAttachmentStripUI()

  document.getElementById('btnModalOpenConfig')?.addEventListener('click', () => {
    stopChatPolling()
    state.chatModalReturnView = {
      view: state.chatModalView,
      entityId: state.chatModalEntityId,
      chatId: state.selectedChatId
    }
    state.chatModalView = 'config'
    renderChatModal({ forceRemount: true })
    void loadBotConfigData(bot)
  })

  document.getElementById('btnFocusOrcaBot')?.addEventListener('click', () => {
    void openBotInOrcaNative(bot, state.selectedChatId)
  })
  document.getElementById('btnReloadChat')?.addEventListener('click', () => {
    if (state.selectedChatId) void loadBotChatHistory(bot, state.selectedChatId, false)
  })
  document.getElementById('btnReloadWorkerChat')?.addEventListener('click', () => {
    const found = findWorker(state.chatModalEntityId)
    if (found?.worker) void loadWorkerChatHistory(bot, found.worker, false)
  })
  document.getElementById('btnFocusWorkerOrca')?.addEventListener('click', async () => {
    const w = findWorker(state.chatModalEntityId)?.worker
    if (!w) return
    if (!hasOrca) return showToast(`预览模式：在 Orca 中打开 Worker ${w.title}`)
    if (w.workspaceId) {
      const res = await requestWorker('swarm.focusTarget', { kind: 'workspace', workspaceId: w.workspaceId }).catch((e) => ({ message: String(e) }))
      showToast(res.message)
    } else if (w.orcaSessionId) {
      const res = await requestWorker('swarm.focusTarget', { kind: 'bot-chat', botName: bot.name, chatId: w.orcaSessionId, environment: bot.environment }).catch((e) => ({ message: String(e) }))
      showToast(res.message)
    }
  })
  document.getElementById('btnFocusWorkerWs')?.addEventListener('click', async () => {
    const w = findWorker(state.chatModalEntityId)?.worker
    if (!w?.workspaceId) return
    if (!hasOrca) return showToast(`预览模式：聚焦工作区 ${w.workspaceId}`)
    const res = await requestWorker('swarm.focusTarget', { kind: 'workspace', workspaceId: w.workspaceId }).catch((e) => ({ message: String(e) }))
    showToast(res.message)
  })
  document.getElementById('btnFocusWorkerTerm')?.addEventListener('click', async () => {
    const w = findWorker(state.chatModalEntityId)?.worker
    if (!w?.terminalId) return
    if (!hasOrca) return showToast(`预览模式：聚焦终端 ${w.terminalId}`)
    const res = await requestWorker('swarm.focusTarget', { kind: 'terminal', terminalId: w.terminalId }).catch((e) => ({ message: String(e) }))
    showToast(res.message)
  })

  if (state.chatModalView === 'chat') {
    const doSendChat = async () => {
      const inp = document.getElementById('chatComposerInput')
      const rawText = (inp?.value || '').trim()
      const pendingSnapshot = [...state.pendingAttachments]
      if ((!rawText && pendingSnapshot.length === 0) || !state.selectedChatId || state.chatSending) return

      const chatId = state.selectedChatId
      const targetKey = `chat::${bot.key}::${chatId}`
      const startedAtMs = Date.now()
      state.chatSending = true
      state.optimisticPending = {
        targetKey,
        text: rawText,
        mediaPreviews: pendingSnapshot.filter((a) => a.isImage && a.previewUrl).map((a) => ({ previewUrl: a.previewUrl, fileName: a.fileName })),
        fileNames: pendingSnapshot.filter((a) => !a.isImage).map((a) => a.fileName),
        startedAtMs
      }
      // 0ms optimistic render — DO NOT clear composer.value or pendingAttachments until upload & send succeed!
      patchChatModalHeader(bot)
      patchChatModalStream(bot, { forceScrollBottom: true, smoothScroll: true })
      syncComposerActionButtons()
      inp?.focus()

      const up = await uploadPendingAttachmentsAndBuildText(bot, rawText, pendingSnapshot)
      if (!up.ok) {
        state.chatSending = false
        state.optimisticPending = null
        patchChatModalHeader(bot)
        patchChatModalStream(bot)
        syncComposerActionButtons()
        showToast(up.error || '附件上传失败', 4500)
        inp?.focus()
        return
      }
      const text = up.text

      const commitSentMessage = () => {
        if (inp && inp.value.trim() === rawText) {
          inp.value = ''
          inp.style.height = 'auto'
        }
        if (pendingSnapshot.length > 0) {
          const sentIds = new Set(pendingSnapshot.map((a) => a.id))
          state.pendingAttachments = state.pendingAttachments.filter((a) => !sentIds.has(a.id))
          patchAttachmentStripUI()
        }
        if (!state.chatHistory) {
          state.chatHistory = { ok: true, chatId, agent: bot.agent, turnState: 'working', entries: [] }
        }
        state.chatHistory = {
          ...state.chatHistory,
          _isSwrSeed: false,
          turnState: 'working',
          startedAtMs,
          entries: [...(state.chatHistory.entries || []), { kind: 'message', role: 'user', text, timestamp: startedAtMs }]
        }
        state.chatCache[`${bot.environment}::${chatId}`] = state.chatHistory
        state.optimisticPending = null
        state.chatSending = false
        patchChatModalHeader(bot)
        patchChatModalStream(bot, { forceScrollBottom: true, smoothScroll: true })
        syncComposerActionButtons()
        inp?.focus()
      }

      if (state.demoMode || !hasOrca) {
        commitSentMessage()
        setTimeout(() => {
          if (state.chatHistory && state.chatHistory.chatId === chatId) {
            state.chatHistory = {
              ...state.chatHistory,
              turnState: 'done',
              entries: [
                ...(state.chatHistory.entries || []),
                {
                  kind: 'message',
                  role: 'assistant',
                  timestamp: Date.now(),
                  text: `收到：「${text}」。在真实 Orca 环境中会通过 \`orca agent send\` 直接送达 **${bot.name}** 并实时刷新回复。`
                }
              ]
            }
            state.chatCache[`${bot.environment}::${chatId}`] = state.chatHistory
            patchChatModalHeader(bot)
            patchChatModalStream(bot, { smoothScroll: true })
            syncComposerActionButtons()
          }
        }, 480)
        return
      }

      try {
        const res = await requestWorker('swarm.sendChat', {
          chatId,
          environment: bot.environment,
          text
        })
        if (!res || !res.ok) {
          state.chatSending = false
          state.optimisticPending = null
          patchChatModalHeader(bot)
          patchChatModalStream(bot)
          syncComposerActionButtons()
          showToast(res?.message || '发送消息失败', 4500)
          inp?.focus()
          return
        }
        commitSentMessage()
        startChatReplyPolling(bot, chatId)
      } catch (err) {
        state.chatSending = false
        state.optimisticPending = null
        patchChatModalHeader(bot)
        patchChatModalStream(bot)
        syncComposerActionButtons()
        showToast(`发送失败：${err instanceof Error ? err.message : String(err)}`, 4500)
        inp?.focus()
      }
    }

    document.getElementById('btnSendChat')?.addEventListener('click', () => void doSendChat())
    composer?.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        void doSendChat()
      }
    })
  } else if (state.chatModalView === 'worker') {
    const doSendWorker = async () => {
      const inp = document.getElementById('chatComposerInput')
      const found = findWorker(state.chatModalEntityId)
      const worker = found?.worker
      const rawText = (inp?.value || '').trim()
      const pendingSnapshot = [...state.pendingAttachments]
      if ((!rawText && pendingSnapshot.length === 0) || !worker || state.workerSending) return

      const targetKey = `worker::${bot.key}::${worker.id}`
      const startedAtMs = Date.now()
      state.workerSending = true
      state.optimisticPending = {
        targetKey,
        text: rawText,
        mediaPreviews: pendingSnapshot.filter((a) => a.isImage && a.previewUrl).map((a) => ({ previewUrl: a.previewUrl, fileName: a.fileName })),
        fileNames: pendingSnapshot.filter((a) => !a.isImage).map((a) => a.fileName),
        startedAtMs
      }
      // 0ms optimistic render — preserve composer.value & pendingAttachments until upload & send succeed!
      patchChatModalHeader(bot)
      patchChatModalStream(bot, { forceScrollBottom: true, smoothScroll: true })
      syncComposerActionButtons()
      inp?.focus()

      const up = await uploadPendingAttachmentsAndBuildText(bot, rawText, pendingSnapshot)
      if (!up.ok) {
        state.workerSending = false
        state.optimisticPending = null
        patchChatModalHeader(bot)
        patchChatModalStream(bot)
        syncComposerActionButtons()
        showToast(up.error || '附件上传失败', 4500)
        inp?.focus()
        return
      }
      const text = up.text

      const commitSentWorkerMessage = () => {
        if (inp && inp.value.trim() === rawText) {
          inp.value = ''
          inp.style.height = 'auto'
        }
        if (pendingSnapshot.length > 0) {
          const sentIds = new Set(pendingSnapshot.map((a) => a.id))
          state.pendingAttachments = state.pendingAttachments.filter((a) => !sentIds.has(a.id))
          patchAttachmentStripUI()
        }
        const baseHist = state.workerHistory || buildFallbackWorkerHistory(worker)
        state.workerHistory = {
          ...baseHist,
          _isSwrSeed: false,
          turnState: 'working',
          startedAtMs: baseHist.startedAtMs || startedAtMs,
          entries: [...(baseHist.entries || []), { kind: 'message', role: 'user', text, timestamp: startedAtMs }]
        }
        state.workerCache[worker.id] = state.workerHistory
        state.optimisticPending = null
        state.workerSending = false
        patchChatModalHeader(bot)
        patchChatModalStream(bot, { forceScrollBottom: true, smoothScroll: true })
        syncComposerActionButtons()
        inp?.focus()
      }

      if (state.demoMode || !hasOrca) {
        commitSentWorkerMessage()
        setTimeout(() => {
          if (state.workerHistory && state.chatModalEntityId === worker.id) {
            state.workerHistory = {
              ...state.workerHistory,
              turnState: 'done',
              entries: [
                ...(state.workerHistory.entries || []),
                {
                  kind: 'message',
                  role: 'assistant',
                  timestamp: Date.now(),
                  text: `已收到补充指令：「${text}」。在真实 Orca 环境中将通过 \`${state.workerHistory.replyMode === 'dispatch' ? 'orca orchestration send' : 'orca agent send'}\` 送达 Worker **${worker.title}**。`
                }
              ]
            }
            state.workerCache[worker.id] = state.workerHistory
            patchChatModalHeader(bot)
            patchChatModalStream(bot, { smoothScroll: true })
            syncComposerActionButtons()
          }
        }, 480)
        return
      }

      try {
        const res = await requestWorker('swarm.sendWorkerMessage', {
          dispatchId: worker.dispatchId || undefined,
          orcaSessionId: worker.orcaSessionId || undefined,
          environment: bot.environment,
          text,
          isActive: state.workerHistory?.replyMode === 'dispatch' ? true : Boolean(worker.isActive)
        })
        if (!res || !res.ok) {
          state.workerSending = false
          state.optimisticPending = null
          patchChatModalHeader(bot)
          patchChatModalStream(bot)
          syncComposerActionButtons()
          showToast(res?.message || '发送指令失败', 4500)
          inp?.focus()
          return
        }
        commitSentWorkerMessage()
        startWorkerReplyPolling(bot, worker)
      } catch (err) {
        state.workerSending = false
        state.optimisticPending = null
        patchChatModalHeader(bot)
        patchChatModalStream(bot)
        syncComposerActionButtons()
        showToast(`发送失败：${err instanceof Error ? err.message : String(err)}`, 4500)
        inp?.focus()
      }
    }

    document.getElementById('btnSendWorkerMsg')?.addEventListener('click', () => void doSendWorker())
    composer?.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        void doSendWorker()
      }
    })
  }
}

function bindStaticModalEvents(bot) {
  document.getElementById('btnCloseChatModal')?.addEventListener('click', closeChatModal)

  document.getElementById('btnBackToChat')?.addEventListener('click', () => {
    const ret = state.chatModalReturnView
    state.chatModalReturnView = null
    if (ret?.view === 'worker' && ret.entityId) {
      openWorkerInModal(ret.entityId)
      return
    }
    const cid = ret?.chatId || state.selectedChatId || bot.chats?.find((c) => c.home)?.id || bot.chats?.[0]?.id || null
    openBotChatModal(bot.key, cid, 'chat')
  })

  document.getElementById('btnBackToParentWorker')?.addEventListener('click', (e) => {
    const pid = e.currentTarget?.dataset?.parentWorker
    if (pid) openWorkerInModal(pid)
  })

  // Draft Chat Composer (1:1 Orca clean blank chat; close without sending leaves zero trace)
  if (state.chatModalView === 'draft-chat') {
    const composer = document.getElementById('chatComposerInput')
    document.getElementById('btnSwitchDraftAgent')?.addEventListener('click', () => openAgentPicker(bot.key))
    document.getElementById('btnAddAttachment')?.addEventListener('click', () => el.chatAttachFileInput?.click())
    patchAttachmentStripUI()

    if (composer) {
      composer.addEventListener('input', (e) => {
        state.draftChatBody = e.target.value
        composer.style.height = 'auto'
        composer.style.height = `${Math.min(180, Math.max(38, composer.scrollHeight))}px`
        syncComposerActionButtons()
      })
    }

    const doCreateAndSend = async () => {
      const rawText = (composer?.value || '').trim()
      const pendingSnapshot = [...state.pendingAttachments]
      if ((!rawText && pendingSnapshot.length === 0) || state.chatSending) return
      const chosenAgent = state.draftChatAgent || bot.agent || 'antigravity'

      state.chatSending = true
      state.optimisticPending = {
        targetKey: `draft-chat::${bot.key}`,
        text: rawText,
        mediaPreviews: pendingSnapshot.filter((a) => a.isImage && a.previewUrl).map((a) => ({ previewUrl: a.previewUrl, fileName: a.fileName })),
        fileNames: pendingSnapshot.filter((a) => !a.isImage).map((a) => a.fileName),
        startedAtMs: Date.now()
      }
      const streamMount = document.getElementById('chatStreamMount')
      if (streamMount) {
        streamMount.innerHTML = `<div class="orca-chat-messages">${renderOptimisticPendingHtml(state.optimisticPending, { resolveLocalImage: getImageResolverForEnv(bot.environment) })}</div>`
        ensureElapsedTickerRunning()
      }
      syncComposerActionButtons()

      const up = await uploadPendingAttachmentsAndBuildText(bot, rawText, pendingSnapshot)
      if (!up.ok) {
        state.chatSending = false
        state.optimisticPending = null
        renderChatModal()
        showToast(up.error || '附件上传失败', 4500)
        return
      }
      if (pendingSnapshot.length > 0) {
        const sentIds = new Set(pendingSnapshot.map((a) => a.id))
        state.pendingAttachments = state.pendingAttachments.filter((a) => !sentIds.has(a.id))
        patchAttachmentStripUI()
      }
      await submitCreateNewBotChat(bot, '', up.text, chosenAgent)
    }
    document.getElementById('btnSendDraftChat')?.addEventListener('click', () => void doCreateAndSend())
    composer?.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void doCreateAndSend() }
    })
    syncComposerActionButtons()
  }

  // Restore hidden chats (available in Bot Config)
  document.getElementById('btnRestoreHiddenChats')?.addEventListener('click', () => {
    const botChatIds = new Set((bot.chats || []).map((c) => c.id))
    state.layout.hiddenChatIds = (state.layout.hiddenChatIds || []).filter((id) => !botChatIds.has(id))
    applyCollisionAvoidance(bot.key)
    persistLayoutNow()
    renderCanvas()
    renderChatModal({ forceRemount: true })
    showToast('已恢复画布上隐藏的聊天')
  })

  // Config sub-events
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
  el.chatModal.querySelectorAll('[data-file-tab]').forEach((btn) => {
    btn.addEventListener('click', () => { state.botFileTab = btn.dataset.fileTab; renderChatModal({ forceRemount: true }) })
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
  el.chatModal.querySelectorAll('[data-rm-tool]').forEach((btn) => {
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
    persistLayoutNow()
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

function startWorkerReplyPolling(bot, worker) {
  if (state.chatPollTimer) return
  ensureElapsedTickerRunning()
  let ticks = 0
  state.chatPollTimer = setInterval(() => {
    ticks++
    if (
      ticks > 240 ||
      state.chatModalBotKey !== bot.key ||
      state.chatModalView !== 'worker' ||
      state.chatModalEntityId !== worker.id
    ) {
      stopChatPolling()
      return
    }
    void loadWorkerChatHistory(bot, worker, true)
  }, 1000)
}

function startChatReplyPolling(bot, chatId) {
  if (state.chatPollTimer) return
  ensureElapsedTickerRunning()
  let ticks = 0
  state.chatPollTimer = setInterval(() => {
    ticks++
    if (ticks > 240 || state.chatModalBotKey !== bot.key || state.selectedChatId !== chatId) {
      stopChatPolling()
      return
    }
    void loadBotChatHistory(bot, chatId, true)
  }, 1000)
}

async function submitCreateNewBotChat(bot, subject, body, chosenAgent = null) {
  const cleanSubject = (subject || '').trim() || body.split(/\r?\n/)[0].trim().slice(0, 30) || '新聊天'
  const effectiveAgent = chosenAgent || bot.agent || 'antigravity'
  state.chatSending = true

  if (state.demoMode || !hasOrca) {
    const newId = `demo-chat-new-${Date.now()}`
    const newChat = {
      id: newId,
      title: cleanSubject,
      home: false,
      closed: false,
      lastActivityAt: Date.now(),
      lastAsked: body,
      lastSaid: `已收到新聊天任务「${cleanSubject}」，正在为你处理。`,
      state: 'working',
      needsYouCount: 0
    }
    bot.chats = [
      ...(bot.chats || []).filter((c) => c.home),
      newChat,
      ...(bot.chats || []).filter((c) => !c.home)
    ]
    state.demoChats[newId] = {
      ok: true,
      chatId: newId,
      agent: effectiveAgent,
      turnState: 'done',
      entries: [
        { kind: 'message', role: 'user', text: body, timestamp: Date.now() },
        {
          kind: 'message',
          role: 'assistant',
          timestamp: Date.now(),
          text: `已收到你在新聊天 **${cleanSubject}**（智能体：\`${getAgentDisplayName(effectiveAgent)}\`）中的消息。`
        }
      ]
    }
    state.chatSending = false
    state.optimisticPending = null
    state.draftChatBody = ''
    openBotChatModal(bot.key, newId, 'chat')
    showToast(`已创建新聊天：${cleanSubject}`)
    return
  }

  try {
    const res = await requestWorker('swarm.createBotChat', {
      botName: bot.name,
      environment: bot.environment,
      subject: cleanSubject,
      body,
      agent: effectiveAgent,
      botAgent: bot.agent,
      worktreeId: bot.worktreeId || undefined
    })
    state.chatSending = false
    state.optimisticPending = null
    if (!res.ok) {
      showToast(res.message, 4200, 'error')
      if (state.chatModalBotKey === bot.key) renderChatModal()
      return
    }

    if (res.fallbackNotice) {
      showToast(res.fallbackNotice, 4200, 'info')
    } else {
      showToast(res.message)
    }

    // Inject optimistic chat entry until next live snapshot lands
    const newChatId = res.chatId || null
    if (newChatId && !(bot.chats || []).some((c) => c.id === newChatId)) {
      const optimisticChat = {
        id: newChatId,
        title: cleanSubject,
        home: false,
        closed: false,
        lastActivityAt: Date.now(),
        lastAsked: body,
        lastSaid: null,
        state: 'working',
        needsYouCount: 0
      }
      bot.chats = [
        ...(bot.chats || []).filter((c) => c.home),
        optimisticChat,
        ...(bot.chats || []).filter((c) => !c.home)
      ]
    }

    state.draftChatBody = ''
    state.draftChatAgent = null
    state.draftChatAgentName = null
    if (newChatId) {
      state.chatCache[`${bot.environment}::${newChatId}`] = {
        ok: true,
        chatId: newChatId,
        agent: res.agent || effectiveAgent,
        turnState: 'working',
        startedAtMs: Date.now(),
        entries: [{ kind: 'message', role: 'user', text: body, timestamp: Date.now() }]
      }
      openBotChatModal(bot.key, newChatId, 'chat')
      startChatReplyPolling(bot, newChatId)
    } else {
      const snap = await requestWorker('swarm.refresh').catch(() => null)
      if (snap) {
        state.liveSnapshot = snap
        state.snapshot = snap
      }
      const updatedBot = findBot(bot.key)
      const newest = (updatedBot?.chats || []).find((c) => !c.home) || updatedBot?.chats?.[0]
      openBotChatModal(bot.key, newest?.id || null, 'chat')
      if (updatedBot && newest?.id) startChatReplyPolling(updatedBot, newest.id)
    }
  } catch (err) {
    state.chatSending = false
    state.optimisticPending = null
    showToast(`创建新聊天失败：${String(err)}`, 4200, 'error')
    if (state.chatModalBotKey === bot.key) renderChatModal()
  }
}

// ===== 1:1 Orca Native Agent Picker for New Chat (N / Mod+N / Right-Click Bot) =====
function getAvailableAgentsForBot(bot) {
  const env = bot?.environment || 'local'
  const rawList =
    (state.prewarmedAgents[env]?.agents?.length ? state.prewarmedAgents[env].agents : null) ||
    (state.prewarmedAgents.local?.agents?.length ? state.prewarmedAgents.local.agents : null) ||
    FALLBACK_AGENT_CATALOG

  const seen = new Set()
  const out = []
  const botDefaultId = String(bot?.agent || '').trim().toLowerCase()

  // Pin Bot's default agent at index 0
  if (botDefaultId) {
    const hit = rawList.find((a) => String(a.id || '').toLowerCase() === botDefaultId)
    out.push({
      id: hit?.id || bot.agent,
      name: getAgentDisplayName(hit || bot.agent),
      isBotDefault: true
    })
    seen.add(botDefaultId)
  }

  for (const a of rawList) {
    const low = String(a?.id || '').trim().toLowerCase()
    if (!low || seen.has(low)) continue
    seen.add(low)
    out.push({
      id: a.id,
      name: getAgentDisplayName(a),
      isBotDefault: false
    })
  }
  return out
}

function getFilteredAgentPickerItems(bot) {
  const all = getAvailableAgentsForBot(bot)
  const q = String(state.agentPickerQuery || '').trim().toLowerCase()
  if (!q) return all
  return all.filter(
    (a) => a.name.toLowerCase().includes(q) || String(a.id || '').toLowerCase().includes(q)
  )
}

function openAgentPicker(botKey) {
  const bot = findBot(botKey)
  if (!bot) return
  closeContextMenu()
  setMoreMenu(false)
  setFocusedBot(bot.key)
  state.agentPickerBotKey = bot.key
  state.agentPickerQuery = ''
  state.agentPickerActiveIdx = 0
  state.agentPickerLoading = false
  renderAgentPickerModal({ mountShell: true })

  // Lazily fetch live installed agents for this bot's host if not yet prewarmed
  const env = bot.environment || 'local'
  if (hasOrca && !state.demoMode && !state.prewarmedAgents[env]?.agents?.length) {
    state.agentPickerLoading = true
    requestWorker('swarm.listAgentsAndModels', { environment: env })
      .then((res) => {
        state.agentPickerLoading = false
        if (res?.ok && Array.isArray(res.agents) && res.agents.length > 0) {
          state.prewarmedAgents[env] = res
          if (state.agentPickerBotKey === bot.key) {
            renderAgentPickerListOnly(bot)
          }
        }
      })
      .catch(() => {
        state.agentPickerLoading = false
      })
  }
}

function closeAgentPicker() {
  state.agentPickerBotKey = null
  state.agentPickerQuery = ''
  state.agentPickerActiveIdx = 0
  el.agentPickerBackdrop?.classList.remove('is-open')
}

function selectAgentForDraftChat(bot, agentItem) {
  if (!bot || !agentItem) return
  closeAgentPicker()
  state.draftChatAgent = agentItem.id
  state.draftChatAgentName = agentItem.name || getAgentDisplayName(agentItem)
  state.draftChatBody = ''
  state.pendingAttachments = []
  openBotChatModal(bot.key, null, 'draft-chat')
}

function renderAgentPickerListOnly(bot) {
  const listEl = document.getElementById('agentPickerList')
  if (!listEl) return
  const items = getFilteredAgentPickerItems(bot)
  if (state.agentPickerActiveIdx >= items.length) {
    state.agentPickerActiveIdx = Math.max(0, items.length - 1)
  }
  if (items.length === 0) {
    listEl.innerHTML = '<div class="orca-picker-empty">未找到匹配的智能体</div>'
    return
  }
  listEl.innerHTML = items
    .map(
      (a, idx) => `
      <button type="button" class="orca-picker-item ${idx === state.agentPickerActiveIdx ? 'is-active' : ''}" data-picker-idx="${idx}" role="option" aria-selected="${idx === state.agentPickerActiveIdx ? 'true' : 'false'}">
        <span class="orca-picker-item-ico">${getAgentIconSvg(a.id, 16)}</span>
        <span class="orca-picker-item-name">${esc(a.name)}</span>
        ${a.isBotDefault ? '<span class="orca-picker-default-pill">默认</span>' : ''}
      </button>
    `
    )
    .join('')

  listEl.querySelectorAll('[data-picker-idx]').forEach((btn) => {
    btn.addEventListener('mouseenter', () => {
      const idx = Number(btn.dataset.pickerIdx)
      if (idx !== state.agentPickerActiveIdx) {
        state.agentPickerActiveIdx = idx
        listEl.querySelectorAll('.orca-picker-item').forEach((elItem, i) => {
          elItem.classList.toggle('is-active', i === idx)
          elItem.setAttribute('aria-selected', i === idx ? 'true' : 'false')
        })
      }
    })
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      const idx = Number(btn.dataset.pickerIdx)
      const chosen = items[idx]
      if (chosen) selectAgentForDraftChat(bot, chosen)
    })
  })

  const activeEl = listEl.querySelector('.orca-picker-item.is-active')
  activeEl?.scrollIntoView?.({ block: 'nearest' })
}

function renderAgentPickerModal(opts = {}) {
  const bot = findBot(state.agentPickerBotKey)
  if (!bot || !el.agentPickerBackdrop || !el.agentPickerModal) return closeAgentPicker()

  el.agentPickerBackdrop.classList.add('is-open')
  if (opts.mountShell || !document.getElementById('agentPickerSearch')) {
    el.agentPickerModal.innerHTML = `
      <div class="orca-picker-search-row">
        <span class="orca-picker-search-ico">${SVG_SEARCH_ICON}</span>
        <input type="text" id="agentPickerSearch" class="orca-picker-search-input" value="${esc(state.agentPickerQuery)}" placeholder="搜索智能体…" autocomplete="off" spellcheck="false" />
      </div>
      <div class="orca-picker-section-head">
        <span>${esc(bot.name)} · 支线聊天</span>
      </div>
      <div class="orca-picker-list" id="agentPickerList" role="listbox"></div>
      <div class="orca-picker-footer">
        <button type="button" class="orca-picker-settings-btn" id="btnAgentPickerSettings">
          <span class="orca-picker-item-ico">${SVG_SETTINGS_ICON}</span>
          <span>智能体设置…</span>
        </button>
      </div>
    `

    const searchInp = document.getElementById('agentPickerSearch')
    searchInp?.addEventListener('input', (e) => {
      state.agentPickerQuery = e.target.value
      state.agentPickerActiveIdx = 0
      renderAgentPickerListOnly(bot)
    })
    searchInp?.addEventListener('keydown', (e) => {
      const items = getFilteredAgentPickerItems(bot)
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        if (items.length > 0) {
          state.agentPickerActiveIdx = (state.agentPickerActiveIdx + 1) % items.length
          renderAgentPickerListOnly(bot)
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        if (items.length > 0) {
          state.agentPickerActiveIdx = (state.agentPickerActiveIdx - 1 + items.length) % items.length
          renderAgentPickerListOnly(bot)
        }
      } else if (e.key === 'Enter') {
        e.preventDefault()
        const chosen = items[state.agentPickerActiveIdx] || items[0]
        if (chosen) selectAgentForDraftChat(bot, chosen)
      } else if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        closeAgentPicker()
      }
    })

    document.getElementById('btnAgentPickerSettings')?.addEventListener('click', (e) => {
      e.stopPropagation()
      closeAgentPicker()
      openBotChatModal(bot.key, null, 'config')
    })

    requestAnimationFrame(() => searchInp?.focus())
  }

  renderAgentPickerListOnly(bot)
}

// ===== Delete / Hide Chat Confirmation Modal =====
function openDeleteChatModal(botKey, chatId) {
  const bot = findBot(botKey)
  const chat = bot?.chats?.find((c) => c.id === chatId)
  if (!bot || !chat) return
  if (chat.home) {
    showToast('Home 主聊天受保护，不可删除')
    return
  }
  state.deleteChatTarget = {
    botKey: bot.key,
    botName: bot.name,
    environment: bot.environment,
    chatId: chat.id,
    chatTitle: chat.title
  }
  state.deleteChatResult = null
  state.deleteChatBusy = false
  renderDeleteChatModal()
}

function closeDeleteChatModal() {
  state.deleteChatTarget = null
  state.deleteChatResult = null
  state.deleteChatBusy = false
  el.deleteChatModalBackdrop.classList.remove('is-open')
}

function hideChatFromCanvas(chatId, chatTitle) {
  const next = new Set(state.layout.hiddenChatIds || [])
  next.add(chatId)
  state.layout.hiddenChatIds = Array.from(next)
  persistLayoutNow()
  if (state.selectedChatId === chatId && state.chatModalBotKey) {
    const bot = findBot(state.chatModalBotKey)
    const fallback = bot?.chats?.find((c) => c.home) || bot?.chats?.find((c) => !next.has(c.id))
    state.selectedChatId = fallback?.id || null
  }
  closeDeleteChatModal()
  renderCanvas()
  if (state.chatModalBotKey) renderChatModal()
  showToast(`已从画布隐藏「${chatTitle}」（可在 Bot 配置页恢复）`)
}

function renderDeleteChatModal() {
  const t = state.deleteChatTarget
  if (!t) return closeDeleteChatModal()
  const hasPerm = Boolean(state.computerUse?.available && state.computerUse?.hasPermission)
  const res = state.deleteChatResult

  el.deleteChatModalBackdrop.classList.add('is-open')
  el.deleteChatModal.innerHTML = `
    <div class="orca-modal-head">
      <div class="orca-modal-title">删除聊天「${esc(t.chatTitle)}」</div>
      <button type="button" class="orca-btn ghost icon-only" id="btnCloseDelChat">×</button>
    </div>
    <div class="orca-modal-body">
      ${
        res
          ? `<div class="orca-section" style="border-color:var(--sig-warn-border);background:var(--sig-warn-bg)">
              <div style="font-size:12.5px;color:var(--fg);line-height:1.5">${esc(res.message)}</div>
            </div>`
          : hasPerm
            ? `<div class="orca-muted" style="font-size:12.5px;line-height:1.55">
                将通过已授权的 Orca 桌面辅助触发原生 <strong>Delete chat</strong> 真实删除「${esc(t.chatTitle)}」，或仅从 Bots Swarm 画布隐藏它。
              </div>`
            : `<div class="orca-section" style="border-color:var(--sig-warn-border);background:var(--sig-warn-bg)">
                <div style="font-size:12.5px;color:var(--fg);line-height:1.55">
                  Orca CLI 暂未提供 <code>chat delete</code> 命令，且当前尚未开启桌面辅助权限（绝不静默伪造删除）。请选择：
                </div>
                <ul style="margin:2px 0 0;padding-left:16px;font-size:12px;color:var(--fg-secondary);line-height:1.6">
                  <li><strong>从画布隐藏此聊天</strong>（可随时在对话窗侧栏恢复）</li>
                  <li><strong>前往 Orca 侧栏删除</strong>（立即定位到该聊天）</li>
                  <li><strong>开启桌面辅助权限</strong>以启用一键原生删除</li>
                </ul>
              </div>`
      }
    </div>
    <div class="orca-modal-foot" style="flex-wrap:wrap">
      <button type="button" class="orca-btn" id="btnCancelDelChat">取消</button>
      <button type="button" class="orca-btn" id="btnOpenChatInOrcaForDel">前往 Orca 侧栏删除</button>
      ${
        !hasPerm
          ? '<button type="button" class="orca-btn" id="btnEnablePermsForDel">开启桌面辅助权限</button>'
          : ''
      }
      <button type="button" class="orca-btn" id="btnHideChatFromCanvas">从画布隐藏</button>
      ${
        hasPerm && !res
          ? `<button type="button" class="orca-btn danger" id="btnExecNativeDelChat" ${state.deleteChatBusy ? 'disabled' : ''}>${state.deleteChatBusy ? '正在删除…' : '原生删除此聊天'}</button>`
          : ''
      }
    </div>
  `

  document.getElementById('btnCloseDelChat')?.addEventListener('click', closeDeleteChatModal)
  document.getElementById('btnCancelDelChat')?.addEventListener('click', closeDeleteChatModal)
  document.getElementById('btnHideChatFromCanvas')?.addEventListener('click', () => {
    hideChatFromCanvas(t.chatId, t.chatTitle)
  })
  document.getElementById('btnOpenChatInOrcaForDel')?.addEventListener('click', async () => {
    const bot = findBot(t.botKey)
    if (bot) await openBotInOrcaNative(bot, t.chatId)
    closeDeleteChatModal()
  })
  document.getElementById('btnEnablePermsForDel')?.addEventListener('click', async () => {
    if (!hasOrca) return showToast('预览模式：orca computer permissions')
    const permRes = await requestWorker('swarm.triggerNativeUi', { action: 'open-permissions' }).catch((e) => ({ message: String(e) }))
    showToast(permRes.message, 3500)
  })
  document.getElementById('btnExecNativeDelChat')?.addEventListener('click', async () => {
    if (state.deleteChatBusy) return
    if (!hasOrca) {
      hideChatFromCanvas(t.chatId, t.chatTitle)
      return
    }
    state.deleteChatBusy = true
    renderDeleteChatModal()
    const delRes = await requestWorker('swarm.deleteBotChat', {
      botName: t.botName,
      chatId: t.chatId,
      chatTitle: t.chatTitle,
      environment: t.environment
    }).catch((e) => ({ ok: false, deleted: false, fallbackRecommended: true, message: String(e) }))
    state.deleteChatBusy = false
    if (delRes.deleted) {
      showToast(delRes.message, 3500)
      closeDeleteChatModal()
      void refreshLiveSnapshot()
    } else {
      state.deleteChatResult = delRes
      renderDeleteChatModal()
    }
  })
}

// ===== Right Floating Drawer (Edges ONLY!) =====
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
    renderEdgeDrawerPanel()
    return
  }

  try {
    const res = await requestWorker('swarm.previewEdgeHandshake', payload)
    state.edgePreview = res
    state.edgePreviewEdgeId = edge.id
    renderEdgeDrawerPanel()
  } catch { /* ignore */ }
}

function selectEdge(edgeId) {
  closeContextMenu()
  setMoreMenu(false)
  state.selected = edgeId ? { kind: 'edge', id: edgeId } : null
  state.edgePreview = null
  state.edgePreviewEdgeId = null
  renderCanvas()
  renderEdgeDrawerPanel()
  if (edgeId) {
    const edge = buildMergedEdges().find((e) => e.id === edgeId)
    if (edge && edge.kind === 'manual') void loadEdgeHandshakePreview(edge)
  }
}

function renderEdgeDrawerPanel() {
  if (!state.selected || state.selected.kind !== 'edge') {
    el.drawer.classList.remove('is-open')
    return
  }
  const edge = buildMergedEdges().find((e) => e.id === state.selected.id)
  if (!edge) {
    state.selected = null
    el.drawer.classList.remove('is-open')
    return
  }
  el.drawer.classList.add('is-open')
  renderEdgeDrawer(edge)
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

function bindEdgeDrawerEvents(edge, srcBot, dstBot) {
  document.getElementById('btnCloseDrawer')?.addEventListener('click', () => selectEdge(null))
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
    persistLayoutNow()
    renderCanvas()
    const latest = buildMergedEdges().find((e) => e.id === edge.id)
    if (latest) { renderEdgeDrawerPanel(); void loadEdgeHandshakePreview(latest) }
  })
  document.getElementById('btnDeleteEdge')?.addEventListener('click', () => {
    state.layout.manualEdges = state.layout.manualEdges.filter((e) => e.id !== edge.id)
    persistLayoutNow()
    selectEdge(null)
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
      style: 'orthogonal',
      animated: false,
      createdAt: Date.now(),
      synced: false,
      syncedAt: null,
      syncStatus: 'draft'
    })
    persistLayoutNow()
    selectEdge(newId)
  })
  document.getElementById('btnConfirmHandshake')?.addEventListener('click', async () => {
    if (!srcBot || !dstBot || state.edgeSending) return
    const labelVal = document.getElementById('edgeLabelInput')?.value?.trim() || edge.label
    const descVal = document.getElementById('edgeDescInput')?.value?.trim() || labelVal
    const relVal = document.getElementById('edgeRelSelect')?.value || edge.relation
    state.edgeSending = true
    renderEdgeDrawerPanel()

    if (state.demoMode || !hasOrca) {
      setTimeout(() => {
        state.edgeSending = false
        const target = state.layout.manualEdges.find((e) => e.id === edge.id)
        if (target) {
          Object.assign(target, { label: labelVal, description: descVal, relation: relVal, synced: true, syncedAt: Date.now(), syncStatus: 'synced' })
        }
        renderCanvas()
        renderEdgeDrawerPanel()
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
      renderEdgeDrawerPanel()
    } catch (err) {
      state.edgeSending = false
      showToast(`建联发送失败：${String(err)}`, 3500)
      renderEdgeDrawerPanel()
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
    const chat = (bot.chats || []).find((c) => c.id === targetChatId)
    if (chat) chat.needsYouCount = Math.max(0, (chat.needsYouCount || 1) - 1)
    if (bot.needsYouCount === 0) { bot.statusKind = 'working'; bot.glow = 'conversing'; bot.statusLabel = '对话中' }
    closeNeedsYouModal()
    renderCanvas()
    if (state.chatModalBotKey === bot.key) renderChatModal()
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
    if (res.ok) {
      closeNeedsYouModal()
      void refreshLiveSnapshot()
      if (state.chatModalBotKey === bot.key) void loadBotChatHistory(bot, targetChatId)
    }
  } catch (err) {
    showToast(`提交失败：${String(err)}`)
  }
}

function openNeedsYouModal(botKey) {
  const bot = findBot(botKey)
  if (!bot) return
  if (!(bot.items || []).some((i) => i.status === 'needs-you')) return openBotChatModal(botKey)
  setFocusedBot(bot.key)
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
    openBotChatModal(bk)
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

// ===== 0ms Instant Pixel-Faithful [Image #2] Create Bot Modal =====
function getAvailableMascots() {
  const fromCatalog = state.mascotIds && state.mascotIds.length > 0 ? state.mascotIds : DEFAULT_MASCOT_IDS
  const unique = Array.from(new Set(fromCatalog))
  return unique.length > 0 ? unique : DEFAULT_MASCOT_IDS
}

function getAgentsForEnv(env) {
  const cached = state.prewarmedAgents[env]
  if (cached?.agents && cached.agents.length > 0) return cached.agents
  return [
    { id: 'antigravity', name: 'Antigravity', isDefault: false },
    { id: 'claude', name: 'Claude', isDefault: false },
    { id: 'codex', name: 'Codex', isDefault: false },
    { id: 'gemini', name: 'Gemini', isDefault: false }
  ]
}

function getReposForEnv(env) {
  const cached = state.prewarmedRepos[env]
  if (Array.isArray(cached)) return cached
  if (!hasOrca) {
    return [
      { id: 'demo-repo-1', path: '/Users/anner/orca-plugin-bots-swarm', displayName: 'orca-plugin-bots-swarm', kind: 'git', environment: env },
      { id: 'demo-repo-2', path: '/Users/anner/fanruan/fx-agent', displayName: 'fx-agent', kind: 'git', environment: env },
      { id: 'demo-repo-3', path: '/Users/anner/Moot', displayName: 'Moot', kind: 'git', environment: env },
      { id: 'demo-repo-4', path: '/Users/anner/mind', displayName: 'mind', kind: 'git', environment: env }
    ]
  }
  return []
}

function renderCreateBotAvatarInner(mascotKey) {
  const fakeBot = { name: state.createForm.name || 'Bot', avatar: mascotKey, avatarKey: mascotKey, avatarDataUri: null }
  return renderBotAvatarHtml(fakeBot, 64, state.avatarCache)
}

function patchCreateBotAvatarPreview() {
  const frame = document.getElementById('cbAvatarFrame')
  if (frame) frame.innerHTML = renderCreateBotAvatarInner(state.createForm.avatar)
  const picker = document.getElementById('cbAvatarPicker')
  if (picker) {
    const mascots = getAvailableMascots()
    picker.innerHTML = mascots
      .map((mk) => {
        const src = resolveAvatarSrc({ avatar: mk, avatarKey: mk }, state.avatarCache)
        const selected = state.createForm.avatar === mk
        return `
          <button type="button" class="orca-cb-mascot-opt ${selected ? 'is-selected' : ''}" data-pick-mascot="${esc(mk)}" title="${esc(mk.replace(/^mascot:/i, ''))}">
            ${src ? `<img src="${esc(src)}" alt="${esc(mk)}" />` : `<span style="font-size:11px;font-weight:600;color:var(--fg-secondary)">${esc(mk.replace(/^mascot:/i, ''))}</span>`}
          </button>
        `
      })
      .join('')
    picker.querySelectorAll('[data-pick-mascot]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation()
        state.createForm.avatar = btn.dataset.pickMascot
        state.createAvatarPickerOpen = false
        picker.classList.remove('is-open')
        patchCreateBotAvatarPreview()
      })
    })
  }
}

function patchCreateBotAgentSelect(env) {
  const sel = document.getElementById('cbAgent')
  if (!sel) return
  const agents = getAgentsForEnv(env)
  const cur = state.createForm.agent || ''
  sel.innerHTML = [
    `<option value="" ${cur === '' ? 'selected' : ''}>聊天默认</option>`,
    ...agents.map((a) => `<option value="${esc(a.id)}" ${cur === a.id ? 'selected' : ''}>${esc(a.name)}</option>`)
  ].join('')
}

function patchCreateBotModelRow(env, agentId) {
  const advRow = document.getElementById('cbAdvancedRow')
  const modelSel = document.getElementById('cbModel')
  const effortSel = document.getElementById('cbEffort')
  const dot = document.getElementById('cbAgentDot')
  if (dot) dot.classList.toggle('is-custom', Boolean(agentId))
  if (!advRow || !modelSel || !effortSel) return

  if (!agentId) {
    advRow.classList.remove('is-visible')
    return
  }
  const data = state.prewarmedModelsByKey[`${env}::${agentId}`] || (state.prewarmedAgents[env]?.selectedAgent === agentId ? state.prewarmedAgents[env] : null)
  const models = data?.models || []
  if (models.length === 0) {
    advRow.classList.remove('is-visible')
    return
  }

  advRow.classList.add('is-visible')
  const curModel = state.createForm.model || ''
  modelSel.innerHTML = [
    `<option value="" ${curModel === '' ? 'selected' : ''}>默认模型</option>`,
    ...models.map((m) => `<option value="${esc(m.id)}" ${curModel === m.id ? 'selected' : ''}>${esc(m.label)}</option>`)
  ].join('')

  const matched = models.find((m) => m.id === curModel) || models[0]
  const efforts = matched?.efforts || []
  const curEffort = state.createForm.effort || ''
  effortSel.innerHTML = [
    `<option value="" ${curEffort === '' ? 'selected' : ''}>默认强度</option>`,
    ...efforts.map((ef) => `<option value="${esc(ef.value)}" ${curEffort === ef.value ? 'selected' : ''}>${esc(ef.label)}</option>`)
  ].join('')
}

function patchCreateBotRepoUI(env) {
  const chipsWrap = document.getElementById('cbRepoChips')
  const pop = document.getElementById('cbRepoPopover')
  const selectedPaths = new Set((state.createForm.worktrees || []).map((w) => w.path))

  if (chipsWrap) {
    chipsWrap.innerHTML = (state.createForm.worktrees || [])
      .map(
        (w) => `
        <span class="orca-cb-repo-chip" title="${esc(w.path)}">
          <span>${esc(w.displayName || w.path)}</span>
          <button type="button" data-rm-repo="${esc(w.path)}" title="取消关联">×</button>
        </span>`
      )
      .join('')
    chipsWrap.querySelectorAll('[data-rm-repo]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation()
        const targetPath = btn.dataset.rmRepo
        state.createForm.worktrees = (state.createForm.worktrees || []).filter((x) => x.path !== targetPath)
        patchCreateBotRepoUI(env)
      })
    })
  }

  if (pop) {
    const repos = getReposForEnv(env)
    if (repos.length === 0) {
      pop.innerHTML = '<div class="orca-muted" style="padding:10px 12px">暂无已注册项目（或正在加载…）</div>'
    } else {
      pop.innerHTML = repos
        .map((r) => {
          const isSel = selectedPaths.has(r.path)
          return `
            <button type="button" class="orca-cb-repo-option ${isSel ? 'is-selected' : ''}" data-toggle-repo-path="${esc(r.path)}" data-toggle-repo-name="${esc(r.displayName)}">
              <div style="min-width:0">
                <div class="orca-cb-repo-opt-name">${esc(r.displayName)}</div>
                <div class="orca-cb-repo-opt-path">${esc(r.path)}</div>
              </div>
              <span style="font-size:12px;color:${isSel ? '#d97706' : 'var(--faint-fg)'};font-weight:600">${isSel ? '✓' : esc(r.kind)}</span>
            </button>
          `
        })
        .join('')
      pop.querySelectorAll('[data-toggle-repo-path]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation()
          const rPath = btn.dataset.toggleRepoPath
          const rName = btn.dataset.toggleRepoName
          const exists = (state.createForm.worktrees || []).some((x) => x.path === rPath)
          if (exists) {
            state.createForm.worktrees = state.createForm.worktrees.filter((x) => x.path !== rPath)
          } else {
            state.createForm.worktrees = [...(state.createForm.worktrees || []), { path: rPath, displayName: rName }]
          }
          patchCreateBotRepoUI(env)
        })
      })
    }
  }
}

function warmEnvDataIfNeeded(env, agentId = '') {
  if (!hasOrca) return
  if (!state.prewarmedAgents[env]) {
    requestWorker('swarm.listAgentsAndModels', { environment: env })
      .then((res) => {
        if (res?.ok) {
          state.prewarmedAgents[env] = res
          if (res.selectedAgent) state.prewarmedModelsByKey[`${env}::${res.selectedAgent}`] = res
          if (state.createModalOpen && state.createForm.targetEnvironment === env) {
            patchCreateBotAgentSelect(env)
            patchCreateBotModelRow(env, state.createForm.agent)
          }
        }
      })
      .catch(() => {})
  }
  if (agentId && !state.prewarmedModelsByKey[`${env}::${agentId}`]) {
    requestWorker('swarm.listAgentsAndModels', { environment: env, agent: agentId })
      .then((res) => {
        if (res?.ok) {
          state.prewarmedModelsByKey[`${env}::${agentId}`] = res
          if (state.createModalOpen && state.createForm.targetEnvironment === env && state.createForm.agent === agentId) {
            patchCreateBotModelRow(env, agentId)
          }
        }
      })
      .catch(() => {})
  }
  if (!state.prewarmedRepos[env]) {
    requestWorker('swarm.listRepos', { environment: env })
      .then((res) => {
        if (res?.ok) {
          state.prewarmedRepos[env] = res.repos || []
          if (state.createModalOpen && state.createForm.targetEnvironment === env) {
            patchCreateBotRepoUI(env)
          }
        }
      })
      .catch(() => {})
  }
}

// 100% SYNCHRONOUS — 0ms open with immediate Name auto-focus!
function openCreateBotModal() {
  closeContextMenu()
  setMoreMenu(false)
  state.createModalOpen = true
  state.createSubmitting = false
  state.createAvatarPickerOpen = false
  state.createRepoPopoverOpen = false
  state.createTemplatePopoverOpen = false

  const mascots = getAvailableMascots()
  if (!state.createForm.avatar || !mascots.includes(state.createForm.avatar)) {
    state.createForm.avatar = mascots.find((m) => m === 'mascot:O1') || mascots[0]
  }

  renderCreateBotModalOnce()

  // 0ms synchronous focus on Name input!
  const nameEl = document.getElementById('cbName')
  if (nameEl) {
    nameEl.focus()
    nameEl.setSelectionRange(nameEl.value.length, nameEl.value.length)
  }

  // Non-blocking background refresh ONLY on cache miss (partial DOM patch, never full re-render!)
  warmEnvDataIfNeeded(state.createForm.targetEnvironment, state.createForm.agent)
  void prefetchMascotAvatarsInBackground()
}

function closeCreateBotModal() {
  state.createModalOpen = false
  state.createAvatarPickerOpen = false
  state.createRepoPopoverOpen = false
  state.createTemplatePopoverOpen = false
  el.createBotModalBackdrop.classList.remove('is-open')
}

function renderCreateBotModalOnce() {
  el.createBotModalBackdrop.classList.add('is-open')

  const envs = state.snapshot?.environments || [{ name: 'local', id: 'local', isLocal: true }]
  const envOptionsHtml = envs
    .map((e) => {
      const val = e.isLocal ? 'local' : e.name
      const label = e.isLocal ? '本地 Mac' : e.name
      return `<option value="${esc(val)}" ${state.createForm.targetEnvironment === val ? 'selected' : ''}>${esc(label)}</option>`
    })
    .join('')

  const tplListHtml = BOT_TEMPLATES.map(
    (tpl) => `
      <button type="button" class="orca-cb-tpl-item" data-apply-tpl="${esc(tpl.id)}">
        <span class="orca-cb-tpl-name">${esc(tpl.name)}</span>
        <span class="orca-cb-tpl-desc">${esc(tpl.purpose)}</span>
      </button>`
  ).join('')

  el.createBotModal.innerHTML = `
    <div class="orca-cb-header">
      <div class="orca-cb-title">新建 bot</div>
      <button type="button" class="orca-cb-close" id="btnCloseCreateModal" title="关闭 (Esc)">${SVG_CLOSE_ICON}</button>
    </div>

    <div class="orca-cb-identity-row">
      <div class="orca-cb-avatar-box" id="cbAvatarBox" title="点击切换 Orca Mascot 头像">
        <div class="orca-cb-avatar-frame" id="cbAvatarFrame">${renderCreateBotAvatarInner(state.createForm.avatar)}</div>
        <button type="button" class="orca-cb-avatar-edit" id="cbAvatarEditBtn" aria-label="更换头像">${SVG_PENCIL_ICON}</button>
      </div>
      <div class="orca-cb-avatar-picker" id="cbAvatarPicker"></div>
      <input type="text" class="orca-cb-name-input" id="cbName" value="${esc(state.createForm.name)}" placeholder="名称" autocomplete="off" />
    </div>

    <textarea class="orca-cb-purpose" id="cbPurpose" placeholder="它是谁，负责做什么">${esc(state.createForm.purpose)}</textarea>

    <div class="orca-cb-selectors">
      <div class="orca-cb-field">
        <label class="orca-cb-label" for="cbEnv">电脑</label>
        <div class="orca-cb-select-wrap">
          <span class="orca-cb-select-ico">${SVG_MONITOR_ICON}</span>
          <select class="orca-cb-select" id="cbEnv">${envOptionsHtml}</select>
          <span class="orca-cb-select-chevron">${SVG_CHEVRON_ICON}</span>
        </div>
      </div>

      <div class="orca-cb-field">
        <label class="orca-cb-label" for="cbAgent">智能体</label>
        <div class="orca-cb-select-wrap">
          <span class="orca-cb-select-ico"><span class="orca-cb-agent-dot" id="cbAgentDot"></span></span>
          <select class="orca-cb-select" id="cbAgent"></select>
          <span class="orca-cb-select-chevron">${SVG_CHEVRON_ICON}</span>
        </div>
      </div>
    </div>

    <div class="orca-cb-advanced-row" id="cbAdvancedRow">
      <div class="orca-cb-field">
        <label class="orca-cb-label" for="cbModel">模型</label>
        <div class="orca-cb-select-wrap" style="height:36px">
          <select class="orca-cb-select" id="cbModel" style="padding-left:12px;font-size:13px"></select>
          <span class="orca-cb-select-chevron">${SVG_CHEVRON_ICON}</span>
        </div>
      </div>
      <div class="orca-cb-field">
        <label class="orca-cb-label" for="cbEffort">推理强度</label>
        <div class="orca-cb-select-wrap" style="height:36px">
          <select class="orca-cb-select" id="cbEffort" style="padding-left:12px;font-size:13px"></select>
          <span class="orca-cb-select-chevron">${SVG_CHEVRON_ICON}</span>
        </div>
      </div>
    </div>

    <div class="orca-cb-repos-row">
      <div id="cbRepoChips" style="display:contents"></div>
      <button type="button" class="orca-cb-repo-btn" id="btnToggleRepoPicker">＋ 关联到项目</button>
      <div class="orca-cb-repo-popover" id="cbRepoPopover"></div>
    </div>

    <div class="orca-cb-footer">
      <div class="orca-cb-template-popover" id="cbTemplatePopover">${tplListHtml}</div>
      <button type="button" class="orca-cb-template-btn" id="btnToggleTemplates">
        ${SVG_GRID_ICON}
        <span>模板</span>
      </button>
      <button type="button" class="orca-cb-submit-btn" id="btnSubmitCreateBot">
        <span id="cbSubmitLabel">创建</span>
        <span class="orca-cb-submit-kbd">⌘ ↩</span>
      </button>
    </div>
  `

  // Hydrate sub-regions from prewarmed cache synchronously
  patchCreateBotAvatarPreview()
  patchCreateBotAgentSelect(state.createForm.targetEnvironment)
  patchCreateBotModelRow(state.createForm.targetEnvironment, state.createForm.agent)
  patchCreateBotRepoUI(state.createForm.targetEnvironment)

  const closeAllSubPopovers = () => {
    state.createAvatarPickerOpen = false
    state.createRepoPopoverOpen = false
    state.createTemplatePopoverOpen = false
    document.getElementById('cbAvatarPicker')?.classList.remove('is-open')
    document.getElementById('cbRepoPopover')?.classList.remove('is-open')
    document.getElementById('cbTemplatePopover')?.classList.remove('is-open')
  }

  document.getElementById('btnCloseCreateModal')?.addEventListener('click', closeCreateBotModal)

  // Avatar picker toggle
  document.getElementById('cbAvatarBox')?.addEventListener('click', (e) => {
    e.stopPropagation()
    const next = !state.createAvatarPickerOpen
    closeAllSubPopovers()
    state.createAvatarPickerOpen = next
    document.getElementById('cbAvatarPicker')?.classList.toggle('is-open', next)
    if (next) void prefetchMascotAvatarsInBackground()
  })

  // Text field state syncing (never re-renders modal!)
  document.getElementById('cbName')?.addEventListener('input', (e) => {
    state.createForm.name = e.target.value
  })
  document.getElementById('cbPurpose')?.addEventListener('input', (e) => {
    state.createForm.purpose = e.target.value
  })

  // Computer (`电脑`) change -> partial update ONLY agent & repo selectors!
  document.getElementById('cbEnv')?.addEventListener('change', (e) => {
    const nextEnv = e.target.value || 'local'
    state.createForm.targetEnvironment = nextEnv
    state.createForm.worktrees = []
    patchCreateBotAgentSelect(nextEnv)
    patchCreateBotModelRow(nextEnv, state.createForm.agent)
    patchCreateBotRepoUI(nextEnv)
    warmEnvDataIfNeeded(nextEnv, state.createForm.agent)
  })

  // Agent (`智能体`) change -> partial update ONLY model/effort row!
  document.getElementById('cbAgent')?.addEventListener('change', (e) => {
    const nextAgent = e.target.value || ''
    state.createForm.agent = nextAgent
    state.createForm.model = ''
    state.createForm.effort = ''
    patchCreateBotModelRow(state.createForm.targetEnvironment, nextAgent)
    if (nextAgent) warmEnvDataIfNeeded(state.createForm.targetEnvironment, nextAgent)
  })

  document.getElementById('cbModel')?.addEventListener('change', (e) => {
    state.createForm.model = e.target.value || ''
    patchCreateBotModelRow(state.createForm.targetEnvironment, state.createForm.agent)
  })
  document.getElementById('cbEffort')?.addEventListener('change', (e) => {
    state.createForm.effort = e.target.value || ''
  })

  // Link to project (`+ 关联到项目`) toggle
  document.getElementById('btnToggleRepoPicker')?.addEventListener('click', (e) => {
    e.stopPropagation()
    const next = !state.createRepoPopoverOpen
    closeAllSubPopovers()
    state.createRepoPopoverOpen = next
    document.getElementById('cbRepoPopover')?.classList.toggle('is-open', next)
    if (next) warmEnvDataIfNeeded(state.createForm.targetEnvironment)
  })

  // Templates (`⊞ 模板`) toggle & apply (direct DOM value fill, zero focus loss!)
  document.getElementById('btnToggleTemplates')?.addEventListener('click', (e) => {
    e.stopPropagation()
    const next = !state.createTemplatePopoverOpen
    closeAllSubPopovers()
    state.createTemplatePopoverOpen = next
    document.getElementById('cbTemplatePopover')?.classList.toggle('is-open', next)
  })

  el.createBotModal.querySelectorAll('[data-apply-tpl]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      const tpl = BOT_TEMPLATES.find((t) => t.id === btn.dataset.applyTpl)
      if (!tpl) return
      state.createForm.template = tpl.id
      state.createForm.name = tpl.name
      state.createForm.purpose = tpl.purpose
      const nameInp = document.getElementById('cbName')
      const purposeInp = document.getElementById('cbPurpose')
      if (nameInp) nameInp.value = tpl.name
      if (purposeInp) purposeInp.value = tpl.purpose
      closeAllSubPopovers()
      nameInp?.focus()
    })
  })

  el.createBotModal.addEventListener('click', (e) => {
    if (
      !e.target.closest('#cbAvatarBox') &&
      !e.target.closest('#cbAvatarPicker') &&
      !e.target.closest('#btnToggleRepoPicker') &&
      !e.target.closest('#cbRepoPopover') &&
      !e.target.closest('#btnToggleTemplates') &&
      !e.target.closest('#cbTemplatePopover')
    ) {
      closeAllSubPopovers()
    }
  })

  const doSubmitCreateBot = async () => {
    if (state.createSubmitting) return
    const name = (document.getElementById('cbName')?.value || '').trim()
    const purpose = (document.getElementById('cbPurpose')?.value || '').trim()
    state.createForm.name = name
    state.createForm.purpose = purpose
    if (!name || !purpose) {
      showToast('请填写 Bot 名称与职责说明')
      if (!name) document.getElementById('cbName')?.focus()
      else document.getElementById('cbPurpose')?.focus()
      return
    }

    if (state.demoMode || !hasOrca) {
      closeCreateBotModal()
      showToast(`预览模式：已创建 Bot 提案「${name}」`)
      state.createForm.name = ''
      state.createForm.purpose = ''
      state.createForm.worktrees = []
      state.createForm.template = ''
      return
    }

    state.createSubmitting = true
    const btn = document.getElementById('btnSubmitCreateBot')
    const lbl = document.getElementById('cbSubmitLabel')
    if (btn) btn.disabled = true
    if (lbl) lbl.textContent = '创建中…'

    const bots = state.snapshot?.bots || []
    const hostBotObj =
      bots.find((b) => b.environment === state.createForm.targetEnvironment && !b.paused) ||
      bots.find((b) => !b.paused) ||
      bots[0]

    const res = await requestWorker('swarm.createBotOffer', {
      name,
      purpose,
      targetEnvironment: state.createForm.targetEnvironment,
      agent: state.createForm.agent || undefined,
      model: state.createForm.model || undefined,
      effort: state.createForm.effort || undefined,
      template: state.createForm.template || undefined,
      avatar: state.createForm.avatar || undefined,
      worktrees: state.createForm.worktrees,
      hostBotName: hostBotObj?.name,
      hostBotEnvironment: hostBotObj?.environment
    }).catch((err) => ({ ok: false, message: String(err) }))

    state.createSubmitting = false
    if (btn) btn.disabled = false
    if (lbl) lbl.textContent = '创建'

    showToast(res.message, 4200)
    if (res.ok) {
      closeCreateBotModal()
      state.createForm.name = ''
      state.createForm.purpose = ''
      state.createForm.worktrees = []
      state.createForm.template = ''
    }
  }

  document.getElementById('btnSubmitCreateBot')?.addEventListener('click', () => void doSubmitCreateBot())
  el.createBotModal.onkeydown = (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      void doSubmitCreateBot()
    }
  }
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
      const { expandedHistorySet } = getExpandedSets()
      if (expandedHistorySet.has(bk)) expandedHistorySet.delete(bk)
      else expandedHistorySet.add(bk)
      state.layout.expandedHistoryBots = Array.from(expandedHistorySet)
      applyCollisionAvoidance(bk)
      persistLayoutNow()
      renderCanvas()
    })
  })

  el.nodesLayer.querySelectorAll('[data-toggle-chats]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => e.stopPropagation())
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      const bk = btn.dataset.toggleChats
      const { expandedChatsSet } = getExpandedSets()
      if (expandedChatsSet.has(bk)) expandedChatsSet.delete(bk)
      else expandedChatsSet.add(bk)
      state.layout.expandedChatsBots = Array.from(expandedChatsSet)
      applyCollisionAvoidance(bk)
      persistLayoutNow()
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

  // Bot card mousedown (drag / click) + right-click context menu
  el.nodesLayer.querySelectorAll('[data-bot-key]').forEach((node) => {
    node.addEventListener('mousedown', (e) => {
      if (state.spacePanning || e.button === 1) return
      if (e.button !== 0) return
      if (e.target.closest('button') || e.target.closest('.orca-port')) return
      e.stopPropagation()
      closeContextMenu()
      const key = node.dataset.botKey
      setFocusedBot(key)
      if (state.wire && state.wire.sourceKey !== key) {
        completeManualWire(state.wire.sourceKey, key)
        return
      }
      const pos = state.layout.positions[key] || { x: 100, y: 120 }
      const basePositions = {}
      for (const [k, v] of Object.entries(state.layout.positions || {})) {
        if (v) basePositions[k] = { x: v.x, y: v.y }
      }
      state.drag = {
        kind: 'bot',
        key,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: pos.x,
        origY: pos.y,
        basePositions,
        moved: false,
        dragStarted: false,
        pendingTarget: null
      }
    })

    node.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      e.stopPropagation()
      openBotContextMenu(node.dataset.botKey, e.clientX, e.clientY)
    })
  })

  // Chat chip click + hover delete button + right-click menu
  el.nodesLayer.querySelectorAll('[data-del-chat-id]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => e.stopPropagation())
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      openDeleteChatModal(btn.dataset.delChatBot, btn.dataset.delChatId)
    })
  })

  el.nodesLayer.querySelectorAll('.orca-chat-chip').forEach((chip) => {
    chip.addEventListener('mousedown', (e) => {
      if (e.button === 0) e.stopPropagation()
    })
    chip.addEventListener('click', (e) => {
      if (e.target.closest('[data-del-chat-id]')) return
      e.stopPropagation()
      openBotChatModal(chip.dataset.chatBot, chip.dataset.chatId, 'chat')
    })
    chip.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      e.stopPropagation()
      openChatContextMenu(chip.dataset.chatBot, chip.dataset.chatId, e.clientX, e.clientY)
    })
  })

  // Worker & Subagent clicks -> open inside Centered Modal & focus parent Bot
  el.nodesLayer.querySelectorAll('.orca-worker-chip').forEach((n) => {
    n.addEventListener('mousedown', (e) => e.stopPropagation())
    n.addEventListener('click', (e) => {
      e.stopPropagation()
      if (n.dataset.workerBot) setFocusedBot(n.dataset.workerBot)
      openWorkerInModal(n.dataset.workerId)
    })
  })
  el.nodesLayer.querySelectorAll('.orca-subagent-pill').forEach((n) => {
    n.addEventListener('mousedown', (e) => e.stopPropagation())
    n.addEventListener('click', (e) => {
      e.stopPropagation()
      if (n.dataset.subagentBot) setFocusedBot(n.dataset.subagentBot)
      openSubagentInModal(n.dataset.subagentId)
    })
  })

  // Edge clicks -> Right Drawer (ONLY for Edges!)
  el.edgeLabelsLayer.querySelectorAll('[data-edge-id]').forEach((p) => {
    p.addEventListener('mousedown', (e) => e.stopPropagation())
    p.addEventListener('click', (e) => { e.stopPropagation(); selectEdge(p.dataset.edgeId) })
  })
  el.edgesSvg.querySelectorAll('[data-edge-id]').forEach((h) => {
    h.addEventListener('mousedown', (e) => e.stopPropagation())
    h.addEventListener('click', (e) => { e.stopPropagation(); selectEdge(h.dataset.edgeId) })
  })

  bindCustomGroupEvents()
}

function completeManualWire(sourceKey, targetKey) {
  state.wire = null
  el.viewport.classList.remove('is-connecting')
  if (!sourceKey || !targetKey || sourceKey === targetKey) { renderCanvas(); return }
  const existing = state.layout.manualEdges.find((e) => e.source === sourceKey && e.target === targetKey)
  if (existing) return selectEdge(existing.id)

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
  persistLayoutNow()
  selectEdge(newId)
  showToast('已建立连线，请在右侧编辑描述并确认通知双方 Bot')
}

// ===== Global Viewport Pointer, ContextMenu, Trackpad & Backdrop Events =====
el.viewport.addEventListener('contextmenu', (e) => {
  // Blank canvas right-click menu
  if (e.target.closest('[data-bot-key]') || e.target.closest('.orca-chat-chip')) return
  e.preventDefault()
  openBlankContextMenu(e.clientX, e.clientY)
})

el.viewport.addEventListener('mousedown', (e) => {
  if (e.button !== 0 && e.button !== 1) return
  if (e.button === 1) e.preventDefault()
  setMoreMenu(false)
  closeContextMenu()
  if (state.wire) {
    state.wire = null
    el.viewport.classList.remove('is-connecting')
    renderCanvas()
    return
  }
  state.drag = { kind: 'pan', startClientX: e.clientX, startClientY: e.clientY, origTx: state.tx, origTy: state.ty, moved: false }
  el.viewport.classList.add('is-panning')
})

window.addEventListener('mousedown', (e) => {
  if (state.contextMenuOpen && !e.target.closest('#contextMenu')) {
    closeContextMenu()
  }
  if (state.moreMenuOpen && !e.target.closest('#morePopover') && !e.target.closest('#btnMoreMenu')) {
    setMoreMenu(false)
  }
})

// Backdrop click closes modals smoothly + modal-scoped paste & drag-drop attachment capture
el.chatModalBackdrop.addEventListener('mousedown', (e) => {
  if (e.target === el.chatModalBackdrop) closeChatModal()
})
el.chatModalBackdrop.addEventListener('dragover', (e) => {
  if (!state.chatModalBotKey || (state.chatModalView !== 'chat' && state.chatModalView !== 'worker' && state.chatModalView !== 'draft-chat')) return
  const hasFiles = Array.from(e.dataTransfer?.types || []).includes('Files')
  if (!hasFiles) return
  e.preventDefault()
  e.stopPropagation()
  document.getElementById('composerDropZone')?.classList.add('is-drop-active')
})
el.chatModalBackdrop.addEventListener('dragleave', (e) => {
  if (!el.chatModalBackdrop.contains(e.relatedTarget)) {
    document.getElementById('composerDropZone')?.classList.remove('is-drop-active')
  }
})
el.chatModalBackdrop.addEventListener('drop', (e) => {
  if (!state.chatModalBotKey || (state.chatModalView !== 'chat' && state.chatModalView !== 'worker' && state.chatModalView !== 'draft-chat')) return
  e.preventDefault()
  e.stopPropagation()
  document.getElementById('composerDropZone')?.classList.remove('is-drop-active')
  if (e.dataTransfer?.files?.length) {
    addFilesAsPendingAttachments(e.dataTransfer.files)
  }
})
window.addEventListener('paste', (e) => {
  if (!state.chatModalBotKey || (state.chatModalView !== 'chat' && state.chatModalView !== 'worker' && state.chatModalView !== 'draft-chat')) return
  if (state.createModalOpen || state.agentPickerBotKey || state.deleteChatTarget || state.needsModalBotKey) return
  const items = Array.from(e.clipboardData?.items || [])
  const files = items.filter((it) => it.kind === 'file').map((it) => it.getAsFile()).filter(Boolean)
  if (files.length > 0) {
    e.preventDefault()
    e.stopPropagation()
    addFilesAsPendingAttachments(files)
  }
})
el.createBotModalBackdrop.addEventListener('mousedown', (e) => {
  if (e.target === el.createBotModalBackdrop) closeCreateBotModal()
})
el.agentPickerBackdrop?.addEventListener('mousedown', (e) => {
  if (e.target === el.agentPickerBackdrop) closeAgentPicker()
})
el.deleteChatModalBackdrop.addEventListener('mousedown', (e) => {
  if (e.target === el.deleteChatModalBackdrop) closeDeleteChatModal()
})
el.needsModalBackdrop.addEventListener('mousedown', (e) => {
  if (e.target === el.needsModalBackdrop) closeNeedsYouModal()
})
el.imageLightboxBackdrop?.addEventListener('mousedown', (e) => {
  if (e.target === el.imageLightboxBackdrop) closeImageLightbox()
})
el.btnCloseLightbox?.addEventListener('click', closeImageLightbox)
el.chatAttachFileInput?.addEventListener('change', (e) => {
  if (e.target.files?.length) addFilesAsPendingAttachments(e.target.files)
  e.target.value = ''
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
    if (!state.drag.moved) return
    const targetX = Math.round(state.drag.origX + dx / state.scale)
    const targetY = Math.round(state.drag.origY + dy / state.scale)
    if (!state.drag.dragStarted) {
      state.drag.dragStarted = true
      setDraggingClasses(state.drag.key, true)
    }
    state.drag.pendingTarget = { x: targetX, y: targetY }
    if (!state.dragRaf) {
      state.dragRaf = window.requestAnimationFrame(() => {
        state.dragRaf = null
        if (!state.drag || state.drag.kind !== 'bot' || !state.drag.pendingTarget) return
        applyLiveDragFrame(
          state.drag.key,
          state.drag.pendingTarget.x,
          state.drag.pendingTarget.y,
          state.drag.basePositions
        )
      })
    }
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
    setFocusedBot(null)
    if (state.selected) selectEdge(null)
  } else if (d.kind === 'bot') {
    if (state.dragRaf) {
      window.cancelAnimationFrame(state.dragRaf)
      state.dragRaf = null
    }
    if (d.dragStarted) setDraggingClasses(d.key, false)
    if (!d.moved) {
      openBotChatModal(d.key)
    } else {
      if (d.pendingTarget) {
        const candidate = {}
        for (const [k, v] of Object.entries(d.basePositions || state.layout.positions)) {
          if (v) candidate[k] = { x: v.x, y: v.y }
        }
        candidate[d.key] = { x: d.pendingTarget.x, y: d.pendingTarget.y }
        applyCollisionAvoidance(d.key, candidate)
      } else {
        applyCollisionAvoidance(d.key)
      }
      renderCanvas()
      persistLayoutNow()
    }
  } else if ((d.kind === 'group-move' || d.kind === 'group-resize') && d.moved) {
    persistLayoutNow()
  }
})

// Guarantee pending layout adjustments flush immediately on tab hide / reload / close
window.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && state.saveTimer) {
    persistLayoutNow()
  }
})
window.addEventListener('pagehide', () => {
  if (state.saveTimer) persistLayoutNow()
})
window.addEventListener('beforeunload', () => {
  if (state.saveTimer) persistLayoutNow()
})

// Silky native macOS Trackpad support
el.viewport.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault()
    if (state.contextMenuOpen) closeContextMenu()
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

// ===== Global Keyboard Shortcuts (Escape + Focused Bot N / Mod+N / Mod+Shift+N) =====
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (state.lightboxOpen) return closeImageLightbox()
    if (state.contextMenuOpen) return closeContextMenu()
    if (state.moreMenuOpen) return setMoreMenu(false)
    if (state.agentPickerBotKey) return closeAgentPicker()
    if (state.deleteChatTarget) return closeDeleteChatModal()
    if (state.createModalOpen) return closeCreateBotModal()
    if (state.needsModalBotKey) return closeNeedsYouModal()
    if (state.chatModalBotKey) return closeChatModal()
    if (state.wire) { state.wire = null; el.viewport.classList.remove('is-connecting'); renderCanvas(); return }
    if (state.selected) selectEdge(null)
    return
  }

  // Focused Bot Native New Chat Agent Picker shortcut: `N`, `Mod+N`, or `Mod+Shift+N`
  if (
    !isTypingTarget(e.target) &&
    !state.createModalOpen &&
    !state.agentPickerBotKey &&
    !state.deleteChatTarget &&
    !e.altKey &&
    e.key.toLowerCase() === 'n'
  ) {
    const targetBotKey = state.chatModalBotKey || state.focusedBotKey
    if (targetBotKey && findBot(targetBotKey)) {
      e.preventDefault()
      e.stopPropagation()
      openAgentPicker(targetBotKey)
      return
    }
  }

  if (e.code === 'Space' && !isTypingTarget(e.target) && !state.spacePanning && !state.chatModalBotKey && !state.createModalOpen) {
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
  closeContextMenu()
  setMoreMenu(!state.moreMenuOpen)
})

// 0ms Instant Open on + 新建 (zero awaits!)
document.getElementById('btnNewBot').addEventListener('click', () => openCreateBotModal())
document.getElementById('btnEmptyCreate').addEventListener('click', () => openCreateBotModal())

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
  persistLayoutNow()
  renderCanvas()
})

document.getElementById('btnToggleZones')?.addEventListener('click', () => {
  state.showAutoZones = !state.showAutoZones
  renderCanvas()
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
    persistLayoutNow()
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
  closeChatModal()
  selectEdge(null)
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
      if (state.selected?.kind === 'edge') renderEdgeDrawerPanel()
    }
    showToast('已刷新')
  } catch (err) {
    showToast(`刷新失败：${String(err)}`)
  }
}

document.getElementById('btnRefresh').addEventListener('click', () => void refreshLiveSnapshot())

// ===== Bootstrap =====
function exposeDebugApi() {
  window.__BOTS_SWARM_API__ = {
    openBotChatModal,
    openWorkerInModal,
    openSubagentInModal,
    closeChatModal,
    openAgentPicker,
    closeAgentPicker,
    selectAgentForDraftChat,
    openDeleteChatModal,
    closeDeleteChatModal,
    openNeedsYouModal,
    closeNeedsYouModal,
    openCreateBotModal,
    closeCreateBotModal,
    openImageLightbox,
    closeImageLightbox,
    addDemoAttachment: (att) => {
      state.pendingAttachments.push({
        id: att.id || `att-demo-${Date.now()}`,
        fileName: att.fileName || 'screenshot.png',
        mimeType: att.mimeType || 'image/png',
        sizeBytes: att.sizeBytes || 42000,
        isImage: att.isImage !== false,
        dataBase64: att.dataBase64 || '',
        previewUrl: att.previewUrl || null
      })
      patchAttachmentStripUI()
    },
    openBotContextMenu,
    openBlankContextMenu,
    closeContextMenu,
    selectEdge,
    setFocusedBot,
    applyTheme,
    setViewStyle,
    persistLayoutNow,
    fitToView,
    simulateDragBot: (botKey, targetX, targetY) => {
      const before = {}
      for (const [k, v] of Object.entries(state.layout.positions || {})) {
        if (v) before[k] = { x: v.x, y: v.y }
      }
      const candidate = { ...before, [botKey]: { x: Math.round(targetX), y: Math.round(targetY) } }
      applyCollisionAvoidance(botKey, candidate)
      renderCanvas()
      const movedNeighbors = []
      for (const [k, afterPos] of Object.entries(state.layout.positions || {})) {
        if (k === botKey || !before[k]) continue
        const dx = afterPos.x - before[k].x
        const dy = afterPos.y - before[k].y
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
          movedNeighbors.push({ key: k, from: before[k], to: afterPos, dx, dy })
        }
      }
      return { anchor: state.layout.positions[botKey], movedNeighbors }
    },
    getPositions: () => ({ ...state.layout.positions }),
    getState: () => ({
      focusedBotKey: state.focusedBotKey,
      chatModalBotKey: state.chatModalBotKey,
      chatModalView: state.chatModalView,
      chatModalEntityId: state.chatModalEntityId,
      createModalOpen: state.createModalOpen,
      botsCount: state.snapshot?.bots?.length || 0
    })
  }
}

function applyEditorTypography(typo) {
  if (!typo || typeof typo !== 'object') return
  const root = document.documentElement
  if (typeof typo.cssFontFamily === 'string' && typo.cssFontFamily.trim()) {
    root.style.setProperty('--font-mono', typo.cssFontFamily.trim())
  }
  if (typeof typo.fontSize === 'number' && Number.isFinite(typo.fontSize)) {
    const clamped = Math.max(13, Math.min(16, Math.round(typo.fontSize)))
    root.style.setProperty('--chat-font-size', `${clamped}px`)
  }
}

async function init() {
  exposeDebugApi()
  if (hasOrca) {
    window.orca.on('theme', (t) => {
      document.documentElement.classList.toggle('dark', t?.colorScheme === 'dark')
    })
    if (window.orca.host?.has?.('editor.readTypography')) {
      window.orca.host.call('editor.readTypography').then(applyEditorTypography).catch(() => {})
    }

    try {
      state.docSession = await startDocumentSession()
      if (state.docSession) {
        state.docSession.onReplace((outsideScene) => {
          if (state.demoMode || !outsideScene || state.drag) return
          const normalized = normalizeScene(outsideScene)
          // Ignore stale echoes that are not newer than our local layout
          if (normalized.updatedAt <= (state.layout.updatedAt || 0)) return
          state.layout = normalized
          state.liveLayout = normalized
          renderCanvas()
        })
      }
    } catch { /* optional */ }

    window.orca.plugin.on('swarm.snapshot', (snap) => {
      state.liveSnapshot = snap
      state.bootLoaded = true
      if (!state.demoMode) {
        state.snapshot = snap
        renderCanvas()
        // Zero full re-render: incrementally patch header/running-pill/stream without ever touching composer!
        if (state.chatModalBotKey && (state.chatModalView === 'chat' || state.chatModalView === 'worker')) {
          const openBot = findBot(state.chatModalBotKey)
          if (openBot) {
            patchChatModalHeader(openBot)
            patchChatModalStream(openBot)
          }
        }
        void fetchMissingAvatars(snap?.bots || [])
        prewarmAllEnvModelsInBackground(snap)
      }
    })
    window.orca.plugin.on('swarm.layoutUpdated', (layout) => {
      if (state.demoMode || state.drag) return
      const normalized = normalizeScene(layout)
      // Ignore stale self-echoes so freshly dragged coordinates are never reverted
      if (normalized.updatedAt <= (state.layout.updatedAt || 0)) return
      state.liveLayout = normalized
      state.layout = normalized
      renderCanvas()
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
      if (Array.isArray(boot.mascotIds) && boot.mascotIds.length > 0) state.mascotIds = boot.mascotIds
      if (boot.prewarmedAgents) {
        Object.assign(state.prewarmedAgents, boot.prewarmedAgents)
        for (const [env, res] of Object.entries(boot.prewarmedAgents)) {
          if (res?.selectedAgent) state.prewarmedModelsByKey[`${env}::${res.selectedAgent}`] = res
        }
      }
      if (boot.prewarmedRepos) Object.assign(state.prewarmedRepos, boot.prewarmedRepos)

      state.liveSnapshot = boot.snapshot
      const docVal = state.docSession?.value ? normalizeScene(state.docSession.value) : createDefaultScene()
      const globalVal = normalizeScene(boot.layout)
      const docHasPos = Object.keys(docVal.positions || {}).length > 0
      const globalHasPos = Object.keys(globalVal.positions || {}).length > 0
      let pickedLayout = globalVal
      if (docHasPos && !globalHasPos) {
        pickedLayout = docVal
      } else if (globalHasPos && !docHasPos) {
        pickedLayout = globalVal
      } else {
        pickedLayout = globalVal.updatedAt >= docVal.updatedAt ? globalVal : docVal
      }
      state.liveLayout = pickedLayout
      state.snapshot = state.liveSnapshot
      state.layout = state.liveLayout
      // Keep docSession and worker storage/disk reconciled when one side was ahead
      if (pickedLayout === globalVal && globalVal.updatedAt > docVal.updatedAt && state.docSession) {
        try { state.docSession.change(globalVal) } catch { /* read-only */ }
      } else if (pickedLayout === docVal && docVal.updatedAt > globalVal.updatedAt) {
        flushLayoutToWorkerNow()
      }
      state.viewStyle = state.layout.viewStyle === 'avatar' ? 'avatar' : 'card'
      applyTheme(state.settings.defaultThemeMode || 'orca')
      renderCanvas()
      fitToView()
      void fetchMissingAvatars(boot.snapshot?.bots || [])
      void prefetchMascotAvatarsInBackground()
      prewarmAllEnvModelsInBackground(boot.snapshot)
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
      if (injected.imageCache) Object.assign(state.imageCache, injected.imageCache)
      if (Array.isArray(injected.mascotIds) && injected.mascotIds.length > 0) state.mascotIds = injected.mascotIds
      if (injected.prewarmedAgents) {
        Object.assign(state.prewarmedAgents, injected.prewarmedAgents)
        for (const [env, res] of Object.entries(injected.prewarmedAgents)) {
          if (res?.selectedAgent) state.prewarmedModelsByKey[`${env}::${res.selectedAgent}`] = res
        }
      }
      if (injected.prewarmedRepos) Object.assign(state.prewarmedRepos, injected.prewarmedRepos)
      state.snapshot = injected.snapshot
      state.liveSnapshot = injected.snapshot
      state.layout = normalizeScene(injected.layout)
      state.liveLayout = state.layout
      state.viewStyle = injected.viewStyle || state.layout.viewStyle || 'card'
      state.demoChats = injected.demoChatHistories || {}
      state.demoWorkerChats = injected.demoWorkerChats || {}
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
      const demoModels = {
        ok: true,
        selectedAgent: 'antigravity',
        agents: [{ id: 'antigravity', name: 'Antigravity', isDefault: true }],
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
      state.prewarmedAgents.local = demoModels
      state.prewarmedAgents['1002'] = demoModels
      state.prewarmedAgents['1003'] = demoModels
      state.prewarmedModelsByKey['local::antigravity'] = demoModels
      state.prewarmedModelsByKey['1002::antigravity'] = demoModels
      state.prewarmedModelsByKey['1003::antigravity'] = demoModels
      applyTheme('light')
    }
    renderCanvas()
    fitToView()
  }
}

void init()
