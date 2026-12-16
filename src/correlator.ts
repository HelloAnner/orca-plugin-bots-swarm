import {
  extractOrcaSessionIdFromPaneKey,
  extractPaneSessionSignature,
  resolveMascotDataUri,
  type DiscoveredSubagentRecord,
  type HostProbeResult,
  type LocalBotMetadata,
  type OrcaMascotCatalog
} from './subagents.ts'
import type {
  BotChatSummary,
  BotItemOption,
  BotItemSummary,
  BotNode,
  BotStatusKind,
  ChildWorkerNode,
  CollabMessageEntry,
  EdgeRelationKind,
  EnvironmentStatus,
  GlobalLayoutState,
  GlowState,
  GroupFrame,
  HookSubagentObservation,
  LiveAgentStatusPatch,
  LiveCollabEdge,
  ManualEdge,
  SubagentNode,
  SwarmSnapshot
} from './types.ts'

export interface RawEnvironmentEntry {
  id: string
  name: string
  runtimeId?: string
}

export interface RawBotEntry {
  id: string
  name: string
  agent?: string
  paused?: boolean
  specialty?: string | null
  chats?: { count?: number; home?: boolean }
  server?: { name?: string; on?: string }
}

export interface RawBotChatEntry {
  id: string
  title?: string | null
  lastActivityAt?: number | null
  lastAsked?: string | null
  lastSaid?: string | null
  home?: boolean
  closed?: boolean
}

export interface RawBotItemEntry {
  uid?: string
  number?: number
  title?: string
  description?: string | null
  comment?: string | null
  status?: string
  doneMeans?: string | null
  question?: {
    text?: string
    ask?: string
    comment?: string
    options?: Array<string | { label?: string; text?: string; value?: string; recommended?: boolean }>
  } | null
  wait?: { text?: string; at?: number } | null
  updatedAt?: number | null
  createdAt?: number | null
  chat?: { id?: string; kind?: string; title?: string } | null
  owner?: { botId?: string; name?: string } | null
  assignee?: { kind?: string; botId?: string; name?: string } | null
  links?: Array<{
    kind?: string
    ref?: string
    title?: string
    state?: string
    agent?: string
    host?: string | null
    startedAt?: number | null
    settledAt?: number | null
    report?: { subject?: string; body?: string } | null
  }>
}

export interface RawRunEntry {
  id: string
  objective?: string
  legacy?: boolean
}

export interface RawWorkerEntry {
  dispatchId: string
  taskId?: string
  runId?: string
  state?: string
  outcome?: string
  liveness?: string
  agent?: string
  model?: string
  terminal?: string
  terminalState?: string
  workspace?: string
  host?: string
  note?: string
}

export interface RawWorktreeAgent {
  paneKey?: string
  address?: string
  orcaSessionId?: string
  parentPaneKey?: string | null
  state?: string
  agent?: string
  kind?: string
  title?: string
}

export interface RawWorktreeEntry {
  workspaceKind?: string
  worktreeId: string
  hostId?: string
  repo?: string
  path?: string
  branch?: string
  bot?: string
  botHome?: boolean
  parentWorktreeId?: string | null
  childWorktreeIds?: string[]
  displayName?: string
  status?: string
  lastActivityAt?: number | null
  agents?: RawWorktreeAgent[]
}

export interface RawAgentListEntry {
  orcaSessionId?: string
  kind?: string
  agent?: string
  model?: string
  state?: string
  worktreeId?: string
  workspace?: string
  hostId?: string
  paneKey?: string
  title?: string
  lastAssistantMessage?: string
  updatedAt?: number
}

export interface RawInboxMessage {
  id: string
  type: string
  from: string
  to: string
  subject?: string
  body?: string
  handled?: boolean
  createdAt?: number | string | null
  timestamp?: number | string | null
  payload?: {
    taskId?: string
    dispatchId?: string
    requestId?: string
  }
}

export interface EnvironmentRawBundle {
  environment: string
  envId: string
  isLocal: boolean
  reachable: boolean
  error?: string
  runs: RawRunEntry[]
  workers: RawWorkerEntry[]
  worktrees: RawWorktreeEntry[]
  agents: RawAgentListEntry[]
  inbox: RawInboxMessage[]
  botChats: Record<string, RawBotChatEntry[]>
  botItems: Record<string, RawBotItemEntry[]>
}

export interface CorrelateInput {
  nowMs?: number
  localHost: string
  rawBots: RawBotEntry[]
  rawEnvironments: RawEnvironmentEntry[]
  envBundles: EnvironmentRawBundle[]
  hostProbes: Record<string, HostProbeResult>
  mascotCatalog?: OrcaMascotCatalog
  liveAgentPatches: LiveAgentStatusPatch[]
  hookSubagents: HookSubagentObservation[]
  warnings?: string[]
}

const DEFAULT_MASCOTS = [
  'mascot:K2',
  'mascot:E1',
  'mascot:L2',
  'mascot:N1',
  'mascot:O1',
  'mascot:A1',
  'mascot:B2',
  'mascot:C1',
  'mascot:D2',
  'mascot:F1',
  'mascot:G2',
  'mascot:H1'
]

function hashString(str: string): number {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return Math.abs(h)
}

function truncate(val: string | null | undefined, maxLen: number): string | null {
  if (!val) return null
  const clean = val.replace(/\s+/g, ' ').trim()
  if (!clean) return null
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean
}

function parseTimestamp(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val
  if (typeof val === 'string') {
    const parsed = Date.parse(val)
    if (!Number.isNaN(parsed)) return parsed
  }
  return null
}

function normalizeWorkerState(
  state?: string,
  outcome?: string,
  liveness?: string,
  agentState?: string
): ChildWorkerNode['state'] {
  const s = (state ?? '').toLowerCase()
  const o = (outcome ?? '').toLowerCase()
  const a = (agentState ?? '').toLowerCase()
  if (a === 'blocked') return 'blocked'
  if (a === 'waiting') return 'waiting'
  if (a === 'working') return 'working'
  if (o === 'in_progress' || (liveness === 'live' && (s === 'ready' || s === 'running' || s === 'active'))) {
    return 'working'
  }
  if (s === 'succeeded' || s === 'completed' || o === 'succeeded') return 'succeeded'
  if (s === 'failed' || o === 'failed') return 'failed'
  if (s === 'stopped' || s === 'abandoned' || s === 'cancelled') return 'stopped'
  if (liveness === 'live') return 'working'
  return 'idle'
}

function classifyRelation(msgType: string, subject: string, body: string): EdgeRelationKind {
  const t = msgType.toLowerCase()
  const text = `${subject} ${body}`.toLowerCase()
  if (t === 'handoff') return 'handoff'
  if (text.includes('review') || text.includes('审查') || text.includes('复审') || text.includes('审阅')) {
    return 'review'
  }
  if (t === 'question' || t === 'escalation') return 'question'
  if (t === 'worker_done') return 'sync'
  if (text.includes('dispatch') || text.includes('分配') || text.includes('派发')) return 'dispatch'
  return 'sync'
}

function buildEdgeLabel(relation: EdgeRelationKind, subject: string, msgType: string): string {
  const shortSubject = truncate(
    subject
      .replace(/^(Re:|Fwd:|独立复审[:：]|独立审查[:：]|Blocked[:：])\s*/i, '')
      .trim(),
    22
  )
  const prefixMap: Record<EdgeRelationKind, string> = {
    dispatch: '分配',
    handoff: '交接',
    review: '审查',
    question: '咨询',
    sync: msgType === 'worker_done' ? '回传' : '同步'
  }
  const prefix = prefixMap[relation]
  return shortSubject ? `${prefix} · ${shortSubject}` : prefix
}

function makeBotKey(env: string, botId: string): string {
  return `bot:${env}:${botId}`
}

export function createEmptyLayout(): GlobalLayoutState {
  return {
    version: 1,
    updatedAt: 0,
    viewStyle: 'card',
    positions: {},
    manualEdges: [],
    groups: [],
    nodeDomains: {},
    nodeColors: {},
    nodeAvatars: {},
    expandedHistoryBots: [],
    expandedChatsBots: [],
    hiddenChatIds: []
  }
}

export function normalizeLayout(raw: unknown): GlobalLayoutState {
  const empty = createEmptyLayout()
  if (!raw || typeof raw !== 'object') return empty
  const obj = raw as Record<string, unknown>
  const positions: Record<string, { x: number; y: number }> = {}
  if (obj.positions && typeof obj.positions === 'object') {
    for (const [k, v] of Object.entries(obj.positions as Record<string, unknown>)) {
      if (v && typeof v === 'object') {
        const p = v as Record<string, unknown>
        if (typeof p.x === 'number' && Number.isFinite(p.x) && typeof p.y === 'number' && Number.isFinite(p.y)) {
          positions[k] = { x: Math.round(p.x), y: Math.round(p.y) }
        }
      }
    }
  }

  const manualEdges: ManualEdge[] = []
  if (Array.isArray(obj.manualEdges)) {
    const seen = new Set<string>()
    for (const item of obj.manualEdges) {
      if (!item || typeof item !== 'object') continue
      const e = item as Record<string, unknown>
      if (typeof e.id !== 'string' || typeof e.source !== 'string' || typeof e.target !== 'string') continue
      if (seen.has(e.id)) continue
      seen.add(e.id)
      const rel = (['dispatch', 'handoff', 'review', 'question', 'sync'] as const).includes(
        e.relation as EdgeRelationKind
      )
        ? (e.relation as EdgeRelationKind)
        : 'handoff'
      const syncStatusRaw = e.syncStatus
      const syncStatus = (['draft', 'synced', 'modified', 'partial', 'failed'] as const).includes(
        syncStatusRaw as 'draft' | 'synced' | 'modified' | 'partial' | 'failed'
      )
        ? (syncStatusRaw as 'draft' | 'synced' | 'modified' | 'partial' | 'failed')
        : e.synced
          ? 'synced'
          : 'draft'
      const edgeEntry: ManualEdge = {
        id: e.id,
        source: e.source,
        target: e.target,
        relation: rel,
        label: typeof e.label === 'string' ? e.label.slice(0, 80) : '',
        style: e.style === 'bezier' ? 'bezier' : 'orthogonal',
        animated: typeof e.animated === 'boolean' ? e.animated : false,
        createdAt: typeof e.createdAt === 'number' ? e.createdAt : 0,
        synced: Boolean(e.synced),
        syncedAt: typeof e.syncedAt === 'number' ? e.syncedAt : null,
        syncStatus,
        lastSyncSummary: typeof e.lastSyncSummary === 'string' ? e.lastSyncSummary.slice(0, 240) : null
      }
      if (typeof e.description === 'string') edgeEntry.description = e.description.slice(0, 500)
      if (typeof e.color === 'string') edgeEntry.color = e.color
      manualEdges.push(edgeEntry)
    }
  }

  const groups: GroupFrame[] = []
  if (Array.isArray(obj.groups)) {
    const seen = new Set<string>()
    for (const item of obj.groups) {
      if (!item || typeof item !== 'object') continue
      const g = item as Record<string, unknown>
      if (typeof g.id !== 'string' || seen.has(g.id)) continue
      seen.add(g.id)
      groups.push({
        id: g.id,
        title: typeof g.title === 'string' ? g.title.slice(0, 60) : '未命名分组',
        x: typeof g.x === 'number' && Number.isFinite(g.x) ? Math.round(g.x) : 40,
        y: typeof g.y === 'number' && Number.isFinite(g.y) ? Math.round(g.y) : 40,
        width: typeof g.width === 'number' && g.width >= 160 ? Math.round(g.width) : 420,
        height: typeof g.height === 'number' && g.height >= 120 ? Math.round(g.height) : 280,
        color: typeof g.color === 'string' ? g.color : '#2563eb'
      })
    }
  }

  const nodeDomains: Record<string, string> = {}
  if (obj.nodeDomains && typeof obj.nodeDomains === 'object') {
    for (const [k, v] of Object.entries(obj.nodeDomains as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) nodeDomains[k] = v.trim().slice(0, 36)
    }
  }

  const nodeColors: Record<string, string> = {}
  if (obj.nodeColors && typeof obj.nodeColors === 'object') {
    for (const [k, v] of Object.entries(obj.nodeColors as Record<string, unknown>)) {
      if (typeof v === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(v.trim())) nodeColors[k] = v.trim()
    }
  }

  const nodeAvatars: Record<string, string> = {}
  if (obj.nodeAvatars && typeof obj.nodeAvatars === 'object') {
    for (const [k, v] of Object.entries(obj.nodeAvatars as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) nodeAvatars[k] = v.trim().slice(0, 48)
    }
  }

  const expandedHistoryBots: string[] = Array.isArray(obj.expandedHistoryBots)
    ? Array.from(new Set(obj.expandedHistoryBots.filter((x): x is string => typeof x === 'string')))
    : []

  const expandedChatsBots: string[] = Array.isArray(obj.expandedChatsBots)
    ? Array.from(new Set(obj.expandedChatsBots.filter((x): x is string => typeof x === 'string')))
    : []

  const hiddenChatIds: string[] = Array.isArray(obj.hiddenChatIds)
    ? Array.from(new Set(obj.hiddenChatIds.filter((x): x is string => typeof x === 'string')))
    : []

  return {
    version: 1,
    updatedAt: typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0,
    viewStyle: obj.viewStyle === 'avatar' ? 'avatar' : 'card',
    positions,
    manualEdges,
    groups,
    nodeDomains,
    nodeColors,
    nodeAvatars,
    expandedHistoryBots,
    expandedChatsBots,
    hiddenChatIds
  }
}

function mergeArrayById<T extends { id: string }>(
  base: readonly T[],
  outside: readonly T[],
  mine: readonly T[]
): T[] {
  const baseMap = new Map(base.map((x) => [x.id, x]))
  const outMap = new Map(outside.map((x) => [x.id, x]))
  const mineMap = new Map(mine.map((x) => [x.id, x]))
  const allIds = new Set<string>([...outMap.keys(), ...mineMap.keys()])
  const merged: T[] = []

  for (const id of allIds) {
    const b = baseMap.get(id)
    const o = outMap.get(id)
    const m = mineMap.get(id)
    if (o && m) {
      // Both exist: prefer mine if changed vs base, else outside
      const mineChanged = !b || JSON.stringify(b) !== JSON.stringify(m)
      merged.push(mineChanged ? m : o)
    } else if (m && !o) {
      // Only in mine: keep if newly added (not deleted by outside)
      if (!b) merged.push(m)
    } else if (o && !m) {
      // Only in outside: keep if newly added (not deleted by mine)
      if (!b) merged.push(o)
    }
  }

  return merged
}

function mergeRecordByKey<T>(
  base: Record<string, T>,
  outside: Record<string, T>,
  mine: Record<string, T>
): Record<string, T> {
  const keys = new Set([...Object.keys(outside), ...Object.keys(mine)])
  const out: Record<string, T> = {}
  for (const k of keys) {
    const hasB = Object.prototype.hasOwnProperty.call(base, k)
    const hasO = Object.prototype.hasOwnProperty.call(outside, k)
    const hasM = Object.prototype.hasOwnProperty.call(mine, k)
    if (hasO && hasM) {
      const mineChanged = !hasB || JSON.stringify(base[k]) !== JSON.stringify(mine[k])
      out[k] = mineChanged ? mine[k] : outside[k]
    } else if (hasM && !hasO) {
      if (!hasB) out[k] = mine[k]
    } else if (hasO && !hasM) {
      if (!hasB) out[k] = outside[k]
    }
  }
  return out
}

function mergeStringSet(
  base: readonly string[] | undefined,
  outside: readonly string[] | undefined,
  mine: readonly string[] | undefined
): string[] {
  const bSet = new Set(base ?? [])
  const oSet = new Set(outside ?? [])
  const mSet = new Set(mine ?? [])
  const all = new Set<string>([...oSet, ...mSet])
  const out: string[] = []
  for (const id of all) {
    const inB = bSet.has(id)
    const inO = oSet.has(id)
    const inM = mSet.has(id)
    if (inO && inM) out.push(id)
    else if (inM && !inO && !inB) out.push(id)
    else if (inO && !inM && !inB) out.push(id)
  }
  return out
}

export function mergeLayouts(
  base: GlobalLayoutState,
  outside: GlobalLayoutState,
  mine: GlobalLayoutState
): GlobalLayoutState {
  const expandedSet = new Set<string>([...outside.expandedHistoryBots, ...mine.expandedHistoryBots])
  return {
    version: 1,
    updatedAt: Math.max(base.updatedAt, outside.updatedAt, mine.updatedAt, Date.now()),
    viewStyle: mine.viewStyle !== base.viewStyle ? mine.viewStyle : outside.viewStyle,
    positions: mergeRecordByKey(base.positions, outside.positions, mine.positions),
    manualEdges: mergeArrayById(base.manualEdges, outside.manualEdges, mine.manualEdges),
    groups: mergeArrayById(base.groups, outside.groups, mine.groups),
    nodeDomains: mergeRecordByKey(base.nodeDomains, outside.nodeDomains, mine.nodeDomains),
    nodeColors: mergeRecordByKey(base.nodeColors, outside.nodeColors, mine.nodeColors),
    nodeAvatars: mergeRecordByKey(base.nodeAvatars, outside.nodeAvatars, mine.nodeAvatars),
    expandedHistoryBots: Array.from(expandedSet),
    expandedChatsBots: mergeStringSet(base.expandedChatsBots, outside.expandedChatsBots, mine.expandedChatsBots),
    hiddenChatIds: mergeStringSet(base.hiddenChatIds, outside.hiddenChatIds, mine.hiddenChatIds)
  }
}

export interface CorrelatedSwarmResult {
  snapshot: SwarmSnapshot
  avatarMap: Record<string, string>
  mascotIds: string[]
}

export function correlateSwarmSnapshotWithAvatars(input: CorrelateInput): CorrelatedSwarmResult {
  const nowMs = input.nowMs ?? Date.now()
  const warnings = [...(input.warnings ?? [])]
  const avatarMap: Record<string, string> = {}
  const mascotIds: string[] = []
  if (input.mascotCatalog && input.mascotCatalog.ids.length > 0) {
    for (const id of input.mascotCatalog.ids) {
      const k = `mascot:${id}`
      mascotIds.push(k)
      if (input.mascotCatalog.byId[id]) {
        avatarMap[k] = input.mascotCatalog.byId[id]
      }
    }
  } else {
    mascotIds.push(...DEFAULT_MASCOTS)
  }

  // 1. Index local/remote host metadata (bot.json + SOUL.md)
  const botMetaByEnvAndId = new Map<string, LocalBotMetadata>()
  const botMetaByEnvAndName = new Map<string, LocalBotMetadata>()
  for (const [envKey, probe] of Object.entries(input.hostProbes)) {
    for (const meta of probe.bots) {
      if (meta.id) botMetaByEnvAndId.set(`${envKey}::${meta.id}`, meta)
      if (meta.name) botMetaByEnvAndName.set(`${envKey}::${meta.name.toLowerCase()}`, meta)
    }
  }

  // 2. Index environment bundles by name
  const bundleByEnv = new Map<string, EnvironmentRawBundle>()
  for (const bundle of input.envBundles) {
    bundleByEnv.set(bundle.environment, bundle)
  }

  // 3. Build Bot nodes
  const botMap = new Map<string, BotNode>()
  const botByEnvAndName = new Map<string, BotNode>()
  const sessionToBotKey = new Map<string, string>() // env::sessionId -> botKey
  const paneKeyToBotKey = new Map<string, string>() // env::paneKey -> botKey
  const sessionSigToBotKey = new Map<string, string>() // env::sig -> botKey
  const dispatchToBotInfo = new Map<
    string,
    { botKey: string; chatId: string | null; title: string | null; reportSummary: string | null; itemStatus: string | null }
  >()
  const chatIdsByBotKey = new Map<string, Set<string>>()
  const allUnclosedChatsByBotKey = new Map<string, BotChatSummary[]>()
  const botHomeWorktreeIds = new Set<string>()

  // Index live agent patches (local host real-time events)
  const livePatchByPaneKey = new Map<string, LiveAgentStatusPatch>()
  const livePatchBySessionId = new Map<string, LiveAgentStatusPatch>()
  const livePatchByWorkspaceId = new Map<string, LiveAgentStatusPatch>()
  for (const p of input.liveAgentPatches) {
    if (nowMs - p.receivedAt > 30 * 60 * 1000) continue
    if (p.paneKey) livePatchByPaneKey.set(p.paneKey, p)
    if (p.sessionId) livePatchBySessionId.set(p.sessionId, p)
    if (p.workspaceId) livePatchByWorkspaceId.set(p.workspaceId, p)
    if (p.workspaceListId) livePatchByWorkspaceId.set(p.workspaceListId, p)
  }

  for (const rawBot of input.rawBots) {
    const env = rawBot.server?.on || rawBot.server?.name || 'local'
    const isLocal = env === 'local'
    const hostDisplay = isLocal ? input.localHost : rawBot.server?.name || env
    const key = makeBotKey(env, rawBot.id)

    const meta =
      botMetaByEnvAndId.get(`${env}::${rawBot.id}`) ??
      botMetaByEnvAndName.get(`${env}::${rawBot.name.toLowerCase()}`) ??
      null

    const bundle = bundleByEnv.get(env)
    const rawChats = bundle?.botChats[rawBot.name] ?? []
    const rawItems = bundle?.botItems[rawBot.name] ?? []

    // Build agent state index for this environment
    const agentBySession = new Map<string, RawAgentListEntry>()
    const worktreeAgentBySession = new Map<string, RawWorktreeAgent>()
    let homeWorktree: RawWorktreeEntry | null = null
    let fallbackBotWorktree: RawWorktreeEntry | null = null

    if (bundle) {
      for (const a of bundle.agents) {
        if (a.orcaSessionId) agentBySession.set(a.orcaSessionId, a)
      }
      for (const wt of bundle.worktrees) {
        if (wt.bot === rawBot.name) {
          if (wt.botHome) {
            homeWorktree = wt
            botHomeWorktreeIds.add(`${env}::${wt.worktreeId}`)
          } else if (!fallbackBotWorktree) {
            fallbackBotWorktree = wt
          }
        }
        for (const a of wt.agents ?? []) {
          if (a.orcaSessionId) worktreeAgentBySession.set(a.orcaSessionId, a)
        }
      }
    }

    const chats: BotChatSummary[] = rawChats
      .filter((c) => !c.closed)
      .map((c) => {
        sessionToBotKey.set(`${env}::${c.id}`, key)
        const listAgent = agentBySession.get(c.id)
        const wtAgent = worktreeAgentBySession.get(c.id)
        if (wtAgent?.paneKey) {
          paneKeyToBotKey.set(`${env}::${wtAgent.paneKey}`, key)
          const sig = extractPaneSessionSignature(wtAgent.paneKey)
          if (sig) sessionSigToBotKey.set(`${env}::${sig}`, key)
        }
        const patch =
          (isLocal && wtAgent?.paneKey ? livePatchByPaneKey.get(wtAgent.paneKey) : undefined) ??
          (isLocal ? livePatchBySessionId.get(c.id) : undefined)
        const rawState = (patch?.state ?? listAgent?.state ?? wtAgent?.state ?? 'idle').toLowerCase()
        const state: BotChatSummary['state'] =
          rawState === 'working' || rawState === 'active'
            ? 'working'
            : rawState === 'blocked'
              ? 'blocked'
              : rawState === 'waiting'
                ? 'waiting'
                : rawState === 'done'
                  ? 'done'
                  : 'idle'

        return {
          id: c.id,
          title: truncate(c.title || (c.home ? 'Home' : `Chat ${c.id.slice(0, 6)}`), 60) || 'Chat',
          home: Boolean(c.home),
          closed: false,
          lastActivityAt: c.lastActivityAt ?? listAgent?.updatedAt ?? null,
          lastAsked: c.home || state === 'working' ? truncate(c.lastAsked, 80) : null,
          lastSaid: c.home || state === 'working' ? truncate(c.lastSaid ?? listAgent?.lastAssistantMessage, 90) : null,
          state,
          needsYouCount: 0
        }
      })
    // Also index closed chat sessions for bot ownership lookup (e.g. inbox messages from older chats)
    for (const c of rawChats) {
      if (c.closed) sessionToBotKey.set(`${env}::${c.id}`, key)
    }

    // Sort unclosed chats: Home pinned first, then most recent lastActivityAt descending
    const rankedChats = [...chats].sort((a, b) => {
      if (a.home !== b.home) return a.home ? -1 : 1
      return (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0)
    })
    chatIdsByBotKey.set(key, new Set(rankedChats.map((c) => c.id)))
    allUnclosedChatsByBotKey.set(key, rankedChats)
    const slimChats = rankedChats.slice(0, 16)

    // Also bind all agents inside homeWorktree to this bot even if chats weren't returned
    if (homeWorktree) {
      for (const a of homeWorktree.agents ?? []) {
        if (a.orcaSessionId) sessionToBotKey.set(`${env}::${a.orcaSessionId}`, key)
        if (a.paneKey) {
          paneKeyToBotKey.set(`${env}::${a.paneKey}`, key)
          const sig = extractPaneSessionSignature(a.paneKey)
          if (sig) sessionSigToBotKey.set(`${env}::${sig}`, key)
        }
      }
    }

    const items: BotItemSummary[] = rawItems.map((it) => {
      const dispatchRefs: string[] = []
      const itemChatId = it.chat?.id ?? null
      for (const lnk of it.links ?? []) {
        if (lnk.kind === 'dispatch' && lnk.ref) {
          dispatchRefs.push(lnk.ref)
          dispatchToBotInfo.set(`${env}::${lnk.ref}`, {
            botKey: key,
            chatId: itemChatId,
            title: lnk.title ?? it.title ?? null,
            reportSummary: truncate(lnk.report?.subject ?? lnk.report?.body, 160),
            itemStatus: it.status ?? null
          })
        }
      }

      const qOpts: BotItemOption[] = []
      if (it.question && Array.isArray(it.question.options)) {
        for (const opt of it.question.options) {
          if (typeof opt === 'string') {
            const isRec = /\(recommended\)|推荐/i.test(opt)
            qOpts.push({ label: opt, value: opt, recommended: isRec })
          } else if (opt && typeof opt === 'object') {
            const label =
              (typeof opt.label === 'string' && opt.label) ||
              (typeof opt.text === 'string' && opt.text) ||
              (typeof opt.value === 'string' && opt.value) ||
              ''
            if (label) {
              qOpts.push({
                label,
                value: typeof opt.value === 'string' && opt.value ? opt.value : label,
                recommended: Boolean(opt.recommended) || /\(recommended\)|推荐/i.test(label)
              })
            }
          }
        }
      }

      return {
        uid: it.uid ?? `${rawBot.id}-item-${it.number ?? 0}`,
        number: it.number ?? 0,
        title: it.title ?? '未命名事项',
        status: it.status ?? 'open',
        doneMeans: truncate(it.doneMeans, 160),
        commentText: truncate(it.question?.comment ?? it.comment ?? it.description, 260),
        questionText: truncate(it.question?.ask ?? it.question?.text, 260),
        questionOptions: qOpts,
        waitText: truncate(it.wait?.text, 160),
        updatedAt: it.wait?.at ?? it.updatedAt ?? it.createdAt ?? null,
        chatId: itemChatId,
        assigneeName: it.assignee?.name ?? null,
        dispatchRefs
      }
    })

    // Attribute needs-you counts to each chat (fallback to Home chat if item has no chatId)
    const homeChatObj = rankedChats.find((c) => c.home) ?? rankedChats[0] ?? null
    const chatById = new Map(rankedChats.map((c) => [c.id, c]))
    for (const it of items) {
      if (it.status !== 'needs-you') continue
      const targetChat = (it.chatId ? chatById.get(it.chatId) : undefined) ?? homeChatObj
      if (targetChat) targetChat.needsYouCount += 1
    }

    const mascotPool =
      input.mascotCatalog && input.mascotCatalog.ids.length > 0
        ? input.mascotCatalog.ids.map((id) => `mascot:${id}`)
        : DEFAULT_MASCOTS
    const avatar =
      meta?.avatar || mascotPool[hashString(rawBot.id || rawBot.name) % mascotPool.length]
    const resolvedMascotUri = resolveMascotDataUri(avatar, input.mascotCatalog)
    let avatarKey = avatar
    if (meta?.avatarDataUri) {
      avatarKey = `custom:${key}`
      avatarMap[avatarKey] = meta.avatarDataUri
    } else if (resolvedMascotUri) {
      const normId = avatar.trim().replace(/^mascot:/i, '').toUpperCase()
      avatarKey = `mascot:${normId}`
      avatarMap[avatarKey] = resolvedMascotUri
    }

    const latestChat = [...chats].sort((a, b) => (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0))[0]
    const latestSnippet = truncate(
      latestChat?.lastSaid ||
        latestChat?.lastAsked ||
        items.find((i) => i.status === 'needs-you')?.questionText ||
        items.find((i) => i.waitText)?.waitText ||
        null,
      100
    )

    const botNode: BotNode = {
      key,
      id: rawBot.id,
      name: rawBot.name,
      host: hostDisplay,
      environment: env,
      isLocal,
      agent: rawBot.agent || meta?.agent || 'antigravity',
      paused: Boolean(rawBot.paused),
      avatar,
      avatarKey,
      avatarDataUri: null,
      specialty: truncate(rawBot.specialty ?? meta?.soulSummary, 100),
      soulPreview: null,
      worktreeId: homeWorktree?.worktreeId ?? fallbackBotWorktree?.worktreeId ?? null,
      path: homeWorktree?.path ?? fallbackBotWorktree?.path ?? meta?.dirPath ?? null,
      domain: hostDisplay,
      glow: 'idle',
      statusKind: rawBot.paused ? 'paused' : 'idle',
      statusLabel: rawBot.paused ? '已暂停' : '空闲',
      activeChatCount: chats.filter((c) => c.state === 'working').length,
      totalChatCount: Math.max(chats.length, rawBot.chats?.count ?? 0),
      needsYouCount: items.filter((i) => i.status === 'needs-you').length,
      waitingCount: items.filter((i) => i.status === 'waiting').length,
      openItemCount: items.filter((i) => i.status !== 'done' && i.status !== 'cancelled').length,
      activeWorkerCount: 0,
      settledWorkerCount: 0,
      subagentCount: 0,
      lastActivityAt: homeWorktree?.lastActivityAt ?? latestChat?.lastActivityAt ?? null,
      latestSnippet,
      chats: slimChats,
      items,
      workers: [],
      directSubagents: []
    }

    botMap.set(key, botNode)
    botByEnvAndName.set(`${env}::${rawBot.name.toLowerCase()}`, botNode)
  }

  // 4. Build Child Workers per environment and attribute to parent Bot
  const allWorkers: ChildWorkerNode[] = []
  const orphanWorkers: ChildWorkerNode[] = []
  const workerById = new Map<string, ChildWorkerNode>()
  const workerByTerminal = new Map<string, ChildWorkerNode>() // env::terminal -> worker
  const workerByDispatch = new Map<string, ChildWorkerNode>() // env::dispatchId -> worker
  const workerBySessionSig = new Map<string, ChildWorkerNode>() // env::sig -> worker
  const workerBySessionId = new Map<string, ChildWorkerNode>() // env::sessionId -> worker
  const workerByWorkspaceId = new Map<string, ChildWorkerNode>() // env::worktreeId -> active/latest worker
  const runToOwnerBotKey = new Map<string, string>() // env::runId -> botKey
  const runToChatId = new Map<string, string>() // env::runId -> chatId
  const workspaceToChatId = new Map<string, string>() // env::workspaceId -> chatId

  for (const bundle of input.envBundles) {
    const env = bundle.environment
    const hostDisplay = bundle.isLocal ? input.localHost : env
    const runObjectiveById = new Map<string, string>()
    for (const r of bundle.runs) {
      if (r.id && r.objective) runObjectiveById.set(r.id, r.objective)
    }

    const worktreeById = new Map<string, RawWorktreeEntry>()
    const agentBySession = new Map<string, RawAgentListEntry>()
    for (const wt of bundle.worktrees) {
      worktreeById.set(wt.worktreeId, wt)
    }
    for (const a of bundle.agents) {
      if (a.orcaSessionId) agentBySession.set(a.orcaSessionId, a)
    }

    // Track which worktree agents are matched to orchestration workers so we don't duplicate
    const consumedAgentSessions = new Set<string>()

    // Map dispatchId/runId from inbox messages to infer owner bots and owning chats
    const dispatchInboxHints = new Map<string, string>()
    const dispatchToChatHint = new Map<string, string>()
    for (const msg of bundle.inbox) {
      const fromSess = msg.from.startsWith('orca_session_id:')
        ? msg.from.slice('orca_session_id:'.length)
        : null
      const toSess = msg.to.startsWith('orca_session_id:') ? msg.to.slice('orca_session_id:'.length) : null
      const fromBot = fromSess ? sessionToBotKey.get(`${env}::${fromSess}`) : undefined
      const toBot = toSess ? sessionToBotKey.get(`${env}::${toSess}`) : undefined
      if (msg.to.startsWith('run:') && fromBot && fromSess) {
        const rid = msg.to.slice('run:'.length)
        if (!runToChatId.has(`${env}::${rid}`)) {
          runToChatId.set(`${env}::${rid}`, fromSess)
        }
      }
      if (msg.payload?.dispatchId && fromBot && fromSess && !dispatchToChatHint.has(msg.payload.dispatchId)) {
        dispatchToChatHint.set(msg.payload.dispatchId, fromSess)
      }
      if (msg.to.startsWith('run:') && msg.payload?.dispatchId && toBot) {
        dispatchInboxHints.set(msg.payload.dispatchId, toBot)
        if (toSess && !dispatchToChatHint.has(msg.payload.dispatchId)) {
          dispatchToChatHint.set(msg.payload.dispatchId, toSess)
        }
      }
    }

    // 4a. First pass: orchestration worker-list entries
    for (const rw of bundle.workers) {
      const wt = rw.workspace ? worktreeById.get(rw.workspace) : undefined
      const dispatchInfo = dispatchToBotInfo.get(`${env}::${rw.dispatchId}`)

      // Try to pair with a live/matching agent inside the worker's worktree
      let matchedWtAgent: RawWorktreeAgent | undefined
      if (wt && wt.agents && wt.agents.length > 0) {
        const candidates = wt.agents.filter(
          (a) => a.orcaSessionId && !consumedAgentSessions.has(a.orcaSessionId)
        )
        matchedWtAgent =
          candidates.find((a) => a.state === 'working' && rw.liveness === 'live') ??
          candidates.find((a) => a.parentPaneKey) ??
          candidates[0]
        if (matchedWtAgent?.orcaSessionId) {
          consumedAgentSessions.add(matchedWtAgent.orcaSessionId)
        }
      }

      const listAgent = matchedWtAgent?.orcaSessionId
        ? agentBySession.get(matchedWtAgent.orcaSessionId)
        : undefined
      const livePatch =
        bundle.isLocal && matchedWtAgent?.paneKey
          ? livePatchByPaneKey.get(matchedWtAgent.paneKey)
          : bundle.isLocal && rw.workspace
            ? livePatchByWorkspaceId.get(rw.workspace)
            : undefined

      // Attribute to parent Bot (priority: parentPaneKey > item dispatch link > worktree.bot > inbox)
      let botKey: string | null = null
      let parentSessIdFromPane: string | null = null
      if (matchedWtAgent?.parentPaneKey) {
        parentSessIdFromPane = extractOrcaSessionIdFromPaneKey(matchedWtAgent.parentPaneKey)
        if (parentSessIdFromPane) {
          botKey = sessionToBotKey.get(`${env}::${parentSessIdFromPane}`) ?? null
        }
        if (!botKey) {
          botKey = paneKeyToBotKey.get(`${env}::${matchedWtAgent.parentPaneKey}`) ?? null
        }
      }
      if (!botKey && dispatchInfo) {
        botKey = dispatchInfo.botKey
      }
      if (!botKey && wt?.bot) {
        botKey = botByEnvAndName.get(`${env}::${wt.bot.toLowerCase()}`)?.key ?? null
      }
      if (!botKey && dispatchInboxHints.has(rw.dispatchId)) {
        botKey = dispatchInboxHints.get(rw.dispatchId) ?? null
      }

      if (botKey && rw.runId) {
        runToOwnerBotKey.set(`${env}::${rw.runId}`, botKey)
      }

      // Attribute worker to specific Chat under the owning Bot:
      // priority: parentPaneKey session > item.chat.id via dispatch ref > inbox dispatch hint > runId > workspaceId
      const validBotChats = botKey ? chatIdsByBotKey.get(botKey) : undefined
      let resolvedChatId: string | null = null
      if (parentSessIdFromPane && validBotChats?.has(parentSessIdFromPane)) {
        resolvedChatId = parentSessIdFromPane
      } else if (dispatchInfo?.chatId && (!validBotChats || validBotChats.has(dispatchInfo.chatId))) {
        resolvedChatId = dispatchInfo.chatId
      } else if (dispatchToChatHint.has(rw.dispatchId)) {
        const hint = dispatchToChatHint.get(rw.dispatchId)!
        if (!validBotChats || validBotChats.has(hint)) resolvedChatId = hint
      } else if (rw.runId && runToChatId.has(`${env}::${rw.runId}`)) {
        const hint = runToChatId.get(`${env}::${rw.runId}`)!
        if (!validBotChats || validBotChats.has(hint)) resolvedChatId = hint
      } else if (rw.workspace && workspaceToChatId.has(`${env}::${rw.workspace}`)) {
        const hint = workspaceToChatId.get(`${env}::${rw.workspace}`)!
        if (!validBotChats || validBotChats.has(hint)) resolvedChatId = hint
      }

      if (resolvedChatId && rw.runId) {
        runToChatId.set(`${env}::${rw.runId}`, resolvedChatId)
      }
      if (resolvedChatId && rw.workspace) {
        workspaceToChatId.set(`${env}::${rw.workspace}`, resolvedChatId)
      }

      const state = normalizeWorkerState(
        rw.state,
        rw.outcome,
        rw.liveness,
        livePatch?.state ?? listAgent?.state ?? matchedWtAgent?.state
      )
      const isActive =
        rw.liveness === 'live' ||
        rw.outcome === 'in_progress' ||
        rw.terminalState === 'active' ||
        state === 'working' ||
        state === 'blocked' ||
        state === 'waiting'

      const runObjective = rw.runId ? runObjectiveById.get(rw.runId) ?? null : null
      const title =
        truncate(
          dispatchInfo?.title ??
            runObjective ??
            wt?.displayName ??
            listAgent?.title ??
            rw.taskId ??
            rw.dispatchId,
          56
        ) || rw.dispatchId

      const workerId = `worker:${env}:${rw.dispatchId}`
      const workerNode: ChildWorkerNode = {
        id: workerId,
        botKey,
        chatId: resolvedChatId,
        host: hostDisplay,
        environment: env,
        dispatchId: rw.dispatchId,
        taskId: rw.taskId ?? null,
        runId: rw.runId ?? null,
        runObjective: truncate(runObjective, 140),
        title,
        agent: rw.agent || listAgent?.agent || matchedWtAgent?.agent || 'agent',
        model: rw.model ?? listAgent?.model ?? null,
        branch: wt?.branch || wt?.displayName || null,
        workspaceId: rw.workspace ?? null,
        workspacePath: wt?.path ?? null,
        terminalId: rw.terminal ?? null,
        paneKey: matchedWtAgent?.paneKey ?? listAgent?.paneKey ?? null,
        orcaSessionId: matchedWtAgent?.orcaSessionId ?? null,
        parentPaneKey: matchedWtAgent?.parentPaneKey ?? null,
        state,
        liveness: rw.liveness === 'live' ? 'live' : rw.liveness === 'exited' ? 'exited' : 'unknown',
        isActive,
        note: truncate(rw.note, 140),
        lastSummary: truncate(dispatchInfo?.reportSummary ?? listAgent?.lastAssistantMessage, 180),
        updatedAt: livePatch?.receivedAt ?? listAgent?.updatedAt ?? wt?.lastActivityAt ?? null,
        subagents: []
      }

      allWorkers.push(workerNode)
      workerById.set(workerId, workerNode)
      workerByDispatch.set(`${env}::${rw.dispatchId}`, workerNode)
      if (rw.terminal) workerByTerminal.set(`${env}::${rw.terminal}`, workerNode)
      if (workerNode.orcaSessionId) {
        workerBySessionId.set(`${env}::${workerNode.orcaSessionId}`, workerNode)
      }
      if (workerNode.paneKey) {
        const sig = extractPaneSessionSignature(workerNode.paneKey)
        if (sig) workerBySessionSig.set(`${env}::${sig}`, workerNode)
      }
      if (workerNode.workspaceId && (isActive || !workerByWorkspaceId.has(`${env}::${workerNode.workspaceId}`))) {
        workerByWorkspaceId.set(`${env}::${workerNode.workspaceId}`, workerNode)
      }

      if (botKey && botMap.has(botKey)) {
        botMap.get(botKey)!.workers.push(workerNode)
      } else {
        orphanWorkers.push(workerNode)
      }
    }

    // 4b. Second pass: worktree agents that have `parentPaneKey` pointing to a bot or non-botHome worktree with `bot`
    for (const wt of bundle.worktrees) {
      if (wt.botHome) continue
      for (const a of wt.agents ?? []) {
        if (!a.orcaSessionId || consumedAgentSessions.has(a.orcaSessionId)) continue
        let botKey: string | null = null
        let parentSessIdFromPane: string | null = null
        if (a.parentPaneKey) {
          parentSessIdFromPane = extractOrcaSessionIdFromPaneKey(a.parentPaneKey)
          if (parentSessIdFromPane) botKey = sessionToBotKey.get(`${env}::${parentSessIdFromPane}`) ?? null
        }
        if (!botKey && wt.bot) {
          botKey = botByEnvAndName.get(`${env}::${wt.bot.toLowerCase()}`)?.key ?? null
        }
        if (!botKey) continue

        const validBotChats = chatIdsByBotKey.get(botKey)
        let resolvedChatId: string | null = null
        if (parentSessIdFromPane && validBotChats?.has(parentSessIdFromPane)) {
          resolvedChatId = parentSessIdFromPane
        } else if (workspaceToChatId.has(`${env}::${wt.worktreeId}`)) {
          const hint = workspaceToChatId.get(`${env}::${wt.worktreeId}`)!
          if (!validBotChats || validBotChats.has(hint)) resolvedChatId = hint
        }

        const listAgent = agentBySession.get(a.orcaSessionId)
        const livePatch =
          bundle.isLocal && a.paneKey ? livePatchByPaneKey.get(a.paneKey) : undefined
        const state = normalizeWorkerState(
          undefined,
          undefined,
          a.state === 'working' ? 'live' : 'exited',
          livePatch?.state ?? listAgent?.state ?? a.state
        )
        const isActive = state === 'working' || state === 'blocked' || state === 'waiting'
        const workerId = `worker:${env}:sess:${a.orcaSessionId}`

        const workerNode: ChildWorkerNode = {
          id: workerId,
          botKey,
          chatId: resolvedChatId,
          host: hostDisplay,
          environment: env,
          dispatchId: null,
          taskId: null,
          runId: null,
          runObjective: null,
          title: truncate(listAgent?.title ?? wt.displayName ?? `Worker ${a.orcaSessionId.slice(0, 8)}`, 56) || 'Worker',
          agent: listAgent?.agent || a.agent || 'antigravity',
          model: listAgent?.model ?? null,
          branch: wt.branch || wt.displayName || null,
          workspaceId: wt.worktreeId,
          workspacePath: wt.path ?? null,
          terminalId: null,
          paneKey: a.paneKey ?? null,
          orcaSessionId: a.orcaSessionId,
          parentPaneKey: a.parentPaneKey ?? null,
          state,
          liveness: isActive ? 'live' : 'exited',
          isActive,
          note: null,
          lastSummary: truncate(listAgent?.lastAssistantMessage, 180),
          updatedAt: livePatch?.receivedAt ?? listAgent?.updatedAt ?? wt.lastActivityAt ?? null,
          subagents: []
        }

        consumedAgentSessions.add(a.orcaSessionId)
        allWorkers.push(workerNode)
        workerById.set(workerId, workerNode)
        workerBySessionId.set(`${env}::${a.orcaSessionId}`, workerNode)
        if (a.paneKey) {
          const sig = extractPaneSessionSignature(a.paneKey)
          if (sig) workerBySessionSig.set(`${env}::${sig}`, workerNode)
        }
        botMap.get(botKey)!.workers.push(workerNode)
      }
    }
  }

  // 5. Attach Tier-3 Subagents (discovered from logs + live hooks)
  const attachedSubIds = new Set<string>()
  const attachSubagent = (env: string, rec: DiscoveredSubagentRecord): void => {
    if (attachedSubIds.has(rec.id)) return

    let targetWorker: ChildWorkerNode | undefined
    let targetBot: BotNode | undefined

    if (rec.sessionHashSignature) {
      targetWorker = workerBySessionSig.get(`${env}::${rec.sessionHashSignature}`)
      if (!targetWorker) {
        const bk = sessionSigToBotKey.get(`${env}::${rec.sessionHashSignature}`)
        if (bk) targetBot = botMap.get(bk)
      }
    }
    if (!targetWorker && !targetBot && rec.parentSessionId) {
      targetWorker = workerBySessionId.get(`${env}::${rec.parentSessionId}`)
      if (!targetWorker) {
        const bk = sessionToBotKey.get(`${env}::${rec.parentSessionId}`)
        if (bk) targetBot = botMap.get(bk)
      }
    }
    if (!targetWorker && !targetBot && rec.cwdHint) {
      for (const w of allWorkers) {
        if (w.environment === env && w.workspacePath && rec.cwdHint.startsWith(w.workspacePath)) {
          targetWorker = w
          break
        }
      }
    }

    const subNode: SubagentNode = {
      id: rec.id,
      parentWorkerId: targetWorker?.id ?? null,
      parentBotKey: targetWorker?.botKey ?? targetBot?.key ?? null,
      parentSessionId: rec.parentSessionId,
      role: rec.role,
      typeName: rec.typeName,
      model: rec.model,
      status: rec.status,
      source: rec.source,
      host: rec.host,
      startedAt: rec.startedAt,
      updatedAt: rec.updatedAt,
      promptExcerpt: rec.promptExcerpt,
      recentTool: rec.recentTool,
      conversationId: rec.conversationId
    }

    if (targetWorker) {
      targetWorker.subagents.push(subNode)
      attachedSubIds.add(rec.id)
    } else if (targetBot) {
      targetBot.directSubagents.push(subNode)
      attachedSubIds.add(rec.id)
    }
  }

  // 5a. Live hook observations (local environment)
  for (const h of input.hookSubagents) {
    if (nowMs - h.updatedAt > 6 * 60 * 60 * 1000) continue
    const targetWorker =
      (h.terminalId ? workerByTerminal.get(`local::${h.terminalId}`) : undefined) ??
      (h.workspaceId ? workerByWorkspaceId.get(`local::${h.workspaceId}`) : undefined)
    let targetBot: BotNode | undefined
    if (!targetWorker && h.workspaceId) {
      for (const b of botMap.values()) {
        if (b.isLocal && b.worktreeId === h.workspaceId) {
          targetBot = b
          break
        }
      }
    }
    if (!targetWorker && !targetBot) continue
    const subNode: SubagentNode = {
      id: h.id,
      parentWorkerId: targetWorker?.id ?? null,
      parentBotKey: targetWorker?.botKey ?? targetBot?.key ?? null,
      parentSessionId: null,
      role: h.role,
      typeName: h.typeName,
      model: h.model,
      status: h.status,
      source: 'hook',
      host: input.localHost,
      startedAt: h.startedAt,
      updatedAt: h.updatedAt,
      promptExcerpt: h.promptExcerpt,
      recentTool: h.tool,
      conversationId: h.callId
    }
    if (targetWorker) {
      targetWorker.subagents.push(subNode)
      attachedSubIds.add(h.id)
    } else if (targetBot) {
      targetBot.directSubagents.push(subNode)
      attachedSubIds.add(h.id)
    }
  }

  // 5b. Host log probes (local + remote SSH)
  for (const [env, probe] of Object.entries(input.hostProbes)) {
    for (const rec of probe.subagents) {
      attachSubagent(env, rec)
    }
  }

  // 6. Finalize per-Bot worker counts, sorting, and breathing glow status
  for (const bot of botMap.values()) {
    bot.workers.sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1
      return (b.updatedAt ?? 0) - (a.updatedAt ?? 0)
    })
    // Deduplicate & cap subagents per worker to keep graph crisp
    let subTotal = bot.directSubagents.length
    for (const w of bot.workers) {
      w.subagents.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
      subTotal += w.subagents.length
    }

    bot.activeWorkerCount = bot.workers.filter((w) => w.isActive).length
    bot.settledWorkerCount = bot.workers.length - bot.activeWorkerCount
    // Keep ALL active workers + up to 2 most recent settled workers in snapshot payload so pushes stay < 30 KiB
    const activeW = bot.workers.filter((w) => w.isActive)
    const recentSettledW = bot.workers.filter((w) => !w.isActive).slice(0, 2)
    bot.workers = [...activeW, ...recentSettledW]
    bot.subagentCount = subTotal

    // Ensure every worker maps to a known unclosed chat (defaulting unassigned workers to Home chat)
    const allUnclosed = allUnclosedChatsByBotKey.get(bot.key) ?? bot.chats
    const homeChatId = bot.chats.find((c) => c.home)?.id ?? bot.chats[0]?.id ?? null
    const includedChatIds = new Set(bot.chats.map((c) => c.id))
    for (const w of bot.workers) {
      if (w.chatId && !includedChatIds.has(w.chatId)) {
        const extra = allUnclosed.find((c) => c.id === w.chatId)
        if (extra) {
          bot.chats.push(extra)
          includedChatIds.add(extra.id)
        } else {
          w.chatId = homeChatId
        }
      } else if (!w.chatId) {
        w.chatId = homeChatId
      }
    }

    const hasBlockedChat = bot.chats.some((c) => c.state === 'blocked')
    const hasWaitingChat = bot.chats.some((c) => c.state === 'waiting')
    const hasBlockedWorker = bot.workers.some((w) => w.state === 'blocked')
    const hasWaitingWorker = bot.workers.some((w) => w.state === 'waiting')
    const hasFailedWorker =
      bot.workers.some((w) => w.state === 'failed' && w.updatedAt != null && nowMs - w.updatedAt < 30 * 60 * 1000)
    const hasWorkingChat = bot.chats.some((c) => c.state === 'working')
    const hasWorkingWorker = bot.workers.some((w) => w.state === 'working')
    const hasRecentBurst =
      bot.lastActivityAt != null && nowMs - bot.lastActivityAt < 45 * 1000 && bot.activeChatCount > 0

    let glow: GlowState = 'idle'
    let statusKind: BotStatusKind = 'idle'
    let statusLabel = '空闲'

    if (bot.paused) {
      glow = 'paused'
      statusKind = 'paused'
      statusLabel = '已暂停'
    } else if (bot.needsYouCount > 0 || hasBlockedChat || hasBlockedWorker) {
      glow = 'needs-you'
      statusKind = 'needs-you'
      statusLabel = bot.needsYouCount > 0 ? `待确认 ${bot.needsYouCount}` : '待确认'
    } else if (hasWorkingChat || hasWorkingWorker || hasRecentBurst) {
      glow = 'conversing'
      statusKind = 'working'
      statusLabel = hasWorkingChat ? '对话中' : `运行中 · ${bot.activeWorkerCount}`
    } else if (hasFailedWorker) {
      glow = 'failed'
      statusKind = 'failed'
      statusLabel = '异常'
    } else if (bot.waitingCount > 0 || hasWaitingChat || hasWaitingWorker) {
      glow = 'waiting'
      statusKind = 'waiting'
      statusLabel = bot.waitingCount > 0 ? `等待外部 ${bot.waitingCount}` : '等待外部'
    } else if (bot.openItemCount > 0) {
      statusKind = 'idle'
      statusLabel = `跟进中 ${bot.openItemCount}`
    }

    bot.glow = glow
    bot.statusKind = statusKind
    bot.statusLabel = statusLabel
  }

  // 7. Derive Real-Time Collaboration Edges from Orchestration Inbox & Cross-Bot Signals
  const collabBuckets = new Map<
    string,
    {
      source: string
      target: string
      relation: EdgeRelationKind
      latestSubject: string
      latestMsgType: string
      active: boolean
      unhandledCount: number
      latestAt: number | null
      messages: CollabMessageEntry[]
    }
  >()

  const resolveEndpoint = (
    env: string,
    address: string
  ): { nodeId: string; label: string } | null => {
    if (!address) return null
    if (address.startsWith('orca_session_id:')) {
      const sid = address.slice('orca_session_id:'.length)
      const bk = sessionToBotKey.get(`${env}::${sid}`)
      if (bk && botMap.has(bk)) {
        return { nodeId: bk, label: botMap.get(bk)!.name }
      }
      const w = workerBySessionId.get(`${env}::${sid}`)
      if (w) return { nodeId: w.botKey ?? w.id, label: w.botKey ? botMap.get(w.botKey)?.name ?? w.title : w.title }
    }
    if (address.startsWith('bot:')) {
      const name = address.slice('bot:'.length).trim()
      const bot = botByEnvAndName.get(`${env}::${name.toLowerCase()}`)
      if (bot) return { nodeId: bot.key, label: bot.name }
    }
    if (address.startsWith('run:')) {
      const rid = address.slice('run:'.length)
      const bk = runToOwnerBotKey.get(`${env}::${rid}`)
      if (bk && botMap.has(bk)) {
        return { nodeId: bk, label: botMap.get(bk)!.name }
      }
    }
    if (address.startsWith('structworker_')) {
      const w = workerByTerminal.get(`${env}::${address}`)
      if (w) {
        const bk = w.botKey
        if (bk && botMap.has(bk)) return { nodeId: bk, label: botMap.get(bk)!.name }
        return { nodeId: w.id, label: w.title }
      }
    }
    return null
  }

  // Infer additional run owners by scanning worker_done & status messages
  for (const bundle of input.envBundles) {
    const env = bundle.environment
    for (const msg of bundle.inbox) {
      if (msg.type === 'status' && msg.from.startsWith('orca_session_id:') && msg.to.startsWith('run:')) {
        // Re: reply from one bot back to requester's run
      }
      if (msg.type === 'worker_done' && msg.from.startsWith('structworker_') && msg.to.startsWith('run:')) {
        const w = workerByTerminal.get(`${env}::${msg.from}`)
        const rid = msg.to.slice('run:'.length)
        if (w?.botKey && !runToOwnerBotKey.has(`${env}::${rid}`)) {
          runToOwnerBotKey.set(`${env}::${rid}`, w.botKey)
        }
      }
    }
  }

  for (const bundle of input.envBundles) {
    const env = bundle.environment
    // Also create live collab edges when Bot A's worktree hosts Bot B's active worker (cross-bot collaboration, e.g. dev <-> reviewer)
    for (const wt of bundle.worktrees) {
      if (wt.botHome || !wt.bot) continue
      const ownerBot = botByEnvAndName.get(`${env}::${wt.bot.toLowerCase()}`)
      if (!ownerBot) continue
      for (const w of allWorkers) {
        if (w.environment === env && w.workspaceId === wt.worktreeId && w.botKey && w.botKey !== ownerBot.key) {
          const collaboratorBot = botMap.get(w.botKey)
          if (!collaboratorBot) continue
          const pairKey = `${ownerBot.key}->${collaboratorBot.key}`
          if (!collabBuckets.has(pairKey)) {
            collabBuckets.set(pairKey, {
              source: ownerBot.key,
              target: collaboratorBot.key,
              relation: collaboratorBot.name.toLowerCase().includes('review') ? 'review' : 'handoff',
              latestSubject: w.title,
              latestMsgType: 'handoff',
              active: w.isActive,
              unhandledCount: w.isActive ? 1 : 0,
              latestAt: w.updatedAt,
              messages: []
            })
          } else if (w.isActive) {
            collabBuckets.get(pairKey)!.active = true
          }
        }
      }
    }

    for (const msg of bundle.inbox) {
      if (msg.from === 'orca:items') continue
      const src = resolveEndpoint(env, msg.from)
      const dst = resolveEndpoint(env, msg.to)
      if (!src || !dst || src.nodeId === dst.nodeId) continue
      // Only keep Bot-to-Bot or Bot-to-OrphanWorker edges (Bot->own Worker is already drawn as a branch!)
      const srcWorker = workerById.get(src.nodeId)
      const dstWorker = workerById.get(dst.nodeId)
      if (srcWorker?.botKey === dst.nodeId || dstWorker?.botKey === src.nodeId) continue

      const pairKey = `${src.nodeId}->${dst.nodeId}`
      const rel = classifyRelation(msg.type, msg.subject ?? '', msg.body ?? '')
      const ts = parseTimestamp(msg.timestamp ?? msg.createdAt)
      const isRecent = ts != null && nowMs - ts < 15 * 60 * 1000
      const isUnhandled = msg.handled === false

      const entry: CollabMessageEntry = {
        id: msg.id,
        type: msg.type,
        from: msg.from,
        to: msg.to,
        fromLabel: src.label,
        toLabel: dst.label,
        subject: truncate(msg.subject, 120) || msg.type,
        bodyPreview: truncate(msg.body, 280) || '',
        handled: Boolean(msg.handled),
        timestamp: ts,
        dispatchId: msg.payload?.dispatchId ?? null,
        taskId: msg.payload?.taskId ?? null
      }

      const existing = collabBuckets.get(pairKey)
      if (!existing) {
        collabBuckets.set(pairKey, {
          source: src.nodeId,
          target: dst.nodeId,
          relation: rel,
          latestSubject: entry.subject,
          latestMsgType: msg.type,
          active: isUnhandled || isRecent,
          unhandledCount: isUnhandled ? 1 : 0,
          latestAt: ts,
          messages: [entry]
        })
      } else {
        existing.messages.push(entry)
        if (isUnhandled) {
          existing.unhandledCount += 1
          existing.active = true
        }
        if (isRecent) existing.active = true
        if ((ts ?? 0) >= (existing.latestAt ?? 0)) {
          existing.latestAt = ts
          existing.latestSubject = entry.subject
          existing.latestMsgType = msg.type
          existing.relation = rel
        }
      }
    }
  }

  const collabEdges: LiveCollabEdge[] = Array.from(collabBuckets.entries()).map(([pairKey, b]) => {
    let callPhase: LiveCollabEdge['callPhase'] = 'idle'
    if (b.unhandledCount > 0) {
      callPhase = b.latestMsgType === 'question' ? 'waiting' : 'calling'
    } else if (b.active) {
      callPhase =
        b.latestMsgType === 'worker_done' || b.latestMsgType === 'status' ? 'replied' : 'calling'
    }
    return {
      id: `live:${pairKey}`,
      source: b.source,
      target: b.target,
      relation: b.relation,
      label: buildEdgeLabel(b.relation, b.latestSubject, b.latestMsgType),
      active: b.active,
      callPhase,
      unhandledCount: b.unhandledCount,
      messageCount: b.messages.length,
      latestAt: b.latestAt,
      messages: b.messages.slice(0, 20)
    }
  })

  // 8. Environment status summary & overall metrics
  const bots = Array.from(botMap.values()).sort((a, b) => {
    if (a.isLocal !== b.isLocal) return a.isLocal ? -1 : 1
    if (a.host !== b.host) return a.host.localeCompare(b.host)
    return a.name.localeCompare(b.name)
  })

  const environments: EnvironmentStatus[] = input.envBundles.map((b) => {
    const envBots = bots.filter((bot) => bot.environment === b.environment)
    const activeW = allWorkers.filter((w) => w.environment === b.environment && w.isActive).length
    return {
      name: b.isLocal ? input.localHost : b.environment,
      id: b.envId,
      isLocal: b.isLocal,
      reachable: b.reachable,
      botCount: envBots.length,
      activeWorkerCount: activeW,
      error: b.error ?? null
    }
  })

  const allSubagents: SubagentNode[] = []
  for (const bot of bots) {
    allSubagents.push(...bot.directSubagents)
    for (const w of bot.workers) allSubagents.push(...w.subagents)
  }
  for (const ow of orphanWorkers) {
    allSubagents.push(...ow.subagents)
  }

  const snapshot: SwarmSnapshot = {
    generatedAt: nowMs,
    localHost: input.localHost,
    environments,
    bots,
    orphanWorkers,
    collabEdges,
    metrics: {
      totalBots: bots.length,
      conversingBots: bots.filter((b) => b.glow === 'conversing').length,
      needsYouBots: bots.filter((b) => b.glow === 'needs-you').length,
      activeWorkers: allWorkers.filter((w) => w.isActive).length,
      totalWorkers: allWorkers.length,
      activeSubagents: allSubagents.filter((s) => s.status === 'working').length,
      totalSubagents: allSubagents.length,
      activeCollabEdges: collabEdges.filter((e) => e.active).length,
      totalEnvironments: environments.length
    },
    warnings
  }

  return { snapshot, avatarMap, mascotIds }
}

export function correlateSwarmSnapshot(input: CorrelateInput): SwarmSnapshot {
  return correlateSwarmSnapshotWithAvatars(input).snapshot
}
