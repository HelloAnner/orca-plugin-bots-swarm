export type GlowState = 'conversing' | 'needs-you' | 'waiting' | 'failed' | 'paused' | 'idle'

export type BotStatusKind = 'working' | 'needs-you' | 'waiting' | 'failed' | 'paused' | 'idle'

export type EdgeRelationKind = 'dispatch' | 'handoff' | 'review' | 'question' | 'sync'

export type ThemeMode = 'light' | 'orca' | 'dark'

export interface ChatTranscriptEntry {
  kind: 'message' | 'tool' | 'reasoning' | 'other'
  role?: 'user' | 'assistant' | 'system'
  text?: string
  name?: string
  state?: string
  detail?: string
  isError?: boolean
  timestamp?: number | null
}

export interface LiveToolStats {
  readCount: number
  commandCount: number
  editCount: number
  otherCount: number
  totalCount: number
  runningTool: string | null
  latestCommandPreview: string | null
  isThinking: boolean
}

export interface AgentChatHistoryResult {
  ok: boolean
  chatId: string
  agent: string
  turnState: 'working' | 'done' | 'unknown'
  entries: ChatTranscriptEntry[]
  startedAtMs?: number | null
  completedAtMs?: number | null
  effectiveModel?: string | null
  effectiveEffort?: string | null
  liveStats?: LiveToolStats
  error?: string
}

export interface WorkerChatHistoryResult extends AgentChatHistoryResult {
  dispatchId: string | null
  source: 'transcript' | 'terminal' | 'agent-read' | 'fallback'
  workerStatus: string | null
  outcome?: string | null
  liveness: 'live' | 'exited' | 'unknown'
  canReply: boolean
  replyMode: 'dispatch' | 'agent' | 'readonly'
}

export interface BotChatSummary {
  id: string
  title: string
  home: boolean
  closed: boolean
  lastActivityAt: number | null
  lastAsked: string | null
  lastSaid: string | null
  state: 'working' | 'blocked' | 'waiting' | 'done' | 'idle'
  needsYouCount: number
}

export interface BotItemOption {
  label: string
  value: string
  recommended: boolean
}

export interface BotItemSummary {
  uid: string
  number: number
  title: string
  status: string
  doneMeans: string | null
  commentText: string | null
  questionText: string | null
  questionOptions: BotItemOption[]
  waitText: string | null
  updatedAt: number | null
  chatId: string | null
  assigneeName: string | null
  dispatchRefs: string[]
}

export interface SubagentNode {
  id: string
  parentWorkerId: string | null
  parentBotKey: string | null
  parentSessionId: string | null
  role: string
  typeName: string
  model: string | null
  status: 'working' | 'done' | 'failed' | 'unknown'
  source: 'hook' | 'agy-transcript' | 'claude-log' | 'codex-log' | 'ssh-probe'
  host: string
  startedAt: number | null
  updatedAt: number | null
  promptExcerpt: string | null
  recentTool: string | null
  conversationId: string | null
}

export interface ChildWorkerNode {
  id: string
  botKey: string | null
  chatId: string | null
  host: string
  environment: string
  dispatchId: string | null
  taskId: string | null
  runId: string | null
  runObjective: string | null
  title: string
  agent: string
  model: string | null
  branch: string | null
  workspaceId: string | null
  workspacePath: string | null
  terminalId: string | null
  paneKey: string | null
  orcaSessionId: string | null
  parentPaneKey: string | null
  state: 'working' | 'blocked' | 'waiting' | 'succeeded' | 'failed' | 'stopped' | 'idle'
  liveness: 'live' | 'exited' | 'unknown'
  isActive: boolean
  note: string | null
  lastSummary: string | null
  updatedAt: number | null
  subagents: SubagentNode[]
}

export interface BotNode {
  key: string
  id: string
  name: string
  host: string
  environment: string
  isLocal: boolean
  agent: string
  paused: boolean
  avatar: string
  /** Lightweight deduplicated lookup key into the avatar map (e.g. "mascot:K2" or "custom:<botKey>") */
  avatarKey: string
  /** Omitted (null) in high-frequency snapshot pushes to stay well under 256 KiB; resolved via avatarMap */
  avatarDataUri: string | null
  specialty: string | null
  soulPreview: string | null
  worktreeId: string | null
  path: string | null
  domain: string
  glow: GlowState
  statusKind: BotStatusKind
  statusLabel: string
  activeChatCount: number
  totalChatCount: number
  needsYouCount: number
  waitingCount: number
  openItemCount: number
  activeWorkerCount: number
  settledWorkerCount: number
  subagentCount: number
  lastActivityAt: number | null
  latestSnippet: string | null
  chats: BotChatSummary[]
  items: BotItemSummary[]
  workers: ChildWorkerNode[]
  directSubagents: SubagentNode[]
}

export interface CollabMessageEntry {
  id: string
  type: string
  from: string
  to: string
  fromLabel: string
  toLabel: string
  subject: string
  bodyPreview: string
  handled: boolean
  timestamp: number | null
  dispatchId: string | null
  taskId: string | null
}

export interface LiveCollabEdge {
  id: string
  source: string
  target: string
  relation: EdgeRelationKind
  label: string
  active: boolean
  callPhase: 'calling' | 'waiting' | 'replied' | 'idle'
  unhandledCount: number
  messageCount: number
  latestAt: number | null
  messages: CollabMessageEntry[]
}

export type EdgeSyncStatus = 'draft' | 'synced' | 'modified' | 'partial' | 'failed'

export interface ManualEdge {
  id: string
  source: string
  target: string
  relation: EdgeRelationKind
  label: string
  description?: string
  color?: string
  style?: 'orthogonal' | 'bezier'
  animated?: boolean
  createdAt: number
  synced?: boolean
  syncedAt?: number | null
  syncStatus?: EdgeSyncStatus
  lastSyncSummary?: string | null
}

export interface GroupFrame {
  id: string
  title: string
  x: number
  y: number
  width: number
  height: number
  color: string
}

export interface NodePosition {
  x: number
  y: number
}

export interface GlobalLayoutState {
  version: 1
  updatedAt: number
  viewStyle?: 'card' | 'avatar'
  positions: Record<string, NodePosition>
  manualEdges: ManualEdge[]
  groups: GroupFrame[]
  nodeDomains: Record<string, string>
  nodeColors: Record<string, string>
  nodeAvatars: Record<string, string>
  expandedHistoryBots: string[]
  expandedChatsBots?: string[]
  hiddenChatIds?: string[]
}

export interface EnvironmentStatus {
  name: string
  id: string
  isLocal: boolean
  reachable: boolean
  botCount: number
  activeWorkerCount: number
  error: string | null
}

export interface SwarmMetrics {
  totalBots: number
  conversingBots: number
  needsYouBots: number
  activeWorkers: number
  totalWorkers: number
  activeSubagents: number
  totalSubagents: number
  activeCollabEdges: number
  totalEnvironments: number
}

export interface SwarmSnapshot {
  generatedAt: number
  localHost: string
  environments: EnvironmentStatus[]
  bots: BotNode[]
  orphanWorkers: ChildWorkerNode[]
  collabEdges: LiveCollabEdge[]
  metrics: SwarmMetrics
  warnings: string[]
}

export interface LiveAgentStatusPatch {
  workspaceId: string | null
  workspaceListId?: string
  paneKey: string
  terminalId?: string
  title?: string
  state: 'working' | 'blocked' | 'waiting' | 'done'
  receivedAt: number
  sessionId?: string
}

export interface HookSubagentObservation {
  id: string
  callId: string | null
  workspaceId: string | null
  terminalId: string | null
  parentAgent: string
  tool: string
  role: string
  typeName: string
  model: string | null
  promptExcerpt: string | null
  status: 'working' | 'done'
  startedAt: number
  updatedAt: number
}

export interface SwarmSettings {
  refreshIntervalSec: number
  enableRemoteSshProbe: boolean
  defaultThemeMode: ThemeMode
  showSettledWorkers: boolean
}
