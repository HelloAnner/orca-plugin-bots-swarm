import type {
  AgentChatHistoryResult,
  EdgeRelationKind,
  GlobalLayoutState,
  SwarmSettings,
  SwarmSnapshot,
  WorkerChatHistoryResult
} from './types.ts'

export interface RepoEntry {
  id: string
  path: string
  displayName: string
  kind: string
  environment: string
}

export interface ListReposResult {
  ok: boolean
  repos: RepoEntry[]
  error?: string
}

export interface SwarmBootstrapPayload {
  snapshot: SwarmSnapshot
  layout: GlobalLayoutState
  settings: SwarmSettings
  computerUse: ComputerUseStatus
  avatars: Record<string, string>
  mascotIds: string[]
  prewarmedAgents: Record<string, AgentsAndModelsResult>
  prewarmedRepos: Record<string, RepoEntry[]>
}

export interface GetAvatarsInput {
  keys?: string[]
}

export interface GetAvatarsResult {
  avatars: Record<string, string>
}

export interface FocusActionInput {
  kind: 'bot-chat' | 'workspace' | 'terminal'
  botName?: string
  chatId?: string
  environment?: string
  workspaceId?: string
  terminalId?: string
}

export interface FocusActionResult {
  ok: boolean
  message: string
}

export interface OpenCanvasInput {
  fromRightSidebar?: boolean
  fullscreen?: boolean
}

export interface OpenCanvasResult {
  ok: boolean
  workspaceId?: string
  path?: string
  fullscreen?: boolean
  message: string
}

export interface ToggleSidebarsInput {
  mode: 'toggle-left' | 'toggle-right' | 'fullscreen' | 'restore' | 'sync-left-open'
}

export interface ToggleSidebarsResult {
  ok: boolean
  leftCollapsed: boolean
  message: string
}

export interface EdgeEndpointRef {
  key: string
  name: string
  host: string
  environment: string
  isLocal: boolean
}

export interface HandshakeMessagePreview {
  side: 'caller' | 'callee'
  botName: string
  host: string
  environment: string
  onServer: string | null
  sendType: 'handoff' | 'question'
  subject: string
  body: string
  cliArgs: string[]
  cliPreview: string
}

export interface EdgeHandshakePreviewInput {
  edgeId: string
  source: EdgeEndpointRef
  target: EdgeEndpointRef
  relation: EdgeRelationKind
  label: string
  description: string
}

export interface EdgeHandshakePreviewResult {
  ok: boolean
  caller: HandshakeMessagePreview
  callee: HandshakeMessagePreview
}

export interface EdgeDeliveryOutcome {
  side: 'caller' | 'callee'
  botName: string
  ok: boolean
  error?: string
}

export interface EdgeHandshakeConfirmResult {
  ok: boolean
  partial: boolean
  syncedAt: number
  caller: EdgeDeliveryOutcome
  callee: EdgeDeliveryOutcome
  summary: string
}

export interface ComputerUseStatus {
  available: boolean
  hasPermission: boolean
  provider: string | null
  reason: string | null
}

export interface InstalledAgentOption {
  id: string
  name: string
  isDefault: boolean
}

export interface AgentModelOption {
  id: string
  label: string
  isDefault: boolean
  efforts: Array<{ value: string; label: string }>
  defaultEffort: string | null
}

export interface AgentsAndModelsResult {
  ok: boolean
  agents: InstalledAgentOption[]
  models: AgentModelOption[]
  selectedAgent: string
  error?: string
}

export interface CreateBotOfferInput {
  name: string
  purpose: string
  targetEnvironment: string
  agent?: string
  model?: string
  effort?: string
  template?: string
  avatar?: string
  worktrees?: Array<{ path: string; displayName?: string }>
  hostBotName?: string
  hostBotEnvironment?: string
}

export interface CreateBotChatInput {
  botName: string
  environment?: string
  subject: string
  body: string
  /** Optional chosen side-chat agent ID (from Orca native Agent Picker) */
  agent?: string
  /** Bot's default agent ID, used to decide whether to launch a side-chat agent */
  botAgent?: string
  /** Bot's associated worktreeId for `orca agent launch --worktree` */
  worktreeId?: string
}

export interface CreateBotChatResult {
  ok: boolean
  chatId?: string
  agent?: string
  launchedAsSideChat?: boolean
  fallbackNotice?: string
  message: string
  cliPreview?: string
}

export interface DeleteBotChatInput {
  botName: string
  chatId: string
  chatTitle?: string
  environment?: string
}

export interface DeleteBotChatResult {
  ok: boolean
  usedNative: boolean
  deleted: boolean
  fallbackRecommended?: boolean
  needsPermission?: boolean
  message: string
}

export interface CreateBotOfferResult {
  ok: boolean
  channel: 'native-ui' | 'bot-create-offer' | 'bot-handoff-offer' | 'fallback'
  message: string
  cliPreview?: string
  needsPermission?: boolean
}

export interface NativeUiTriggerInput {
  action: 'create-bot' | 'bot-settings' | 'delete-bot' | 'open-permissions'
  botName?: string
  environment?: string
  chatId?: string
}

export interface NativeUiTriggerResult {
  ok: boolean
  usedNative: boolean
  message: string
  fallbackRecommended?: boolean
  needsPermission?: boolean
}

export interface UpdateBotConfigInput {
  botName: string
  environment: string
  model?: string
  effort?: string
}

export interface BotFilesResult {
  ok: boolean
  editable: boolean
  soulContent: string
  memoryContent: string
  reason?: string
}

export interface SaveBotFileInput {
  botPath: string
  isLocal: boolean
  file: 'SOUL.md' | 'MEMORY.md'
  content: string
}

export interface BotToolsResult {
  ok: boolean
  agent: string
  own: Array<{ name: string; source?: string; status?: string }>
  inherited: Array<{ name: string; source?: string; status?: string }>
  error?: string
}

export interface MutateBotToolInput {
  botName: string
  environment: string
  action: 'add' | 'remove'
  source?: string
  name?: string
}

export interface ReadChatInput {
  chatId: string
  environment?: string
  limit?: number
  stateStartedAt?: number | null
}

export interface ReadWorkerChatInput {
  dispatchId?: string | null
  orcaSessionId?: string | null
  environment?: string
  limit?: number
  title?: string
  agent?: string
  state?: string
  isActive?: boolean
  runObjective?: string | null
  lastSummary?: string | null
  note?: string | null
}

export interface SendWorkerMessageInput {
  dispatchId?: string | null
  orcaSessionId?: string | null
  environment?: string
  text: string
  isActive?: boolean
}

export interface SendChatInput {
  chatId: string
  text: string
  environment?: string
  now?: boolean
}

export interface SendChatResult {
  ok: boolean
  message: string
  requestId?: string
}

export interface AnswerNeedsYouInput {
  chatId: string
  environment?: string
  answer: string
  itemNumber?: number
  botName?: string
}

export interface ReadLocalImageInput {
  path: string
  environment?: string
  /** Optional 0-based chunk index for fetching large images without exceeding IPC message limits */
  chunkIndex?: number
  /** Optional chunk size in base64 characters (default 140000, safely under 256 KiB IPC limit) */
  chunkSize?: number
}

export interface ReadLocalImageResult {
  ok: boolean
  dataUrl?: string
  mime?: string
  sizeBytes?: number
  chunked?: boolean
  chunkIndex?: number
  totalChunks?: number
  chunkDataBase64?: string
  error?: string
}

export interface UploadChatAttachmentInput {
  environment?: string
  fileName: string
  mimeType?: string
  dataBase64: string
  /** Optional chunked upload identifier (alphanumeric / _ / -) */
  uploadId?: string
  /** Optional 0-based chunk index */
  chunkIndex?: number
  /** Optional total chunk count (> 1 activates staged chunked reassembly) */
  totalChunks?: number
}

export interface UploadChatAttachmentResult {
  ok: boolean
  accepted?: boolean
  chunkIndex?: number
  totalChunks?: number
  path?: string
  fileName?: string
  sizeBytes?: number
  isImage?: boolean
  error?: string
}

export interface StopSessionInput {
  kind: 'chat' | 'worker'
  chatId?: string
  dispatchId?: string
  environment?: string
}

export interface StopSessionResult {
  ok: boolean
  message: string
}

declare module 'orca' {
  interface PluginRequests {
    'swarm.getBootstrap': {
      input: { forceRefresh?: boolean } | undefined
      output: SwarmBootstrapPayload
    }
    'swarm.refresh': {
      input: undefined
      output: SwarmSnapshot
    }
    'swarm.getAvatars': {
      input: GetAvatarsInput | undefined
      output: GetAvatarsResult
    }
    'swarm.saveLayout': {
      input: { layout: GlobalLayoutState }
      output: { ok: true; layout: GlobalLayoutState }
    }
    'swarm.openCanvas': {
      input: OpenCanvasInput | undefined
      output: OpenCanvasResult
    }
    'swarm.toggleSidebars': {
      input: ToggleSidebarsInput
      output: ToggleSidebarsResult
    }
    'swarm.focusTarget': {
      input: FocusActionInput
      output: FocusActionResult
    }
    'swarm.readChat': {
      input: ReadChatInput
      output: AgentChatHistoryResult
    }
    'swarm.readWorkerChat': {
      input: ReadWorkerChatInput
      output: WorkerChatHistoryResult
    }
    'swarm.sendChat': {
      input: SendChatInput
      output: SendChatResult
    }
    'swarm.sendWorkerMessage': {
      input: SendWorkerMessageInput
      output: SendChatResult
    }
    'swarm.readLocalImage': {
      input: ReadLocalImageInput
      output: ReadLocalImageResult
    }
    'swarm.readLocalImageChunk': {
      input: ReadLocalImageInput
      output: ReadLocalImageResult
    }
    'swarm.uploadChatAttachment': {
      input: UploadChatAttachmentInput
      output: UploadChatAttachmentResult
    }
    'swarm.stopSession': {
      input: StopSessionInput
      output: StopSessionResult
    }
    'swarm.answerNeedsYou': {
      input: AnswerNeedsYouInput
      output: SendChatResult
    }
    'swarm.previewEdgeHandshake': {
      input: EdgeHandshakePreviewInput
      output: EdgeHandshakePreviewResult
    }
    'swarm.confirmEdgeHandshake': {
      input: EdgeHandshakePreviewInput
      output: EdgeHandshakeConfirmResult
    }
    'swarm.triggerNativeUi': {
      input: NativeUiTriggerInput
      output: NativeUiTriggerResult
    }
    'swarm.listAgentsAndModels': {
      input: { environment?: string; agent?: string } | undefined
      output: AgentsAndModelsResult
    }
    'swarm.listRepos': {
      input: { environment?: string } | undefined
      output: ListReposResult
    }
    'swarm.createBotOffer': {
      input: CreateBotOfferInput
      output: CreateBotOfferResult
    }
    'swarm.createBotChat': {
      input: CreateBotChatInput
      output: CreateBotChatResult
    }
    'swarm.deleteBotChat': {
      input: DeleteBotChatInput
      output: DeleteBotChatResult
    }
    'swarm.updateBotConfig': {
      input: UpdateBotConfigInput
      output: { ok: boolean; message: string }
    }
    'swarm.readBotFiles': {
      input: { botPath: string | null; isLocal: boolean; soulFallback?: string | null }
      output: BotFilesResult
    }
    'swarm.saveBotFile': {
      input: SaveBotFileInput
      output: { ok: boolean; message: string }
    }
    'swarm.listBotTools': {
      input: { botName: string; environment: string }
      output: BotToolsResult
    }
    'swarm.mutateBotTool': {
      input: MutateBotToolInput
      output: { ok: boolean; message: string }
    }
  }

  interface PluginPanelEvents {
    'swarm.snapshot': SwarmSnapshot
    'swarm.layoutUpdated': GlobalLayoutState
    'swarm.settingsUpdated': SwarmSettings
  }
}
