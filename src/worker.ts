import * as fsp from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import {
  answerNeedsYouItem,
  buildBilateralEdgeMessages,
  createBotChat,
  createBotViaOfficialCli,
  deleteBotChat,
  deliverBilateralEdgeHandshake,
  getCachedComputerUseStatus,
  getPrewarmedAgentsSnapshot,
  getPrewarmedReposSnapshot,
  listAgentsAndModels,
  listBotMcpTools,
  listOrcaRepos,
  mutateBotMcpTool,
  prewarmCreateBotCaches,
  readAgentChatHistory,
  readBotSoulAndMemory,
  readLocalImage,
  readLocalImageChunk,
  readWorkerChatHistory,
  saveBotSoulOrMemory,
  sendAgentChatMessage,
  sendWorkerMessage,
  stopActiveSession,
  triggerNativeOrcaUi,
  updateBotModelConfig,
  uploadChatAttachment
} from './bot-ops.ts'
import { collectSwarmSnapshot, openBotChatInOrca } from './collector.ts'
import { createEmptyLayout, normalizeLayout } from './correlator.ts'
import './protocol.ts'
import type {
  FocusActionInput,
  FocusActionResult,
  OpenCanvasInput,
  OpenCanvasResult,
  ToggleSidebarsInput,
  ToggleSidebarsResult
} from './protocol.ts'
import type {
  GlobalLayoutState,
  HookSubagentObservation,
  LiveAgentStatusPatch,
  SwarmSettings,
  SwarmSnapshot,
  ThemeMode
} from './types.ts'

const STORAGE_LAYOUT_KEY = 'bots-swarm:global-layout:v1'
const CANVAS_DIR_NAME = '.bots-swarm'
const CANVAS_FILE_NAME = 'Bots-Swarm.botswarm'
const SUBAGENT_TOOL_NAMES = new Set([
  'invoke_subagent',
  'Agent',
  'Task',
  'spawn_agent',
  'dispatch_subagent'
])

let activeDisposables: Array<{ dispose(): void }> = []
let pollTimer: ReturnType<typeof setInterval> | null = null
let debounceRefreshTimer: ReturnType<typeof setTimeout> | null = null
let initialRefreshTimer: ReturnType<typeof setTimeout> | null = null
let workerDisposed = false
let disableAutoCollectForTest = false
let layoutDiskPathOverride: string | null = null

export function configureWorkerForTest(options: {
  disableAutoCollect?: boolean
  layoutDiskPath?: string | null
}): void {
  if (typeof options.disableAutoCollect === 'boolean') {
    disableAutoCollectForTest = options.disableAutoCollect
  }
  if (options.layoutDiskPath !== undefined) {
    layoutDiskPathOverride = options.layoutDiskPath
  }
}

function getGlobalLayoutDiskPath(): string {
  return layoutDiskPathOverride || path.join(os.homedir(), '.orca', 'bots-swarm', 'layout.json')
}

async function atomicWriteJsonFile(filePath: string, payload: unknown): Promise<void> {
  const dir = path.dirname(filePath)
  await fsp.mkdir(dir, { recursive: true })
  const tmpPath = `${filePath}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
  const text = `${JSON.stringify(payload, null, 2)}\n`
  await fsp.writeFile(tmpPath, text, 'utf8')
  try {
    await fsp.rename(tmpPath, filePath)
  } catch {
    await fsp.writeFile(filePath, text, 'utf8')
    await fsp.rm(tmpPath, { force: true }).catch(() => {})
  }
}

async function readLayoutFromDiskFile(filePath: string): Promise<GlobalLayoutState | null> {
  try {
    const raw = await fsp.readFile(filePath, 'utf8')
    if (!raw.trim()) return null
    return normalizeLayout(JSON.parse(raw))
  } catch {
    return null
  }
}

function pickFresherLayout(a: GlobalLayoutState | null, b: GlobalLayoutState | null): GlobalLayoutState {
  if (!a && !b) return createEmptyLayout()
  if (!a) return b!
  if (!b) return a
  const aPos = Object.keys(a.positions || {}).length
  const bPos = Object.keys(b.positions || {}).length
  if (aPos > 0 && bPos === 0) return a
  if (bPos > 0 && aPos === 0) return b
  return a.updatedAt >= b.updatedAt ? a : b
}

function toPlainJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function readSettingsDefaults(raw: Record<string, unknown>): SwarmSettings {
  const intervalRaw = Number(raw.refreshIntervalSec)
  const refreshIntervalSec =
    Number.isFinite(intervalRaw) && intervalRaw >= 3 && intervalRaw <= 60
      ? Math.round(intervalRaw)
      : 8
  const enableRemoteSshProbe =
    typeof raw.enableRemoteSshProbe === 'boolean' ? raw.enableRemoteSshProbe : true
  const themeRaw = raw.defaultThemeMode
  const defaultThemeMode: ThemeMode =
    themeRaw === 'light' || themeRaw === 'orca' || themeRaw === 'dark' ? themeRaw : 'orca'
  const showSettledWorkers =
    typeof raw.showSettledWorkers === 'boolean' ? raw.showSettledWorkers : false

  return {
    refreshIntervalSec,
    enableRemoteSshProbe,
    defaultThemeMode,
    showSettledWorkers
  }
}

function unquoteField(val: unknown): string {
  if (typeof val !== 'string') return ''
  const t = val.trim()
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    try {
      const parsed = JSON.parse(t)
      if (typeof parsed === 'string') return parsed
    } catch {
      return t.slice(1, -1)
    }
  }
  return t
}

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  workerDisposed = false
  const disposables: Array<{ dispose(): void }> = []
  const liveAgentPatches = new Map<string, LiveAgentStatusPatch>()
  const hookSubagents = new Map<string, HookSubagentObservation>()

  let currentSettings: SwarmSettings = readSettingsDefaults({})
  let currentLayout: GlobalLayoutState = createEmptyLayout()
  let latestSnapshot: SwarmSnapshot | null = null
  let latestAvatarMap: Record<string, string> = {}
  let latestMascotIds: string[] = []
  let refreshInFlight: Promise<SwarmSnapshot> | null = null
  let prewarmInFlight: Promise<void> | null = null
  let leftSidebarCollapsedBySwarm = false
  let lastCanvasWorkspaceId: string | null = null
  const knownCanvasFilePaths = new Set<string>()

  function triggerBackgroundPrewarm(envNames: readonly string[]): void {
    if (workerDisposed || disableAutoCollectForTest || prewarmInFlight) return
    const task = prewarmCreateBotCaches(envNames)
      .catch((err) => {
        orca.log(`background prewarm failed: ${String(err)}`)
      })
      .finally(() => {
        if (prewarmInFlight === task) prewarmInFlight = null
      })
    prewarmInFlight = task
  }

  async function loadSettings(): Promise<SwarmSettings> {
    try {
      const all = await orca.settings.get()
      currentSettings = readSettingsDefaults(
        all && typeof all === 'object' ? (all as Record<string, unknown>) : {}
      )
    } catch {
      currentSettings = readSettingsDefaults({})
    }
    return currentSettings
  }

  async function loadGlobalLayout(): Promise<GlobalLayoutState> {
    let storageLayout: GlobalLayoutState | null = null
    try {
      const stored = await orca.storage.get(STORAGE_LAYOUT_KEY)
      if (stored && typeof stored === 'object') {
        storageLayout = normalizeLayout(stored)
      }
    } catch {
      storageLayout = null
    }

    const diskLayout = await readLayoutFromDiskFile(getGlobalLayoutDiskPath())
    let best = pickFresherLayout(storageLayout, diskLayout)

    // Also inspect any already-known canvas .botswarm files on disk
    for (const canvasPath of knownCanvasFilePaths) {
      const fileLayout = await readLayoutFromDiskFile(canvasPath)
      best = pickFresherLayout(best, fileLayout)
    }

    currentLayout = best
    return currentLayout
  }

  async function persistGlobalLayout(next: GlobalLayoutState): Promise<GlobalLayoutState> {
    const incomingTs = typeof next?.updatedAt === 'number' && Number.isFinite(next.updatedAt) ? next.updatedAt : 0
    const stampedTs = Math.max(Date.now(), incomingTs, (currentLayout.updatedAt || 0) + 1)
    const normalized = toPlainJson(normalizeLayout({ ...next, updatedAt: stampedTs }))
    currentLayout = normalized

    const docPayload = {
      ...normalized,
      kind: 'orca-bots-swarm-canvas'
    }

    // 1. Persist to plugin storage:own
    await orca.storage.set(
      STORAGE_LAYOUT_KEY,
      normalized as unknown as Parameters<typeof orca.storage.set>[1]
    )

    // 2. Atomically persist to canonical host disk file + every opened .botswarm canvas file
    const diskTargets = new Set<string>([getGlobalLayoutDiskPath(), ...knownCanvasFilePaths])
    await Promise.all(
      Array.from(diskTargets).map((targetPath) =>
        atomicWriteJsonFile(targetPath, docPayload).catch((err) => {
          orca.log(`persistGlobalLayout disk write failed (${targetPath}): ${String(err)}`)
        })
      )
    )

    orca.panels.post('swarm.layoutUpdated', normalized)
    return normalized
  }

  async function updateStatusBar(snapshot: SwarmSnapshot): Promise<void> {
    const { totalBots, conversingBots, needsYouBots, activeWorkers } = snapshot.metrics
    let text = 'Bots Swarm'
    let tone: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' = 'accent'
    if (needsYouBots > 0) {
      text = `Bots Swarm · ${needsYouBots} 待拍板`
      tone = 'warning'
    } else if (conversingBots > 0 || activeWorkers > 0) {
      const activeCount = conversingBots + activeWorkers
      text = `Bots Swarm · ${activeCount} 活跃`
      tone = 'success'
    } else if (totalBots > 0) {
      text = `Bots Swarm · ${totalBots}`
      tone = 'neutral'
    }

    const tooltip = [
      `Bots Swarm 全景协作画布 (Cmd+Shift+B)`,
      `Bots: ${totalBots} · 对话中: ${conversingBots} · 待拍板: ${needsYouBots} · 活跃 Worker: ${activeWorkers}`
    ].join('\n')

    try {
      await orca.host.call('statusBar.update', {
        id: 'bots-swarm-status',
        text,
        tone,
        tooltip
      })
    } catch {
      // Status bar may not be available in headless test hosts
    }
  }

  async function refreshSnapshot(force = false): Promise<SwarmSnapshot> {
    if (refreshInFlight && !force) return refreshInFlight
    const task = (async () => {
      const { snapshot, avatarMap, mascotIds } = await collectSwarmSnapshot({
        settings: currentSettings,
        liveAgentPatches: Array.from(liveAgentPatches.values()),
        hookSubagents: Array.from(hookSubagents.values())
      })
      if (workerDisposed) return snapshot
      const cleanSnap = toPlainJson(snapshot)
      latestSnapshot = cleanSnap
      latestAvatarMap = { ...latestAvatarMap, ...avatarMap }
      if (mascotIds.length > 0) latestMascotIds = mascotIds
      // `cleanSnap` carries only lightweight avatarKey (zero base64 blobs), staying well under 30 KiB!
      orca.panels.post('swarm.snapshot', cleanSnap)
      await updateStatusBar(cleanSnap)
      // Non-blocking background prewarm of agents/models/repos/computerUse (5-min TTL)
      const reachableEnvs = cleanSnap.environments
        .filter((e) => e.reachable)
        .map((e) => (e.isLocal ? 'local' : e.name))
      triggerBackgroundPrewarm(reachableEnvs)
      return cleanSnap
    })()

    refreshInFlight = task
    try {
      return await task
    } finally {
      if (refreshInFlight === task) refreshInFlight = null
    }
  }

  function scheduleDebouncedRefresh(delayMs = 450): void {
    if (workerDisposed || disableAutoCollectForTest) return
    if (debounceRefreshTimer) clearTimeout(debounceRefreshTimer)
    debounceRefreshTimer = setTimeout(() => {
      debounceRefreshTimer = null
      if (workerDisposed || disableAutoCollectForTest) return
      void refreshSnapshot(true).catch((err) => {
        orca.log(`debounced refresh failed: ${String(err)}`)
      })
    }, delayMs)
  }

  async function toggleSidebars(input: ToggleSidebarsInput): Promise<ToggleSidebarsResult> {
    try {
      if (input.mode === 'sync-left-open') {
        leftSidebarCollapsedBySwarm = false
        return toPlainJson({
          ok: true,
          leftCollapsed: false,
          message: 'synced'
        })
      }
      if (input.mode === 'toggle-left') {
        await orca.host.call('commands.run', { action: 'sidebar.left.toggle' })
        leftSidebarCollapsedBySwarm = !leftSidebarCollapsedBySwarm
        return toPlainJson({
          ok: true,
          leftCollapsed: leftSidebarCollapsedBySwarm,
          message: leftSidebarCollapsedBySwarm ? '已收起左侧边栏' : '已展开左侧边栏'
        })
      }
      if (input.mode === 'toggle-right') {
        await orca.host.call('commands.run', { action: 'sidebar.right.toggle' })
        return toPlainJson({
          ok: true,
          leftCollapsed: leftSidebarCollapsedBySwarm,
          message: '已切换右侧边栏'
        })
      }
      if (input.mode === 'fullscreen') {
        if (!leftSidebarCollapsedBySwarm) {
          await orca.host.call('commands.run', { action: 'sidebar.left.toggle' })
          leftSidebarCollapsedBySwarm = true
        }
        return toPlainJson({
          ok: true,
          leftCollapsed: leftSidebarCollapsedBySwarm,
          message: '已进入全屏画布模式'
        })
      }
      // restore
      if (leftSidebarCollapsedBySwarm) {
        await orca.host.call('commands.run', { action: 'sidebar.left.toggle' })
        leftSidebarCollapsedBySwarm = false
      }
      return toPlainJson({
        ok: true,
        leftCollapsed: leftSidebarCollapsedBySwarm,
        message: '已恢复侧边栏'
      })
    } catch (err) {
      return toPlainJson({
        ok: false,
        leftCollapsed: leftSidebarCollapsedBySwarm,
        message: err instanceof Error ? err.message : String(err)
      })
    }
  }

  async function openCanvasEditor(options?: OpenCanvasInput): Promise<OpenCanvasResult> {
    try {
      const [ctx, listRes] = await Promise.all([
        orca.host.call('workspace.readContext').catch(() => null),
        orca.host.call('workspace.list')
      ])
      const workspaces = listRes.workspaces ?? []
      const focusedWs = ctx?.workspaceId
        ? workspaces.find((w) => w.id === ctx.workspaceId)
        : undefined
      const targetWs =
        (focusedWs && (focusedWs.hostId === 'local' || focusedWs.hostId === null)
          ? focusedWs
          : undefined) ??
        workspaces.find((w) => w.hostId === 'local' || w.hostId === null) ??
        focusedWs

      if (!targetWs) {
        return toPlainJson({
          ok: false,
          message: '当前没有打开的本地工作区，请先打开一个项目工作区或通过标签栏 + 新建 Bots Swarm Canvas。'
        })
      }

      const relPath = `${CANVAS_DIR_NAME}/${CANVAS_FILE_NAME}`
      if (targetWs.hostId === 'local' || targetWs.hostId === null) {
        const dirPath = path.join(targetWs.path, CANVAS_DIR_NAME)
        await fsp.mkdir(dirPath, { recursive: true })
        await fsp.writeFile(path.join(dirPath, '.gitignore'), '*\n', 'utf8')
        const canvasFilePath = path.join(dirPath, CANVAS_FILE_NAME)
        knownCanvasFilePaths.add(canvasFilePath)
        // If an existing .botswarm file on disk has newer saved coordinates than currentLayout, preserve it!
        const existingOnDisk = await readLayoutFromDiskFile(canvasFilePath)
        if (existingOnDisk) {
          currentLayout = pickFresherLayout(currentLayout, existingOnDisk)
        }
        const docPayload = {
          ...currentLayout,
          kind: 'orca-bots-swarm-canvas',
          updatedAt: currentLayout.updatedAt || Date.now()
        }
        await atomicWriteJsonFile(canvasFilePath, docPayload)
      }

      // If currently viewing a different workspace (e.g. a remote Bot chat), focus the host workspace first
      if (ctx?.workspaceId !== targetWs.id) {
        await orca.host.call('workspace.open', { workspaceId: targetWs.id }).catch(() => {})
      }

      try {
        await orca.host.call('editor.open', {
          workspaceId: targetWs.id,
          path: relPath
        })
      } catch {
        await orca.host.call('editor.open', {
          workspaceId: targetWs.id,
          path: path.join(targetWs.path, CANVAS_DIR_NAME, CANVAS_FILE_NAME)
        })
      }

      lastCanvasWorkspaceId = targetWs.id

      // Expand into true full-window canvas by collapsing sidebars
      const wantFullscreen = options?.fullscreen !== false
      if (options?.fromRightSidebar) {
        await orca.host.call('commands.run', { action: 'sidebar.right.toggle' }).catch(() => {})
      }
      if (wantFullscreen && !leftSidebarCollapsedBySwarm) {
        await orca.host
          .call('commands.run', { action: 'sidebar.left.toggle' })
          .then(() => {
            leftSidebarCollapsedBySwarm = true
          })
          .catch(() => {})
      }

      return toPlainJson({
        ok: true,
        workspaceId: targetWs.id,
        path: relPath,
        fullscreen: leftSidebarCollapsedBySwarm,
        message: `Opened Bots Swarm fullscreen canvas in ${targetWs.name}`
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      orca.log(`openCanvas failed: ${msg}`)
      return toPlainJson({ ok: false, message: `无法打开全屏画布：${msg}` })
    }
  }

  async function focusTarget(input: FocusActionInput): Promise<FocusActionResult> {
    try {
      if (input.kind === 'bot-chat' && input.botName && input.chatId) {
        return await openBotChatInOrca({
          botName: input.botName,
          chatId: input.chatId,
          environment: input.environment
        })
      }
      if (input.kind === 'terminal' && input.terminalId) {
        const res = await orca.host.call('terminal.focus', { terminalId: input.terminalId })
        return {
          ok: res.focused,
          message: res.focused ? '已聚焦对应终端' : '未能聚焦终端'
        }
      }
      if (input.kind === 'workspace' && input.workspaceId) {
        await orca.host.call('workspace.open', { workspaceId: input.workspaceId })
        return { ok: true, message: '已在 Orca 中打开对应工作区' }
      }
      return { ok: false, message: '缺少目标定位参数' }
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) }
    }
  }

  function restartPollLoop(): void {
    if (pollTimer) clearInterval(pollTimer)
    const ms = Math.max(3000, currentSettings.refreshIntervalSec * 1000)
    pollTimer = setInterval(() => {
      void refreshSnapshot(false).catch((err) => {
        orca.log(`periodic refresh failed: ${String(err)}`)
      })
    }, ms)
  }

  // Load initial state
  await Promise.all([loadSettings(), loadGlobalLayout()])

  // Register Commands
  disposables.push(
    orca.commands.register('bots-swarm.openCanvas', async () => {
      const res = await openCanvasEditor()
      return res.message
    }),
    orca.commands.register('bots-swarm.refresh', async () => {
      const snap = await refreshSnapshot(true)
      return `Bots Swarm refreshed: ${snap.metrics.totalBots} bots, ${snap.metrics.activeWorkers} active workers`
    })
  )

  // Register Panel & Editor RPC handlers (all outputs normalized via toPlainJson to satisfy Orca's strict JSON IPC)
  disposables.push(
    orca.panels.handle('swarm.getBootstrap', async (input) => {
      const snapshot =
        latestSnapshot && !input?.forceRefresh ? latestSnapshot : await refreshSnapshot(true)
      const computerUse = getCachedComputerUseStatus()
      const reachableEnvs = snapshot.environments
        .filter((e) => e.reachable)
        .map((e) => (e.isLocal ? 'local' : e.name))
      triggerBackgroundPrewarm(reachableEnvs)

      // Only include the deduplicated avatars actually referenced by the current bots (plus 1 default mascot)
      const usedAvatars: Record<string, string> = {}
      for (const bot of snapshot.bots) {
        if (bot.avatarKey && latestAvatarMap[bot.avatarKey]) {
          usedAvatars[bot.avatarKey] = latestAvatarMap[bot.avatarKey]
        }
      }
      if (latestMascotIds.length > 0) {
        const defMascot = latestMascotIds.find((k) => k === 'mascot:O1') || latestMascotIds[0]
        if (defMascot && latestAvatarMap[defMascot]) {
          usedAvatars[defMascot] = latestAvatarMap[defMascot]
        }
      }
      return toPlainJson({
        snapshot,
        layout: currentLayout,
        settings: currentSettings,
        computerUse,
        avatars: usedAvatars,
        mascotIds: latestMascotIds,
        prewarmedAgents: getPrewarmedAgentsSnapshot(),
        prewarmedRepos: getPrewarmedReposSnapshot()
      })
    }),
    orca.panels.handle('swarm.refresh', async () => {
      return toPlainJson(await refreshSnapshot(true))
    }),
    orca.panels.handle('swarm.getAvatars', async (input) => {
      const reqKeys = input?.keys
      if (Array.isArray(reqKeys) && reqKeys.length > 0) {
        const subset: Record<string, string> = {}
        for (const k of reqKeys) {
          if (typeof k === 'string' && latestAvatarMap[k]) {
            subset[k] = latestAvatarMap[k]
          }
        }
        return toPlainJson({ avatars: subset })
      }
      return toPlainJson({ avatars: latestAvatarMap })
    }),
    orca.panels.handle('swarm.saveLayout', async (input) => {
      const saved = await persistGlobalLayout(input.layout)
      return toPlainJson({ ok: true as const, layout: saved })
    }),
    orca.panels.handle('swarm.openCanvas', async (input) => {
      return await openCanvasEditor(input)
    }),
    orca.panels.handle('swarm.toggleSidebars', async (input) => {
      return await toggleSidebars(input)
    }),
    orca.panels.handle('swarm.focusTarget', async (input) => {
      return toPlainJson(await focusTarget(input))
    }),
    orca.panels.handle('swarm.readChat', async (input) => {
      let stateStartedAt = input.stateStartedAt ?? null
      if (!stateStartedAt && input.chatId) {
        for (const patch of liveAgentPatches.values()) {
          if (patch.sessionId === input.chatId && patch.receivedAt) {
            stateStartedAt = patch.receivedAt
            break
          }
        }
      }
      return toPlainJson(await readAgentChatHistory({ ...input, stateStartedAt }))
    }),
    orca.panels.handle('swarm.readWorkerChat', async (input) => {
      return toPlainJson(await readWorkerChatHistory(input))
    }),
    orca.panels.handle('swarm.sendChat', async (input) => {
      const res = await sendAgentChatMessage(input)
      if (res.ok) scheduleDebouncedRefresh(600)
      return toPlainJson(res)
    }),
    orca.panels.handle('swarm.sendWorkerMessage', async (input) => {
      const res = await sendWorkerMessage(input)
      if (res.ok) scheduleDebouncedRefresh(600)
      return toPlainJson(res)
    }),
    orca.panels.handle('swarm.answerNeedsYou', async (input) => {
      const res = await answerNeedsYouItem(input)
      if (res.ok) scheduleDebouncedRefresh(500)
      return toPlainJson(res)
    }),
    orca.panels.handle('swarm.previewEdgeHandshake', async (input) => {
      return toPlainJson(buildBilateralEdgeMessages(input))
    }),
    orca.panels.handle('swarm.confirmEdgeHandshake', async (input) => {
      const outcome = await deliverBilateralEdgeHandshake(input)
      const updatedEdges = currentLayout.manualEdges.map((edge) => {
        if (edge.id !== input.edgeId) return edge
        return {
          ...edge,
          label: input.label || edge.label,
          description: input.description,
          relation: input.relation,
          synced: outcome.ok,
          syncedAt: outcome.syncedAt,
          syncStatus: outcome.ok
            ? ('synced' as const)
            : outcome.partial
              ? ('partial' as const)
              : ('failed' as const),
          lastSyncSummary: outcome.summary
        }
      })
      await persistGlobalLayout({ ...currentLayout, manualEdges: updatedEdges })
      scheduleDebouncedRefresh(700)
      return toPlainJson(outcome)
    }),
    orca.panels.handle('swarm.triggerNativeUi', async (input) => {
      return toPlainJson(await triggerNativeOrcaUi(input))
    }),
    orca.panels.handle('swarm.listAgentsAndModels', async (input) => {
      return toPlainJson(await listAgentsAndModels(input))
    }),
    orca.panels.handle('swarm.listRepos', async (input) => {
      return toPlainJson(await listOrcaRepos(input))
    }),
    orca.panels.handle('swarm.createBotOffer', async (input) => {
      const res = await createBotViaOfficialCli(input)
      if (res.ok) scheduleDebouncedRefresh(1200)
      return toPlainJson(res)
    }),
    orca.panels.handle('swarm.createBotChat', async (input) => {
      const res = await createBotChat(input)
      if (res.ok) scheduleDebouncedRefresh(500)
      return toPlainJson(res)
    }),
    orca.panels.handle('swarm.deleteBotChat', async (input) => {
      const res = await deleteBotChat(input)
      if (res.deleted) scheduleDebouncedRefresh(700)
      return toPlainJson(res)
    }),
    orca.panels.handle('swarm.updateBotConfig', async (input) => {
      const res = await updateBotModelConfig(input)
      if (res.ok) scheduleDebouncedRefresh(800)
      return toPlainJson(res)
    }),
    orca.panels.handle('swarm.readBotFiles', async (input) => {
      return toPlainJson(await readBotSoulAndMemory(input))
    }),
    orca.panels.handle('swarm.saveBotFile', async (input) => {
      const res = await saveBotSoulOrMemory(input)
      if (res.ok) scheduleDebouncedRefresh(600)
      return toPlainJson(res)
    }),
    orca.panels.handle('swarm.listBotTools', async (input) => {
      return toPlainJson(await listBotMcpTools(input))
    }),
    orca.panels.handle('swarm.mutateBotTool', async (input) => {
      return toPlainJson(await mutateBotMcpTool(input))
    }),
    orca.panels.handle('swarm.readLocalImage', async (input) => {
      return toPlainJson(await readLocalImage(input))
    }),
    orca.panels.handle('swarm.readLocalImageChunk', async (input) => {
      return toPlainJson(await readLocalImageChunk(input))
    }),
    orca.panels.handle('swarm.uploadChatAttachment', async (input) => {
      return toPlainJson(await uploadChatAttachment(input))
    }),
    orca.panels.handle('swarm.stopSession', async (input) => {
      const res = await stopActiveSession(input)
      if (res.ok) scheduleDebouncedRefresh(600)
      return toPlainJson(res)
    })
  )

  // Real-time Orca Events
  disposables.push(
    orca.events.on('agent.status.changed', (ev) => {
      liveAgentPatches.set(ev.paneKey, {
        workspaceId: ev.workspaceId,
        workspaceListId: ev.workspaceListId,
        paneKey: ev.paneKey,
        terminalId: ev.terminalId,
        title: ev.title,
        state: ev.state,
        receivedAt: ev.receivedAt || Date.now(),
        sessionId: ev.sessionId
      })
      scheduleDebouncedRefresh(300)
    }),
    orca.events.on('workspace.created', () => {
      scheduleDebouncedRefresh(500)
    }),
    orca.events.on('workspace.removed', () => {
      scheduleDebouncedRefresh(500)
    }),
    orca.events.on('workspace.changed', (ev) => {
      const evWs = (ev as { workspaceId?: string } | undefined)?.workspaceId
      if (lastCanvasWorkspaceId && evWs && evWs !== lastCanvasWorkspaceId) {
        leftSidebarCollapsedBySwarm = false
      }
      scheduleDebouncedRefresh(600)
    })
  )

  // Observe-Only Hooks for real-time Tier-3 Subagent capture (never blocks or denies!)
  disposables.push(
    orca.hooks.on('agent.tool.before', (ev) => {
      if (!SUBAGENT_TOOL_NAMES.has(ev.tool)) return
      const inputObj =
        ev.input && typeof ev.input === 'object' ? (ev.input as Record<string, unknown>) : {}
      const key = ev.callId || `${ev.workspaceId ?? 'ws'}:${ev.terminalId ?? 't'}:${Date.now()}`
      const role =
        unquoteField(inputObj.Role ?? inputObj.role ?? inputObj.description ?? inputObj.TypeName) ||
        'Subagent'
      const typeName =
        unquoteField(inputObj.TypeName ?? inputObj.subagent_type ?? inputObj.type) || 'subagent'
      const modelRaw = unquoteField(inputObj.Model ?? inputObj.model)
      const prompt = unquoteField(inputObj.Prompt ?? inputObj.prompt).slice(0, 180) || null
      const now = Date.now()

      hookSubagents.set(key, {
        id: `sub:hook:${key}`,
        callId: ev.callId ?? null,
        workspaceId: ev.workspaceId,
        terminalId: ev.terminalId ?? null,
        parentAgent: ev.agent,
        tool: ev.tool,
        role: role.slice(0, 44),
        typeName: typeName.slice(0, 32),
        model: modelRaw && modelRaw !== 'inherit' ? modelRaw : null,
        promptExcerpt: prompt,
        status: 'working',
        startedAt: now,
        updatedAt: now
      })
      // Keep bounded ring buffer (max 80 observations)
      if (hookSubagents.size > 80) {
        const oldest = hookSubagents.keys().next().value
        if (oldest) hookSubagents.delete(oldest)
      }
      scheduleDebouncedRefresh(350)
    }),
    orca.hooks.on('agent.tool.after', (ev) => {
      if (!SUBAGENT_TOOL_NAMES.has(ev.tool)) return
      if (ev.callId && hookSubagents.has(ev.callId)) {
        const existing = hookSubagents.get(ev.callId)!
        existing.status = 'done'
        existing.updatedAt = Date.now()
        scheduleDebouncedRefresh(400)
      }
    })
  )

  // Watch settings & storage changes across surfaces
  disposables.push(
    orca.settings.onDidChange(async () => {
      await loadSettings()
      restartPollLoop()
      orca.panels.post('swarm.settingsUpdated', currentSettings)
    }),
    orca.storage.onDidChange(async ({ key }) => {
      if (key === STORAGE_LAYOUT_KEY) {
        await loadGlobalLayout()
        orca.panels.post('swarm.layoutUpdated', currentLayout)
      }
    })
  )

  activeDisposables = disposables
  if (!disableAutoCollectForTest) {
    restartPollLoop()

    // Initial non-blocking snapshot collection + cache prewarm (cancellable on quick deactivate)
    if (initialRefreshTimer) clearTimeout(initialRefreshTimer)
    initialRefreshTimer = setTimeout(() => {
      initialRefreshTimer = null
      if (workerDisposed) return
      triggerBackgroundPrewarm(['local'])
      void refreshSnapshot(true).catch((err) => {
        orca.log(`initial snapshot failed: ${String(err)}`)
      })
    }, 80)
  }
}

export async function deactivate(): Promise<void> {
  workerDisposed = true
  if (initialRefreshTimer) {
    clearTimeout(initialRefreshTimer)
    initialRefreshTimer = null
  }
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  if (debounceRefreshTimer) {
    clearTimeout(debounceRefreshTimer)
    debounceRefreshTimer = null
  }
  for (const d of activeDisposables) {
    try {
      d.dispose()
    } catch {
      // Ignore cleanup errors
    }
  }
  activeDisposables = []
}
