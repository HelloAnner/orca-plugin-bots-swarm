import { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import * as fsp from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { openBotChatInOrca, runOrcaJson } from './collector.ts'
import type {
  AgentModelOption,
  AgentsAndModelsResult,
  AnswerNeedsYouInput,
  BotFilesResult,
  BotToolsResult,
  ComputerUseStatus,
  CreateBotChatInput,
  CreateBotChatResult,
  CreateBotOfferInput,
  CreateBotOfferResult,
  DeleteBotChatInput,
  DeleteBotChatResult,
  EdgeHandshakeConfirmResult,
  EdgeHandshakePreviewInput,
  EdgeHandshakePreviewResult,
  HandshakeMessagePreview,
  InstalledAgentOption,
  ListReposResult,
  MutateBotToolInput,
  NativeUiTriggerInput,
  NativeUiTriggerResult,
  ReadChatInput,
  ReadLocalImageInput,
  ReadLocalImageResult,
  ReadWorkerChatInput,
  RepoEntry,
  SaveBotFileInput,
  SendChatInput,
  SendChatResult,
  SendWorkerMessageInput,
  StopSessionInput,
  StopSessionResult,
  UpdateBotConfigInput,
  UploadChatAttachmentInput,
  UploadChatAttachmentResult
} from './protocol.ts'
import type {
  AgentChatHistoryResult,
  ChatTranscriptEntry,
  EdgeRelationKind,
  LiveToolStats,
  WorkerChatHistoryResult
} from './types.ts'

export type OrcaCliRunner = <T>(
  args: readonly string[],
  timeoutMs?: number
) => Promise<{ ok: true; data: T } | { ok: false; error: string }>

const SAFE_SELECTOR_RE = /^[a-zA-Z0-9._:@-]+$/
const SAFE_AGENT_ID_RE = /^[a-zA-Z0-9._-]+$/
const SAFE_EFFORT_RE = /^[a-zA-Z0-9._-]+$/
const SAFE_TEMPLATE_ID_RE = /^[a-z0-9-]+$/
const CACHE_TTL_MS = 5 * 60 * 1000

const RELATION_ZH: Record<EdgeRelationKind, string> = {
  dispatch: '任务派发 (Dispatch)',
  handoff: '协作交接 (Handoff)',
  review: '代码/产出审查 (Review)',
  question: '提问咨询 (Question)',
  sync: '信息同步 (Sync)'
}

function shellQuotePreview(arg: string): string {
  if (/^[a-zA-Z0-9._:/@-]+$/.test(arg)) return arg
  return JSON.stringify(arg)
}

export function buildInvocationExample(
  source: EdgeHandshakePreviewInput['source'],
  target: EdgeHandshakePreviewInput['target'],
  relation: EdgeRelationKind
): string {
  const sendType = relation === 'question' || relation === 'review' ? 'question' : 'handoff'
  const parts = ['orca orchestration send']
  if (target.environment !== source.environment) {
    if (!target.isLocal && SAFE_SELECTOR_RE.test(target.environment)) {
      parts.push(`--on ${target.environment}`)
    } else if (target.isLocal && !source.isLocal && SAFE_SELECTOR_RE.test(target.host)) {
      parts.push(`--on-client ${target.host}`)
    }
  }
  parts.push(`--to ${JSON.stringify(`bot:${target.name}`)}`)
  parts.push(`--type ${sendType}`)
  parts.push(`--subject "<任务或问题主题>"`)
  parts.push(`--body "<具体需求、上下文与期望产出>"`)
  return parts.join(' ')
}

export function buildBilateralEdgeMessages(
  input: EdgeHandshakePreviewInput
): EdgeHandshakePreviewResult {
  const relZh = RELATION_ZH[input.relation] || input.relation
  const desc = (input.description || input.label || relZh).trim()
  const sendType: 'handoff' | 'question' =
    input.relation === 'question' || input.relation === 'review' ? 'question' : 'handoff'

  const invokeExample = buildInvocationExample(input.source, input.target, input.relation)
  const callerOn = !input.source.isLocal && SAFE_SELECTOR_RE.test(input.source.environment)
    ? input.source.environment
    : null
  const calleeOn = !input.target.isLocal && SAFE_SELECTOR_RE.test(input.target.environment)
    ? input.target.environment
    : null

  const callerSubject = `[Bots Swarm 建联] 已建立至 ${input.target.name} 的协作连线`
  const callerBody = [
    `主人在 Bots Swarm 白板中为你建立了面向「${input.target.name}」（主机：${input.target.host}）的正式协作关系：`,
    `- 协作类型：${relZh}`,
    `- 触发条件与协作说明：${desc}`,
    `- 推荐调用方式：`,
    `  ${invokeExample}`,
    ``,
    `请将该协作约定记录到你的长期记忆（MEMORY.md），后续命中上述场景时主动通过 Orca 协作消息调用对方并等待回传。`
  ].join('\n')

  const calleeSubject = `[Bots Swarm 建联] ${input.source.name} 已将你设为协作被调用方`
  const calleeBody = [
    `主人在 Bots Swarm 白板中将你设为「${input.source.name}」（主机：${input.source.host}）的协作被调用方：`,
    `- 协作类型：${relZh}`,
    `- 协作职责与触发场景：${desc}`,
    ``,
    `后续当你收到来自「${input.source.name}」的 question / handoff 协作请求时，请按自身职责认真处理，并通过 \`orca orchestration reply --id <message_id> --body "<结果>"\` 及时回传结果。建议将此关系记录到你的长期记忆（MEMORY.md）。`
  ].join('\n')

  const makeArgs = (botName: string, onServer: string | null, subject: string, body: string): string[] => {
    const args = ['orchestration', 'send']
    if (onServer) {
      args.push('--on', onServer)
    }
    args.push('--to', `bot:${botName}`, '--type', 'handoff', '--subject', subject, '--body', body)
    return args
  }

  const callerArgs = makeArgs(input.source.name, callerOn, callerSubject, callerBody)
  const calleeArgs = makeArgs(input.target.name, calleeOn, calleeSubject, calleeBody)

  const caller: HandshakeMessagePreview = {
    side: 'caller',
    botName: input.source.name,
    host: input.source.host,
    environment: input.source.environment,
    onServer: callerOn,
    sendType: 'handoff',
    subject: callerSubject,
    body: callerBody,
    cliArgs: callerArgs,
    cliPreview: `orca ${callerArgs.map(shellQuotePreview).join(' ')}`
  }

  const callee: HandshakeMessagePreview = {
    side: 'callee',
    botName: input.target.name,
    host: input.target.host,
    environment: input.target.environment,
    onServer: calleeOn,
    sendType: 'handoff',
    subject: calleeSubject,
    body: calleeBody,
    cliArgs: calleeArgs,
    cliPreview: `orca ${calleeArgs.map(shellQuotePreview).join(' ')}`
  }

  return { ok: true, caller, callee }
}

export async function deliverBilateralEdgeHandshake(
  input: EdgeHandshakePreviewInput,
  runner: OrcaCliRunner = runOrcaJson
): Promise<EdgeHandshakeConfirmResult> {
  const preview = buildBilateralEdgeMessages(input)
  const syncedAt = Date.now()

  const [callerRes, calleeRes] = await Promise.all([
    runner<unknown>(preview.caller.cliArgs, 12_000),
    runner<unknown>(preview.callee.cliArgs, 12_000)
  ])

  const callerOutcome = callerRes.ok
    ? { side: 'caller' as const, botName: input.source.name, ok: true }
    : { side: 'caller' as const, botName: input.source.name, ok: false, error: callerRes.error }

  const calleeOutcome = calleeRes.ok
    ? { side: 'callee' as const, botName: input.target.name, ok: true }
    : { side: 'callee' as const, botName: input.target.name, ok: false, error: calleeRes.error }

  const bothOk = callerOutcome.ok && calleeOutcome.ok
  const partial = !bothOk && (callerOutcome.ok || calleeOutcome.ok)

  const summary = bothOk
    ? `已向 ${input.source.name} 与 ${input.target.name} 双方发送建联通知`
    : partial
      ? `部分送达：${callerOutcome.ok ? input.source.name + ' 成功' : input.source.name + ' 失败'} / ${calleeOutcome.ok ? input.target.name + ' 成功' : input.target.name + ' 失败'}`
      : `双端发送失败：${callerOutcome.error || calleeOutcome.error || '未知错误'}`

  return {
    ok: bothOk,
    partial,
    syncedAt,
    caller: callerOutcome,
    callee: calleeOutcome,
    summary
  }
}

let cachedComputerStatus: { value: ComputerUseStatus; expiresAt: number } | null = null
const cachedAgentsAndModels = new Map<string, { value: AgentsAndModelsResult; expiresAt: number }>()
const cachedReposByEnv = new Map<string, { value: ListReposResult; expiresAt: number }>()

export function resetComputerUseCache(): void {
  cachedComputerStatus = null
}

export function resetAllOpsCaches(): void {
  cachedComputerStatus = null
  cachedAgentsAndModels.clear()
  cachedReposByEnv.clear()
}

export function getCachedComputerUseStatus(): ComputerUseStatus {
  const now = Date.now()
  if (cachedComputerStatus && cachedComputerStatus.expiresAt > now) {
    return cachedComputerStatus.value
  }
  return { available: false, hasPermission: false, provider: null, reason: null }
}

export function getPrewarmedAgentsSnapshot(): Record<string, AgentsAndModelsResult> {
  const now = Date.now()
  const out: Record<string, AgentsAndModelsResult> = {}
  for (const [key, entry] of cachedAgentsAndModels.entries()) {
    if (entry.expiresAt <= now) continue
    if (key.endsWith('::__default__')) {
      const env = key.slice(0, -'::__default__'.length)
      out[env] = entry.value
    }
  }
  return out
}

export function getPrewarmedReposSnapshot(): Record<string, RepoEntry[]> {
  const now = Date.now()
  const out: Record<string, RepoEntry[]> = {}
  for (const [env, entry] of cachedReposByEnv.entries()) {
    if (entry.expiresAt <= now) continue
    out[env] = entry.value.repos
  }
  return out
}

export async function checkComputerUseStatus(
  runner: OrcaCliRunner = runOrcaJson,
  force = false
): Promise<ComputerUseStatus> {
  const now = Date.now()
  if (!force && cachedComputerStatus && cachedComputerStatus.expiresAt > now) {
    return cachedComputerStatus.value
  }

  const cap = await runner<{ provider?: string; supports?: unknown }>(['computer', 'capabilities'], 4000)
  if (!cap.ok) {
    const val: ComputerUseStatus = {
      available: false,
      hasPermission: false,
      provider: null,
      reason: cap.error ?? null
    }
    cachedComputerStatus = { value: val, expiresAt: now + CACHE_TTL_MS }
    return val
  }

  const wins = await runner<{ windows?: unknown[] }>(
    ['computer', 'list-windows', '--app', 'Orca'],
    4000
  )
  const val: ComputerUseStatus = {
    available: true,
    hasPermission: wins.ok,
    provider: cap.data.provider ?? 'orca-computer-use',
    reason: wins.ok ? null : wins.error ?? null
  }
  cachedComputerStatus = { value: val, expiresAt: now + CACHE_TTL_MS }
  return val
}

function findElementIndexInAppState(data: unknown, needles: readonly string[]): number | null {
  const lowerNeedles = needles.map((n) => n.toLowerCase())

  const checkObj = (obj: Record<string, unknown>): number | null => {
    const idx =
      typeof obj.index === 'number'
        ? obj.index
        : typeof obj.elementIndex === 'number'
          ? obj.elementIndex
          : null
    const text = [obj.title, obj.label, obj.description, obj.name, obj.text, obj.value]
      .filter((x): x is string => typeof x === 'string')
      .join(' ')
      .toLowerCase()
    if (idx != null && text && lowerNeedles.some((n) => text.includes(n))) {
      return idx
    }
    return null
  }

  const walk = (node: unknown): number | null => {
    if (!node) return null
    if (Array.isArray(node)) {
      for (const item of node) {
        const hit = walk(item)
        if (hit != null) return hit
      }
      return null
    }
    if (typeof node === 'object') {
      const obj = node as Record<string, unknown>
      const direct = checkObj(obj)
      if (direct != null) return direct
      for (const val of Object.values(obj)) {
        if ((typeof val === 'object' && val !== null) || typeof val === 'string') {
          const hit = walk(val)
          if (hit != null) return hit
        }
      }
    }
    if (typeof node === 'string') {
      // Compact accessibility tree text lines like `[42] button "New Bot"`
      for (const line of node.split(/\r?\n/)) {
        const low = line.toLowerCase()
        if (lowerNeedles.some((n) => low.includes(n))) {
          const m = line.match(/\[(\d+)\]/)
          if (m) return Number(m[1])
        }
      }
    }
    return null
  }

  return walk(data)
}

export async function triggerNativeOrcaUi(
  input: NativeUiTriggerInput,
  runner: OrcaCliRunner = runOrcaJson
): Promise<NativeUiTriggerResult> {
  if (input.action === 'open-permissions') {
    const res = await runner<unknown>(['computer', 'permissions'], 6000)
    resetComputerUseCache()
    return {
      ok: res.ok,
      usedNative: res.ok,
      message: res.ok
        ? '已打开 Orca Computer Use 辅助功能授权设置'
        : `无法打开授权面板：${res.error}`
    }
  }

  const status = await checkComputerUseStatus(runner, true)
  if (!status.available || !status.hasPermission) {
    // Graceful fallback for bot-settings: at least jump to the bot chat in Orca
    if (input.action === 'bot-settings' && input.botName && input.chatId) {
      const opened = await openBotChatInOrca({
        botName: input.botName,
        chatId: input.chatId,
        environment: input.environment
      })
      return {
        ok: opened.ok,
        usedNative: false,
        fallbackRecommended: true,
        needsPermission: status.available && !status.hasPermission,
        message: opened.ok
          ? `未开启桌面辅助权限，已在 Orca 中为你定位到「${input.botName}」会话页（可在顶部直接进入原生设置）`
          : `桌面辅助不可用（${status.reason || '未授权'}），请改用画布内同构表单或先开启辅助权限`
      }
    }
    return {
      ok: false,
      usedNative: false,
      fallbackRecommended: true,
      needsPermission: status.available && !status.hasPermission,
      message: status.available
        ? '尚未授予 Orca Computer Use 辅助功能权限，已自动切换为同构官方 CLI 通道'
        : `当前环境不支持 Orca Computer Use（${status.reason || '无桌面辅助 provider'}），已自动切换为同构官方 CLI 通道`
    }
  }

  if (input.action === 'create-bot') {
    for (const query of ['New Bot', 'New bot', 'Create Bot', 'Create bot']) {
      const state = await runner<unknown>(
        ['computer', 'get-app-state', '--app', 'Orca', '--query', query, '--no-screenshot'],
        6000
      )
      if (!state.ok) continue
      const elemIdx = findElementIndexInAppState(state.data, [query])
      if (elemIdx != null) {
        const clicked = await runner<unknown>(
          [
            'computer',
            'click',
            '--app',
            'Orca',
            '--element-index',
            String(elemIdx),
            '--no-screenshot'
          ],
          5000
        )
        if (clicked.ok) {
          return {
            ok: true,
            usedNative: true,
            message: '已通过 Orca 原生界面打开「New Bot」弹窗'
          }
        }
      }
    }
    return {
      ok: false,
      usedNative: false,
      fallbackRecommended: true,
      message: '未在当前 Orca 窗口定位到原生 New Bot 按钮，已切换为同构新建 Bot 弹窗'
    }
  }

  if (input.action === 'bot-settings' || input.action === 'delete-bot') {
    if (input.botName && input.chatId) {
      await openBotChatInOrca({
        botName: input.botName,
        chatId: input.chatId,
        environment: input.environment
      })
    }

    const queries =
      input.action === 'delete-bot'
        ? [`Delete ${input.botName ?? ''}`.trim(), 'Delete Bot', 'Delete bot', 'Bot Settings', 'Settings']
        : ['Bot Settings', 'Edit Bot', 'Settings']

    for (const query of queries) {
      const state = await runner<unknown>(
        ['computer', 'get-app-state', '--app', 'Orca', '--query', query, '--no-screenshot'],
        6000
      )
      if (!state.ok) continue
      const elemIdx = findElementIndexInAppState(state.data, [query])
      if (elemIdx != null) {
        const clicked = await runner<unknown>(
          [
            'computer',
            'click',
            '--app',
            'Orca',
            '--element-index',
            String(elemIdx),
            '--no-screenshot'
          ],
          5000
        )
        if (clicked.ok) {
          return {
            ok: true,
            usedNative: true,
            message:
              input.action === 'delete-bot'
                ? `已打开 Orca 原生确认入口，请在原生弹窗中确认删除「${input.botName ?? 'Bot'}」`
                : `已通过 Orca 原生界面打开「${input.botName ?? 'Bot'}」设置`
          }
        }
      }
    }

    return {
      ok: false,
      usedNative: false,
      fallbackRecommended: true,
      message:
        input.action === 'delete-bot'
          ? `已定位到「${input.botName ?? 'Bot'}」，请在 Orca 原生侧边栏/设置页中确认删除（绝不绕过 Orca 安全边界直接删库）`
          : `未能定位原生设置按钮，可直接在右侧抽屉中编辑模型、SOUL.md、MEMORY.md 与 MCP 工具`
    }
  }

  return { ok: false, usedNative: false, message: '未知原生操作' }
}

export async function listAgentsAndModels(
  params: { environment?: string; agent?: string } | undefined,
  runner: OrcaCliRunner = runOrcaJson,
  options?: { force?: boolean }
): Promise<AgentsAndModelsResult> {
  const env = params?.environment && params.environment !== 'local' && SAFE_SELECTOR_RE.test(params.environment)
    ? params.environment
    : null
  const envKey = env ?? 'local'
  const requestedAgent = params?.agent && SAFE_AGENT_ID_RE.test(params.agent) ? params.agent : ''
  const cacheKey = `${envKey}::${requestedAgent || '__default__'}`
  const now = Date.now()

  if (!options?.force) {
    const cached = cachedAgentsAndModels.get(cacheKey)
    if (cached && cached.expiresAt > now) {
      return cached.value
    }
  }

  const envFlag = env ? ['--environment', env] : []

  const installedRes = await runner<{
    agents?: Array<{ id: string; name?: string; default?: boolean }>
  }>(['agent', 'installed', ...envFlag], 8000)

  const agents: InstalledAgentOption[] = installedRes.ok
    ? (installedRes.data.agents ?? []).map((a) => ({
        id: a.id,
        name: a.name || a.id,
        isDefault: Boolean(a.default)
      }))
    : []

  const selectedAgent =
    requestedAgent || agents.find((a) => a.isDefault)?.id || agents[0]?.id || 'antigravity'

  let models: AgentModelOption[] = []
  let error: string | undefined = installedRes.ok ? undefined : installedRes.error

  if (SAFE_AGENT_ID_RE.test(selectedAgent)) {
    const modelsRes = await runner<{
      models?: Array<{
        id: string
        label?: string
        isDefault?: boolean
        efforts?: Array<{ value: string; label?: string }>
        defaultEffort?: string
      }>
    }>(['agent', 'models', '--agent', selectedAgent, ...envFlag], 12_000)

    if (modelsRes.ok) {
      models = (modelsRes.data.models ?? []).map((m) => ({
        id: m.id,
        label: m.label || m.id,
        isDefault: Boolean(m.isDefault),
        efforts: (m.efforts ?? []).map((e) => ({ value: e.value, label: e.label || e.value })),
        defaultEffort: m.defaultEffort ?? null
      }))
    } else if (!error) {
      error = modelsRes.error
    }
  }

  const result: AgentsAndModelsResult = {
    ok: installedRes.ok || models.length > 0,
    agents,
    models,
    selectedAgent,
    ...(error ? { error } : {})
  }

  if (result.ok) {
    const expiresAt = Date.now() + CACHE_TTL_MS
    cachedAgentsAndModels.set(cacheKey, { value: result, expiresAt })
    if (!requestedAgent) {
      cachedAgentsAndModels.set(`${envKey}::${selectedAgent}`, { value: result, expiresAt })
    }
  }

  return result
}

export async function listOrcaRepos(
  params?: { environment?: string },
  runner: OrcaCliRunner = runOrcaJson,
  options?: { force?: boolean }
): Promise<ListReposResult> {
  const env = params?.environment && params.environment !== 'local' && SAFE_SELECTOR_RE.test(params.environment)
    ? params.environment
    : null
  const envKey = env ?? 'local'
  const now = Date.now()

  if (!options?.force) {
    const cached = cachedReposByEnv.get(envKey)
    if (cached && cached.expiresAt > now) {
      return cached.value
    }
  }

  const args = ['repo', 'list']
  if (env) args.push('--environment', env)

  const res = await runner<{
    repos?: Array<{ id?: string; path?: string; displayName?: string; kind?: string }>
  }>(args, 8000)

  if (!res.ok) {
    return { ok: false, repos: [], error: res.error }
  }

  const repos: RepoEntry[] = (res.data.repos ?? [])
    .filter((r) => typeof r.path === 'string' && r.path.trim().length > 0)
    .map((r) => ({
      id: r.id || r.path!,
      path: r.path!,
      displayName: r.displayName || path.basename(r.path!) || r.path!,
      kind: r.kind || 'folder',
      environment: envKey
    }))

  const out: ListReposResult = { ok: true, repos }
  cachedReposByEnv.set(envKey, { value: out, expiresAt: Date.now() + CACHE_TTL_MS })
  return out
}

export async function prewarmCreateBotCaches(
  environments: readonly string[],
  runner: OrcaCliRunner = runOrcaJson
): Promise<void> {
  const envList = Array.from(
    new Set(['local', ...environments.filter((e) => e && SAFE_SELECTOR_RE.test(e))])
  )
  const tasks: Array<Promise<unknown>> = [
    checkComputerUseStatus(runner, false).catch(() => null)
  ]
  for (const env of envList) {
    tasks.push(listAgentsAndModels({ environment: env }, runner, { force: false }).catch(() => null))
    tasks.push(listOrcaRepos({ environment: env }, runner, { force: false }).catch(() => null))
  }
  await Promise.all(tasks)
}

export async function createBotViaOfficialCli(
  input: CreateBotOfferInput,
  runner: OrcaCliRunner = runOrcaJson
): Promise<CreateBotOfferResult> {
  const name = input.name.trim()
  let purpose = input.purpose.trim()
  if (!name || !purpose) {
    return {
      ok: false,
      channel: 'fallback',
      message: '请填写 Bot 名称与职责说明（Purpose）'
    }
  }

  const isRemote = Boolean(
    input.targetEnvironment &&
      input.targetEnvironment !== 'local' &&
      SAFE_SELECTOR_RE.test(input.targetEnvironment)
  )
  const worktrees = (input.worktrees ?? []).filter((w) => w && typeof w.path === 'string' && w.path.trim())

  if (isRemote && worktrees.length > 0) {
    const repoDesc = worktrees.map((w) => (w.displayName ? `${w.displayName} (${w.path})` : w.path)).join('、')
    if (!purpose.includes(repoDesc)) {
      purpose = `${purpose}\n关联项目：${repoDesc}`
    }
  }

  const args = ['bot', 'create', '--offer', '--name', name, '--purpose', purpose]
  if (isRemote) {
    args.push('--on', input.targetEnvironment)
  }
  if (input.template && SAFE_TEMPLATE_ID_RE.test(input.template)) {
    args.push('--template', input.template)
  }
  if (input.agent && SAFE_AGENT_ID_RE.test(input.agent)) {
    args.push('--agent', input.agent)
  }
  if (input.model && input.model.trim()) {
    args.push('--model', input.model.trim())
  }
  if (input.effort && SAFE_EFFORT_RE.test(input.effort)) {
    args.push('--effort', input.effort)
  }
  if (!isRemote) {
    for (const wt of worktrees) {
      args.push('--worktree', `path:${wt.path.trim()}`)
    }
  }

  const cliPreview = `orca ${args.map(shellQuotePreview).join(' ')}`

  // Try direct official CLI offer first
  const directRes = await runner<unknown>(args, 10_000)
  if (directRes.ok) {
    return {
      ok: true,
      channel: 'bot-create-offer',
      message: `已生成原生「Create Bot」提案卡片（${name}），请在对话中点击 Create bot 确认创建`,
      cliPreview
    }
  }

  // Official fallback: if CLI requires running inside an active Bot's chat,
  // send a transparent handoff to the chosen active Bot so it invokes `orca bot create --offer`
  if (input.hostBotName && input.hostBotName.trim()) {
    const sendArgs = ['orchestration', 'send']
    if (
      input.hostBotEnvironment &&
      input.hostBotEnvironment !== 'local' &&
      SAFE_SELECTOR_RE.test(input.hostBotEnvironment)
    ) {
      sendArgs.push('--on', input.hostBotEnvironment)
    }
    const handoffBody = [
      `主人通过 Bots Swarm 白板请求创建一个新 Bot，请立即运行下方官方命令在你的对话中为主人呈现原生「Create Bot」确认卡片（无需其他改动）：`,
      ``,
      cliPreview
    ].join('\n')
    sendArgs.push(
      '--to',
      `bot:${input.hostBotName.trim()}`,
      '--type',
      'handoff',
      '--subject',
      `[Bots Swarm] 请为主人发起新建 Bot 提案：${name}`,
      '--body',
      handoffBody
    )

    const handoffRes = await runner<unknown>(sendArgs, 10_000)
    if (handoffRes.ok) {
      return {
        ok: true,
        channel: 'bot-handoff-offer',
        message: `已委托「${input.hostBotName}」在对话中为你生成原生「Create Bot」确认卡片（目标：${name}）`,
        cliPreview
      }
    }
  }

  return {
    ok: false,
    channel: 'fallback',
    needsPermission: true,
    message: `无法直接提交新建提案（${directRes.error}）。可授权 Orca Computer Use 直接点击原生 New Bot，或在任意 Bot 对话中执行下方官方命令。`,
    cliPreview
  }
}

function extractLaunchedChatId(data: Record<string, unknown>): string | undefined {
  const tryObj = (obj: unknown): string | undefined => {
    if (!obj || typeof obj !== 'object') return undefined
    const rec = obj as Record<string, unknown>
    for (const k of ['orcaSessionId', 'chatId', 'sessionId']) {
      if (typeof rec[k] === 'string' && rec[k].trim()) return rec[k].trim()
    }
    return undefined
  }
  return (
    tryObj(data) ||
    tryObj(data.outcome) ||
    tryObj(data.chat) ||
    tryObj(data.session) ||
    tryObj(data.agent) ||
    tryObj(data.terminal) ||
    (data.chat && typeof data.chat === 'object' && typeof (data.chat as Record<string, unknown>).id === 'string'
      ? ((data.chat as Record<string, unknown>).id as string)
      : undefined)
  )
}

export async function createBotChat(
  input: CreateBotChatInput,
  runner: OrcaCliRunner = runOrcaJson
): Promise<CreateBotChatResult> {
  const botName = (input.botName || '').trim()
  const body = (input.body || '').trim()
  if (!botName || !body) {
    return { ok: false, message: 'Bot 名称与首句内容不能为空' }
  }

  const rawSubject = (input.subject || '').trim()
  const firstLine = body.split(/\r?\n/)[0]?.trim() || body
  const subject = rawSubject
    ? rawSubject.slice(0, 64)
    : firstLine.length > 30
      ? `${firstLine.slice(0, 29)}…`
      : firstLine

  const isRemote = Boolean(input.environment && input.environment !== 'local')
  if (isRemote && !SAFE_SELECTOR_RE.test(input.environment!)) {
    return { ok: false, message: '无效的环境标识符' }
  }

  // If the user explicitly chose a different agent via the native Agent Picker and the Bot has a worktreeId,
  // launch a true side-chat agent via `orca agent launch --agent <id> --worktree <wt> --surface chat --prompt <body>`.
  const chosenAgent = (input.agent || '').trim()
  const defaultBotAgent = (input.botAgent || '').trim()
  const worktreeId = (input.worktreeId || '').trim()
  let fallbackNotice: string | undefined

  if (
    chosenAgent &&
    SAFE_AGENT_ID_RE.test(chosenAgent) &&
    defaultBotAgent &&
    chosenAgent.toLowerCase() !== defaultBotAgent.toLowerCase() &&
    worktreeId
  ) {
    const launchArgs = [
      'agent',
      'launch',
      '--agent',
      chosenAgent,
      '--worktree',
      worktreeId,
      '--surface',
      'chat',
      '--prompt',
      body
    ]
    if (isRemote) {
      launchArgs.push('--environment', input.environment!)
    }
    const launchPreview = `orca ${launchArgs.map(shellQuotePreview).join(' ')}`
    const launchRes = await runner<Record<string, unknown>>(launchArgs, 15_000)
    if (launchRes.ok) {
      const launchedId = extractLaunchedChatId(launchRes.data ?? {})
      return {
        ok: true,
        ...(launchedId ? { chatId: launchedId } : {}),
        agent: chosenAgent,
        launchedAsSideChat: true,
        message: `已为「${botName}」启动 ${chosenAgent} 支线聊天`,
        cliPreview: launchPreview
      }
    }
    fallbackNotice = `未能直接以 ${chosenAgent} 支线打开（${launchRes.error}），已回退到 Bot 默认智能体创建新聊天`
  }

  const args = ['orchestration', 'send']
  if (isRemote) {
    args.push('--on', input.environment!)
  }
  args.push(
    '--to',
    `bot:${botName}`,
    '--chat',
    'new',
    '--type',
    'handoff',
    '--subject',
    subject,
    '--body',
    body
  )

  const cliPreview = `orca ${args.map(shellQuotePreview).join(' ')}`
  const res = await runner<Record<string, unknown>>(args, 12_000)
  if (!res.ok) {
    return { ok: false, message: `创建新聊天失败：${res.error}`, cliPreview }
  }

  const d = res.data ?? {}
  let chatId: string | undefined = extractLaunchedChatId(d)

  // If send receipt did not return the new chatId directly, look up the bot's chats list to find it
  if (!chatId) {
    const listArgs = ['bot', 'chats', '--bot', botName]
    if (isRemote) listArgs.push('--environment', input.environment!)
    const listRes = await runner<{
      chats?: Array<{ id?: string; title?: string; home?: boolean; closed?: boolean; lastActivityAt?: number | null }>
    }>(listArgs, 6000)
    if (listRes.ok) {
      const candidates = (listRes.data.chats ?? []).filter((c) => c.id && !c.home && !c.closed)
      const exact = candidates.find((c) => c.title && c.title.trim() === subject)
      const newest = [...candidates].sort((a, b) => (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0))[0]
      chatId = exact?.id || newest?.id
    }
  }

  return {
    ok: true,
    ...(chatId ? { chatId } : {}),
    ...(defaultBotAgent ? { agent: defaultBotAgent } : {}),
    ...(fallbackNotice ? { fallbackNotice } : {}),
    message: fallbackNotice || `已为「${botName}」创建新聊天：${subject}`,
    cliPreview
  }
}

export async function deleteBotChat(
  input: DeleteBotChatInput,
  runner: OrcaCliRunner = runOrcaJson
): Promise<DeleteBotChatResult> {
  const botName = (input.botName || '').trim()
  const chatId = (input.chatId || '').trim()
  if (!botName || !chatId) {
    return { ok: false, usedNative: false, deleted: false, message: '缺少 Bot 名称或聊天 ID' }
  }

  const status = await checkComputerUseStatus(runner, false)
  if (!status.available || !status.hasPermission) {
    return {
      ok: false,
      usedNative: false,
      deleted: false,
      fallbackRecommended: true,
      needsPermission: status.available && !status.hasPermission,
      message: status.available
        ? 'Orca CLI 暂无 chat delete 命令，且桌面辅助权限尚未开启。可先从画布隐藏此聊天，或在 Orca 侧栏手动删除 / 开启桌面辅助权限。'
        : 'Orca CLI 暂无 chat delete 命令且当前环境未启用桌面辅助。可选择从画布隐藏此聊天，或前往 Orca 侧栏手动删除。'
    }
  }

  await openBotChatInOrca({
    botName,
    chatId,
    environment: input.environment
  }).catch(() => null)

  const queries = ['Delete chat', 'Delete Chat', '删除聊天', '删除对话', 'Close chat']
  for (const query of queries) {
    const state = await runner<unknown>(
      ['computer', 'get-app-state', '--app', 'Orca', '--query', query, '--no-screenshot'],
      6000
    )
    if (!state.ok) continue
    const elemIdx = findElementIndexInAppState(state.data, [query])
    if (elemIdx != null) {
      const clicked = await runner<unknown>(
        ['computer', 'click', '--app', 'Orca', '--element-index', String(elemIdx), '--no-screenshot'],
        5000
      )
      if (clicked.ok) {
        return {
          ok: true,
          usedNative: true,
          deleted: true,
          message: `已通过 Orca 原生动作触发删除聊天「${input.chatTitle || chatId.slice(0, 8)}」`
        }
      }
    }
  }

  return {
    ok: false,
    usedNative: false,
    deleted: false,
    fallbackRecommended: true,
    message: `已在 Orca 中打开「${input.chatTitle || '该聊天'}」，但未定位到原生 Delete chat 按钮。请在 Orca 侧栏手动删除，或选择从画布隐藏此聊天。`
  }
}

export async function updateBotModelConfig(
  input: UpdateBotConfigInput,
  runner: OrcaCliRunner = runOrcaJson
): Promise<{ ok: boolean; message: string }> {
  if (!input.botName.trim()) {
    return { ok: false, message: '缺少 Bot 名称' }
  }
  if (!input.model && !input.effort) {
    return { ok: false, message: '请至少选择模型或推理强度中的一项' }
  }

  const args = ['bot', 'set', '--bot', input.botName.trim()]
  if (input.environment && input.environment !== 'local') {
    if (!SAFE_SELECTOR_RE.test(input.environment)) {
      return { ok: false, message: '无效的环境标识符' }
    }
    args.push('--environment', input.environment)
  }
  if (input.model && input.model.trim()) {
    args.push('--model', input.model.trim())
  }
  if (input.effort && input.effort.trim()) {
    if (!SAFE_EFFORT_RE.test(input.effort.trim())) {
      return { ok: false, message: '无效的推理强度参数' }
    }
    args.push('--effort', input.effort.trim())
  }

  const res = await runner<unknown>(args, 10_000)
  return res.ok
    ? {
        ok: true,
        message: `已更新「${input.botName}」配置${input.model ? ` · 模型 ${input.model}` : ''}${input.effort ? ` · 推理 ${input.effort}` : ''}`
      }
    : { ok: false, message: `更新失败：${res.error}` }
}

function resolveSafeLocalBotFile(
  botPath: string,
  file: 'SOUL.md' | 'MEMORY.md',
  botsRoot?: string
): string | null {
  const allowedRoot = path.resolve(botsRoot ?? path.join(os.homedir(), '.orca', 'bots'))
  const resolvedBot = path.resolve(botPath)
  const rel = path.relative(allowedRoot, resolvedBot)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return null
  }
  return path.join(resolvedBot, file)
}

export async function readBotSoulAndMemory(
  input: { botPath: string | null; isLocal: boolean; soulFallback?: string | null },
  botsRoot?: string
): Promise<BotFilesResult> {
  if (!input.isLocal || !input.botPath) {
    return {
      ok: true,
      editable: false,
      soulContent: input.soulFallback || '',
      memoryContent: '',
      reason: '该 Bot 位于远程主机，当前仅支持只读预览（本机 Bot 支持直接编辑 SOUL.md / MEMORY.md）'
    }
  }

  const soulPath = resolveSafeLocalBotFile(input.botPath, 'SOUL.md', botsRoot)
  const memPath = resolveSafeLocalBotFile(input.botPath, 'MEMORY.md', botsRoot)
  if (!soulPath || !memPath) {
    return {
      ok: false,
      editable: false,
      soulContent: input.soulFallback || '',
      memoryContent: '',
      reason: 'Bot 目录不在受信任的 ~/.orca/bots/ 路径范围内，已拒绝读写'
    }
  }

  let soulContent = ''
  let memoryContent = ''
  try {
    soulContent = await fsp.readFile(soulPath, 'utf8')
  } catch {
    soulContent = input.soulFallback || ''
  }
  try {
    memoryContent = await fsp.readFile(memPath, 'utf8')
  } catch {
    memoryContent = ''
  }

  return { ok: true, editable: true, soulContent, memoryContent }
}

export async function saveBotSoulOrMemory(
  input: SaveBotFileInput,
  botsRoot?: string
): Promise<{ ok: boolean; message: string }> {
  if (!input.isLocal) {
    return { ok: false, message: '远程主机 Bot 暂不支持直接本地写文件' }
  }
  const targetPath = resolveSafeLocalBotFile(input.botPath, input.file, botsRoot)
  if (!targetPath) {
    return { ok: false, message: '安全拦截：目标路径不在 ~/.orca/bots/ 目录内' }
  }
  try {
    await fsp.writeFile(targetPath, input.content, 'utf8')
    return { ok: true, message: `已保存 ${input.file}` }
  } catch (err) {
    return { ok: false, message: `保存失败：${err instanceof Error ? err.message : String(err)}` }
  }
}

export async function listBotMcpTools(
  params: { botName: string; environment: string },
  runner: OrcaCliRunner = runOrcaJson
): Promise<BotToolsResult> {
  const args = ['bot', 'tools', '--bot', params.botName]
  if (params.environment && params.environment !== 'local' && SAFE_SELECTOR_RE.test(params.environment)) {
    args.push('--environment', params.environment)
  }
  const res = await runner<{
    agent?: string
    own?: Array<Record<string, unknown>>
    inherited?: Array<Record<string, unknown>>
  }>(args, 8000)

  if (!res.ok) {
    return { ok: false, agent: '', own: [], inherited: [], error: res.error }
  }

  const normalize = (arr: Array<Record<string, unknown>> | undefined) =>
    (arr ?? []).map((item) => ({
      name: String(item.name ?? item.id ?? 'unnamed'),
      source: typeof item.url === 'string'
        ? item.url
        : typeof item.command === 'string'
          ? item.command
          : typeof item.source === 'string'
            ? item.source
            : undefined,
      status: typeof item.status === 'string' ? item.status : undefined
    }))

  return {
    ok: true,
    agent: res.data.agent || '',
    own: normalize(res.data.own),
    inherited: normalize(res.data.inherited)
  }
}

export async function mutateBotMcpTool(
  input: MutateBotToolInput,
  runner: OrcaCliRunner = runOrcaJson
): Promise<{ ok: boolean; message: string }> {
  const envFlag =
    input.environment && input.environment !== 'local' && SAFE_SELECTOR_RE.test(input.environment)
      ? ['--environment', input.environment]
      : []

  if (input.action === 'add') {
    const source = (input.source || '').trim()
    if (!source) return { ok: false, message: '请输入 MCP Server URL 或启动命令' }
    const args = ['bot', 'tools', 'add', source, '--bot', input.botName, ...envFlag]
    if (input.name && input.name.trim()) {
      args.push('--name', input.name.trim())
    }
    const res = await runner<unknown>(args, 10_000)
    return res.ok
      ? { ok: true, message: `已为「${input.botName}」添加 MCP 工具` }
      : { ok: false, message: `添加失败：${res.error}` }
  }

  const name = (input.name || '').trim()
  if (!name) return { ok: false, message: '缺少要移除的工具名称' }
  const args = ['bot', 'tools', 'rm', name, '--bot', input.botName, ...envFlag]
  const res = await runner<unknown>(args, 10_000)
  return res.ok
    ? { ok: true, message: `已从「${input.botName}」移除 MCP 工具 ${name}` }
    : { ok: false, message: `移除失败：${res.error}` }
}

export async function readAgentChatHistory(
  input: ReadChatInput,
  runner: OrcaCliRunner = runOrcaJson
): Promise<AgentChatHistoryResult> {
  const chatId = (input.chatId || '').trim()
  if (!chatId) {
    return {
      ok: false,
      chatId: '',
      agent: '',
      turnState: 'unknown',
      entries: [],
      error: '缺少对话 ID'
    }
  }
  const limit = Math.min(100, Math.max(5, Math.round(input.limit ?? 30)))
  const args = ['agent', 'read', chatId, '--limit', String(limit)]
  if (input.environment && input.environment !== 'local') {
    if (!SAFE_SELECTOR_RE.test(input.environment)) {
      return {
        ok: false,
        chatId,
        agent: '',
        turnState: 'unknown',
        entries: [],
        error: '无效的环境标识符'
      }
    }
    args.push('--environment', input.environment)
  }

  const res = await runner<{
    orcaSessionId?: string
    agent?: string
    state?: string
    entries?: Array<Record<string, unknown>>
  }>(args, 10_000)

  if (!res.ok) {
    return {
      ok: false,
      chatId,
      agent: '',
      turnState: 'unknown',
      entries: [],
      error: res.error
    }
  }

  const entries: ChatTranscriptEntry[] = (res.data.entries ?? [])
    .map((e) => {
      const kindRaw = typeof e.kind === 'string' ? e.kind : 'other'
      const kind: ChatTranscriptEntry['kind'] =
        kindRaw === 'message' ? 'message' : kindRaw === 'tool' ? 'tool' : 'other'
      const roleRaw = typeof e.role === 'string' ? e.role.toLowerCase() : undefined
      const role: ChatTranscriptEntry['role'] =
        roleRaw === 'user' ? 'user' : roleRaw === 'assistant' ? 'assistant' : roleRaw === 'system' ? 'system' : undefined
      return {
        kind,
        role,
        text: typeof e.text === 'string' ? e.text : undefined,
        name: typeof e.name === 'string' ? e.name : undefined,
        state: typeof e.state === 'string' ? e.state : undefined,
        timestamp: typeof e.timestamp === 'number' ? e.timestamp : null
      }
    })
    .filter((e) => !(e.kind === 'message' && e.role === 'system'))

  const stateStr = (res.data.state ?? '').toLowerCase()
  const turnState: AgentChatHistoryResult['turnState'] =
    stateStr === 'working' ? 'working' : stateStr === 'done' ? 'done' : 'unknown'

  let startedAtMs: number | null = parseTimestampMs(input.stateStartedAt)
  let effectiveModel: string | null = null
  if (turnState === 'working') {
    const showArgs = ['agent', 'show', chatId]
    if (input.environment && input.environment !== 'local' && SAFE_SELECTOR_RE.test(input.environment)) {
      showArgs.push('--environment', input.environment)
    }
    const showRes = await runner<{
      places?: Array<{ updatedAt?: number | string; model?: string }>
    }>(showArgs, 6000).catch(() => ({ ok: false as const, error: 'timeout' }))
    if (showRes.ok && Array.isArray(showRes.data?.places) && showRes.data.places.length > 0) {
      const p0 = showRes.data.places[0]
      if (!startedAtMs) startedAtMs = parseTimestampMs(p0?.updatedAt)
      if (typeof p0?.model === 'string' && p0.model) effectiveModel = p0.model
    }
  }
  if (!startedAtMs) {
    // Fallback to the latest user turn timestamp or earliest timestamp in entries
    for (let i = entries.length - 1; i >= 0; i--) {
      if (entries[i].kind === 'message' && entries[i].role === 'user' && entries[i].timestamp) {
        startedAtMs = entries[i].timestamp ?? null
        break
      }
    }
    if (!startedAtMs) {
      const firstTs = entries.find((e) => typeof e.timestamp === 'number' && e.timestamp > 0)?.timestamp
      startedAtMs = firstTs ?? null
    }
  }

  const liveStats = computeLiveToolStats(entries, turnState === 'working')

  return {
    ok: true,
    chatId: res.data.orcaSessionId || chatId,
    agent: res.data.agent || '',
    turnState,
    entries,
    startedAtMs,
    effectiveModel,
    liveStats
  }
}

export function parseTimestampMs(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return val < 1e12 ? Math.round(val * 1000) : Math.round(val)
  }
  if (typeof val === 'string') {
    const s = val.trim()
    if (!s) return null
    // SQLite UTC timestamps like "2026-12-16 08:45:57" -> treat explicitly as UTC
    const isoLike = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(s)
      ? `${s.replace(' ', 'T')}${/[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? '' : 'Z'}`
      : s
    const parsed = Date.parse(isoLike)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return null
}

const READ_TOOL_RE =
  /^(read_file|view_file|view_file_outline|view_code_item|grep_search|find_by_name|list_dir|glob|read|search|find|rg|cat|ls)$/i
const CMD_TOOL_RE =
  /^(execute|run_command|bash|shell|command_status|terminal|exec|sh)$/i
const EDIT_TOOL_RE =
  /^(edit_file|write_file|multi_replace_file_content|replace_file_content|diff|apply_patch|write|edit|notebook_edit)$/i

export function computeLiveToolStats(
  entries: readonly ChatTranscriptEntry[],
  isWorking: boolean
): LiveToolStats {
  let readCount = 0
  let commandCount = 0
  let editCount = 0
  let otherCount = 0
  let runningTool: string | null = null
  let latestCommandPreview: string | null = null
  let latestAnyDetail: string | null = null

  for (const e of entries) {
    if (e.kind !== 'tool') continue
    const name = (e.name || '').trim()
    const detail = (e.detail || '').trim() || null
    if (READ_TOOL_RE.test(name)) {
      readCount++
    } else if (CMD_TOOL_RE.test(name)) {
      commandCount++
      if (detail) latestCommandPreview = detail
    } else if (EDIT_TOOL_RE.test(name)) {
      editCount++
    } else {
      otherCount++
    }
    if (detail) latestAnyDetail = detail
    if ((e.state || '').toLowerCase() === 'running') {
      runningTool = name || 'tool'
      if (detail) latestCommandPreview = detail
    }
  }

  const totalCount = readCount + commandCount + editCount + otherCount
  const last = entries[entries.length - 1]
  if (!latestCommandPreview && latestAnyDetail) {
    latestCommandPreview = latestAnyDetail
  }
  if (latestCommandPreview && latestCommandPreview.length > 84) {
    latestCommandPreview = `${latestCommandPreview.slice(0, 83)}…`
  }

  const isThinking = Boolean(
    isWorking &&
      (!last ||
        last.kind === 'reasoning' ||
        last.kind === 'tool' ||
        (last.kind === 'message' && last.role === 'user') ||
        runningTool !== null)
  )

  return {
    readCount,
    commandCount,
    editCount,
    otherCount,
    totalCount,
    runningTool,
    latestCommandPreview,
    isThinking
  }
}

export async function sendAgentChatMessage(
  input: SendChatInput,
  runner: OrcaCliRunner = runOrcaJson
): Promise<SendChatResult> {
  const chatId = (input.chatId || '').trim()
  const text = (input.text || '').trim()
  if (!chatId || !text) {
    return { ok: false, message: '对话 ID 与发送内容不能为空' }
  }
  const args = ['agent', 'send', chatId, text]
  if (input.now) args.push('--now')
  if (input.environment && input.environment !== 'local') {
    if (!SAFE_SELECTOR_RE.test(input.environment)) {
      return { ok: false, message: '无效的环境标识符' }
    }
    args.push('--environment', input.environment)
  }

  const res = await runner<{ requestId?: string; status?: string }>(args, 12_000)
  return res.ok
    ? {
        ok: true,
        message: '消息已发送',
        requestId: res.data?.requestId
      }
    : { ok: false, message: `发送失败：${res.error}` }
}

export async function answerNeedsYouItem(
  input: AnswerNeedsYouInput,
  runner: OrcaCliRunner = runOrcaJson
): Promise<SendChatResult> {
  const answer = (input.answer || '').trim()
  if (!input.chatId?.trim() || !answer) {
    return { ok: false, message: '缺少目标对话或回复选项' }
  }
  const payloadText =
    typeof input.itemNumber === 'number' && input.itemNumber > 0
      ? `[确认 Item #${input.itemNumber}] ${answer}`
      : answer
  return await sendAgentChatMessage(
    {
      chatId: input.chatId,
      environment: input.environment,
      text: payloadText
    },
    runner
  )
}

function stripAnsiCodes(str: string): string {
  // eslint-disable-next-line no-control-regex
  return str.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '')
}

function summarizeToolInput(input: unknown): string | undefined {
  if (!input || typeof input !== 'object') return undefined
  const obj = input as Record<string, unknown>
  for (const key of ['command', 'CommandLine', 'Path', 'path', 'file_path', 'query', 'url', 'subject']) {
    const val = obj[key]
    if (typeof val === 'string' && val.trim()) {
      const clean = val.replace(/\s+/g, ' ').trim()
      return clean.length > 96 ? `${clean.slice(0, 95)}…` : clean
    }
  }
  return undefined
}

export function parseWorkerReadTranscript(
  data: Record<string, unknown>
): { entries: ChatTranscriptEntry[]; source: 'transcript' | 'terminal' } {
  const entries: ChatTranscriptEntry[] = []
  const rawSource = typeof data.source === 'string' ? data.source.toLowerCase() : 'transcript'

  if (rawSource === 'terminal') {
    const termObj = (data.terminal && typeof data.terminal === 'object'
      ? data.terminal
      : {}) as Record<string, unknown>
    let termText = ''
    if (typeof termObj.text === 'string') termText = termObj.text
    else if (typeof termObj.output === 'string') termText = termObj.output
    else if (typeof data.output === 'string') termText = data.output
    else if (typeof data.text === 'string') termText = data.text
    else if (Array.isArray(termObj.lines)) {
      termText = termObj.lines
        .map((l) => (typeof l === 'string' ? l : typeof (l as Record<string, unknown>)?.text === 'string' ? String((l as Record<string, unknown>).text) : ''))
        .filter(Boolean)
        .join('\n')
    } else if (Array.isArray(termObj.chunks)) {
      termText = termObj.chunks
        .map((c) => (typeof c === 'string' ? c : typeof (c as Record<string, unknown>)?.text === 'string' ? String((c as Record<string, unknown>).text) : ''))
        .filter(Boolean)
        .join('')
    }

    const cleaned = stripAnsiCodes(termText).trim()
    if (cleaned) {
      entries.push({
        kind: 'message',
        role: 'assistant',
        text: `\`\`\`text\n${cleaned.slice(-12_000)}\n\`\`\``,
        timestamp: null
      })
    }
    return { entries, source: 'terminal' }
  }

  const transcript = (data.transcript && typeof data.transcript === 'object'
    ? data.transcript
    : {}) as Record<string, unknown>
  const messages = Array.isArray(transcript.messages) ? transcript.messages : []
  const toolByCallId = new Map<string, ChatTranscriptEntry>()

  for (const rawMsg of messages) {
    if (!rawMsg || typeof rawMsg !== 'object') continue
    const msg = rawMsg as Record<string, unknown>
    const roleRaw = typeof msg.role === 'string' ? msg.role.toLowerCase() : ''
    const ts = typeof msg.timestamp === 'number' ? msg.timestamp : null
    const blocks = Array.isArray(msg.blocks) ? msg.blocks : []

    if (roleRaw === 'system') {
      // Skip Orca internal reply-boundary & terminal scroll markers
      continue
    }

    if (roleRaw === 'reasoning') {
      const thoughtText = blocks
        .map((b) => (b && typeof b === 'object' && typeof (b as Record<string, unknown>).text === 'string' ? String((b as Record<string, unknown>).text) : ''))
        .join('\n')
        .trim()
      if (thoughtText) {
        entries.push({ kind: 'reasoning', text: thoughtText, timestamp: ts })
      }
      continue
    }

    const normRole: ChatTranscriptEntry['role'] =
      roleRaw === 'user' ? 'user' : roleRaw === 'system' ? 'system' : 'assistant'

    if (blocks.length === 0 && typeof msg.text === 'string' && msg.text.trim()) {
      entries.push({ kind: 'message', role: normRole, text: msg.text, timestamp: ts })
      continue
    }

    let textBuf: string[] = []
    const flushText = (): void => {
      const joined = textBuf.join('\n').trim()
      textBuf = []
      if (joined) {
        entries.push({ kind: 'message', role: normRole, text: joined, timestamp: ts })
      }
    }

    for (const rawBlock of blocks) {
      if (!rawBlock || typeof rawBlock !== 'object') continue
      const b = rawBlock as Record<string, unknown>
      const bType = typeof b.type === 'string' ? b.type.toLowerCase() : ''

      if (bType === 'text' || (!bType && typeof b.text === 'string')) {
        if (typeof b.text === 'string' && b.text.trim()) {
          textBuf.push(b.text)
        }
      } else if (bType === 'tool-call' || bType === 'tool_call' || bType === 'tool') {
        flushText()
        const callId = typeof b.callId === 'string' ? b.callId : null
        const exitErr = typeof b.exitCode === 'number' && b.exitCode !== 0
        const detail = summarizeToolInput(b.input)
        const entry: ChatTranscriptEntry = {
          kind: 'tool',
          name: typeof b.name === 'string' && b.name ? b.name : 'tool',
          state: typeof b.state === 'string' && b.state ? b.state : 'completed',
          ...(detail ? { detail } : {}),
          ...(exitErr ? { isError: true } : {}),
          timestamp: ts
        }
        entries.push(entry)
        if (callId) toolByCallId.set(callId, entry)
      } else if (bType === 'tool-result' || bType === 'tool_result') {
        const callId = typeof b.callId === 'string' ? b.callId : null
        const matched = callId ? toolByCallId.get(callId) : undefined
        if (matched) {
          if (b.isError === true) matched.isError = true
          if (!matched.state || matched.state === 'running') matched.state = 'completed'
        }
      }
    }

    flushText()
  }

  return { entries, source: 'transcript' }
}

export async function readWorkerChatHistory(
  input: ReadWorkerChatInput,
  runner: OrcaCliRunner = runOrcaJson
): Promise<WorkerChatHistoryResult> {
  const dispatchId = (input.dispatchId || '').trim() || null
  const orcaSessionId = (input.orcaSessionId || '').trim() || null
  const limit = Math.min(120, Math.max(10, Math.round(input.limit ?? 60)))
  const env =
    input.environment && input.environment !== 'local' && SAFE_SELECTOR_RE.test(input.environment)
      ? input.environment
      : null

  let entries: ChatTranscriptEntry[] = []
  let source: WorkerChatHistoryResult['source'] = 'fallback'
  let agent = input.agent || ''
  let workerStatus: string | null = input.state ?? null
  let outcome: string | null = null
  let liveness: WorkerChatHistoryResult['liveness'] = input.isActive ? 'live' : 'unknown'
  let isReleased = false
  let startedAtMs: number | null = null
  let completedAtMs: number | null = null
  let effectiveModel: string | null = null
  let effectiveEffort: string | null = null
  let lastError: string | undefined

  // 1. Primary path: official `orca orchestration worker-read` + `worker-show --full` in parallel
  if (dispatchId) {
    const readArgs = ['orchestration', 'worker-read', '--dispatch', dispatchId, '--limit', String(limit)]
    const showArgs = ['orchestration', 'worker-show', '--dispatch', dispatchId, '--full']
    if (env) {
      readArgs.push('--environment', env)
      showArgs.push('--environment', env)
    }

    const [res, showRes] = await Promise.all([
      runner<Record<string, unknown>>(readArgs, 12_000),
      runner<Record<string, unknown>>(showArgs, 8_000).catch(() => ({ ok: false as const, error: 'worker-show failed' }))
    ])

    if (showRes.ok && showRes.data && typeof showRes.data === 'object') {
      const sd = showRes.data
      const disp = (sd.dispatch && typeof sd.dispatch === 'object' ? sd.dispatch : {}) as Record<string, unknown>
      const wk = (sd.worker && typeof sd.worker === 'object' ? sd.worker : {}) as Record<string, unknown>
      const startOpts = (wk.startOptions && typeof wk.startOptions === 'object' ? wk.startOptions : {}) as Record<string, unknown>
      const launch = (startOpts.launch && typeof startOpts.launch === 'object' ? startOpts.launch : {}) as Record<string, unknown>
      const eff = (launch.effective && typeof launch.effective === 'object' ? launch.effective : {}) as Record<string, unknown>
      const reqLaunch = (launch.requested && typeof launch.requested === 'object' ? launch.requested : {}) as Record<string, unknown>

      startedAtMs = parseTimestampMs(disp.dispatchedAt ?? disp.createdAt)
      completedAtMs = parseTimestampMs(disp.completedAt)
      if (typeof eff.agent === 'string' && eff.agent) agent = eff.agent
      else if (typeof startOpts.agent === 'string' && startOpts.agent && !agent) agent = startOpts.agent
      if (typeof eff.model === 'string' && eff.model) effectiveModel = eff.model
      else if (typeof reqLaunch.model === 'string' && reqLaunch.model) effectiveModel = reqLaunch.model
      if (typeof eff.effort === 'string' && eff.effort) effectiveEffort = eff.effort
      else if (typeof reqLaunch.effort === 'string' && reqLaunch.effort) effectiveEffort = reqLaunch.effort

      if (typeof disp.status === 'string') {
        if (disp.status === 'dispatched' && !completedAtMs) outcome = 'in_progress'
        else outcome = disp.status
      }
      if (typeof wk.state === 'string' && !workerStatus) workerStatus = wk.state
    }

    if (res.ok && res.data && typeof res.data === 'object') {
      const d = res.data
      if (typeof d.provider === 'string' && d.provider) agent = d.provider
      const statusObj = (d.status && typeof d.status === 'object' ? d.status : {}) as Record<string, unknown>
      const projObj = (d.projection && typeof d.projection === 'object' ? d.projection : {}) as Record<string, unknown>
      const stageObj = (projObj.stage && typeof projObj.stage === 'object' ? projObj.stage : {}) as Record<string, unknown>
      const liveObj = (projObj.liveness && typeof projObj.liveness === 'object' ? projObj.liveness : {}) as Record<string, unknown>
      const resObj = (projObj.resource && typeof projObj.resource === 'object' ? projObj.resource : {}) as Record<string, unknown>

      if (typeof statusObj.worker === 'string') workerStatus = statusObj.worker
      else if (typeof stageObj.worker === 'string') workerStatus = stageObj.worker
      if (typeof projObj.outcome === 'string' && projObj.outcome) outcome = projObj.outcome

      const liveStr = String(statusObj.liveness ?? liveObj.verdict ?? '').toLowerCase()
      if (liveStr === 'live') liveness = 'live'
      else if (liveStr === 'exited') liveness = 'exited'

      if (
        d.archived === true ||
        resObj.releaseState === 'released' ||
        resObj.state === 'released' ||
        statusObj.terminal === 'released'
      ) {
        isReleased = true
      }

      const parsed = parseWorkerReadTranscript(d)
      entries = parsed.entries
      source = parsed.source
    } else if (!res.ok) {
      lastError = res.error
    }
  }

  // 2. Fallback path: `orca agent read <orcaSessionId>` when no dispatchId or empty transcript
  if (entries.length === 0 && orcaSessionId) {
    const agentRes = await readAgentChatHistory(
      { chatId: orcaSessionId, environment: input.environment, limit },
      runner
    )
    if (agentRes.ok && agentRes.entries.length > 0) {
      entries = agentRes.entries
      source = 'agent-read'
      if (agentRes.agent) agent = agentRes.agent
      if (agentRes.turnState === 'working') liveness = 'live'
    } else if (!agentRes.ok && !lastError) {
      lastError = agentRes.error
    }
  }

  // 3. Ensure task prompt context at top & final summary at bottom when long runs truncate earlier turns
  const hasUserMsg = entries.some((e) => e.kind === 'message' && e.role === 'user')
  const taskPrompt = (input.runObjective || input.title || '').trim()
  if (!hasUserMsg && taskPrompt) {
    entries.unshift({ kind: 'message', role: 'user', text: taskPrompt, timestamp: null })
  }

  const lastEntry = entries[entries.length - 1]
  const endsWithAssistant = lastEntry?.kind === 'message' && lastEntry.role === 'assistant'
  const summaryParts = [
    (input.lastSummary || '').trim(),
    input.note && input.note.trim() && input.note.trim() !== (input.lastSummary || '').trim()
      ? `> 备注：${input.note.trim()}`
      : ''
  ].filter(Boolean)
  if (!endsWithAssistant && summaryParts.length > 0) {
    entries.push({ kind: 'message', role: 'assistant', text: summaryParts.join('\n\n'), timestamp: null })
  }

  const settledStates = new Set(['succeeded', 'failed', 'stopped', 'abandoned', 'cancelled', 'completed'])
  const statusLow = (workerStatus || '').toLowerCase()
  const isSettled = settledStates.has(statusLow) || isReleased
  const isLive = !isSettled && (liveness === 'live' || statusLow === 'working' || statusLow === 'ready' || Boolean(input.isActive))

  let canReply = false
  let replyMode: WorkerChatHistoryResult['replyMode'] = 'readonly'
  if (isLive && dispatchId) {
    canReply = true
    replyMode = 'dispatch'
  } else if (!isSettled && orcaSessionId) {
    canReply = true
    replyMode = 'agent'
  } else if (isLive && orcaSessionId) {
    canReply = true
    replyMode = 'agent'
  }

  const turnState: WorkerChatHistoryResult['turnState'] = isLive
    ? 'working'
    : isSettled || entries.length > 0
      ? 'done'
      : 'unknown'

  if (!startedAtMs) {
    const firstTs = entries.find((e) => typeof e.timestamp === 'number' && e.timestamp > 0)?.timestamp
    startedAtMs = firstTs ?? null
  }
  if (!completedAtMs && isSettled) {
    for (let i = entries.length - 1; i >= 0; i--) {
      if (typeof entries[i].timestamp === 'number' && (entries[i].timestamp ?? 0) > 0) {
        completedAtMs = entries[i].timestamp ?? null
        break
      }
    }
  }
  if (!outcome) {
    outcome = isLive ? 'in_progress' : workerStatus || (isSettled ? 'succeeded' : null)
  }

  const liveStats = computeLiveToolStats(entries, isLive || outcome === 'in_progress')

  return {
    ok: entries.length > 0 || !lastError,
    chatId: orcaSessionId || dispatchId || '',
    dispatchId,
    agent,
    turnState,
    entries,
    source,
    workerStatus,
    outcome,
    liveness,
    canReply,
    replyMode,
    startedAtMs,
    completedAtMs,
    effectiveModel,
    effectiveEffort,
    liveStats,
    ...(entries.length === 0 && lastError ? { error: lastError } : {})
  }
}

export async function stopActiveSession(
  input: StopSessionInput,
  runner: OrcaCliRunner = runOrcaJson
): Promise<StopSessionResult> {
  const env =
    input.environment && input.environment !== 'local'
      ? SAFE_SELECTOR_RE.test(input.environment)
        ? input.environment
        : null
      : null
  if (input.environment && input.environment !== 'local' && !env) {
    return { ok: false, message: '无效的环境标识符' }
  }

  if (input.kind === 'worker' && input.dispatchId?.trim()) {
    const args = ['orchestration', 'worker-stop', '--dispatch', input.dispatchId.trim()]
    if (env) args.push('--environment', env)
    const res = await runner<unknown>(args, 12_000)
    return res.ok
      ? { ok: true, message: '已发送 Worker 停止指令' }
      : { ok: false, message: `停止 Worker 失败：${res.error}` }
  }

  if (input.chatId?.trim()) {
    const args = ['agent', 'send', input.chatId.trim(), '请立即停止当前回合执行。', '--now']
    if (env) args.push('--environment', env)
    const res = await runner<unknown>(args, 10_000)
    return res.ok
      ? { ok: true, message: '已通过 --now 发送即时停止指令' }
      : { ok: false, message: `发送停止指令失败：${res.error}` }
  }

  return { ok: false, message: '缺少可停止的会话或 Dispatch ID' }
}

export async function sendWorkerMessage(
  input: SendWorkerMessageInput,
  runner: OrcaCliRunner = runOrcaJson
): Promise<SendChatResult> {
  const text = (input.text || '').trim()
  const dispatchId = (input.dispatchId || '').trim() || null
  const orcaSessionId = (input.orcaSessionId || '').trim() || null
  if (!text) return { ok: false, message: '发送内容不能为空' }

  const env =
    input.environment && input.environment !== 'local'
      ? SAFE_SELECTOR_RE.test(input.environment)
        ? input.environment
        : null
      : null
  if (input.environment && input.environment !== 'local' && !env) {
    return { ok: false, message: '无效的环境标识符' }
  }

  if (dispatchId && (input.isActive !== false || !orcaSessionId)) {
    const firstLine = text.split(/\r?\n/)[0]?.trim() || 'Follow-up'
    const subject = firstLine.length > 48 ? `${firstLine.slice(0, 47)}…` : firstLine
    const args = ['orchestration', 'send']
    if (env) args.push('--environment', env)
    args.push('--to', `dispatch:${dispatchId}`, '--type', 'handoff', '--subject', subject, '--body', text)

    const res = await runner<{ messageId?: string }>(args, 12_000)
    if (res.ok) {
      return { ok: true, message: '已向 Worker 发送指令', requestId: res.data?.messageId }
    }
    if (!orcaSessionId) {
      return { ok: false, message: `发送失败：${res.error}` }
    }
  }

  if (orcaSessionId) {
    return await sendAgentChatMessage(
      { chatId: orcaSessionId, environment: input.environment, text },
      runner
    )
  }

  return { ok: false, message: '该 Worker 当前不可回复（缺少活跃 dispatchId 或会话 ID）' }
}

// ============================================================================
// Secure Local/Remote Image Reading & Chat Attachment Upload
// ============================================================================

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml'
}

const ALLOWED_ATTACHMENT_EXTS = new Set<string>([
  ...Object.keys(IMAGE_MIME_BY_EXT),
  '.pdf',
  '.md',
  '.txt',
  '.json',
  '.csv',
  '.xlsx',
  '.zip'
])

const MAX_READ_IMAGE_BYTES = 5 * 1024 * 1024 // 5 MiB
const MAX_UPLOAD_ATTACHMENT_BYTES = 8 * 1024 * 1024 // 8 MiB
const SAFE_UPLOAD_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/
const MAX_UPLOAD_CHUNKS = 200
const DEFAULT_IMAGE_READ_CHUNK_CHARS = 140 * 1024 // ~140 KB base64 -> well under 256 KiB IPC frame limit
const MAX_SINGLE_IMAGE_RESPONSE_CHARS = 160 * 1024 // ~120 KB raw image returns in 1 shot; larger images auto-chunk
const IMAGE_CHUNK_CACHE_TTL_MS = 60_000
const IMAGE_CHUNK_CACHE_MAX_ENTRIES = 12

interface CachedImageEntry {
  mime: string
  sizeBytes: number
  base64: string
  expiresAt: number
}

const imageReadChunkCache = new Map<string, CachedImageEntry>()

export function resetImageChunkCache(): void {
  imageReadChunkCache.clear()
}

function getCachedImageEntry(cacheKey: string): CachedImageEntry | null {
  const hit = imageReadChunkCache.get(cacheKey)
  if (!hit) return null
  if (hit.expiresAt <= Date.now()) {
    imageReadChunkCache.delete(cacheKey)
    return null
  }
  return hit
}

function setCachedImageEntry(cacheKey: string, entry: Omit<CachedImageEntry, 'expiresAt'>): void {
  if (imageReadChunkCache.size >= IMAGE_CHUNK_CACHE_MAX_ENTRIES) {
    const oldestKey = imageReadChunkCache.keys().next().value
    if (oldestKey) imageReadChunkCache.delete(oldestKey)
  }
  imageReadChunkCache.set(cacheKey, { ...entry, expiresAt: Date.now() + IMAGE_CHUNK_CACHE_TTL_MS })
}

export type RemoteImageReader = (
  env: string,
  absPath: string,
  maxBytes: number
) => Promise<{ ok: true; data: Uint8Array } | { ok: false; error: string }>

export type RemoteAttachmentWriter = (
  env: string,
  stampedFileName: string,
  data: Uint8Array
) => Promise<{ ok: true; path: string } | { ok: false; error: string }>

function normalizeSafeImagePath(rawInput: string): { ok: true; absPath: string; mime: string } | { ok: false; error: string } {
  let raw = (rawInput || '').trim()
  if (!raw) return { ok: false, error: '缺少图片路径' }
  if (/^file:\/\//i.test(raw)) {
    raw = raw.replace(/^file:\/\//i, '')
    try {
      raw = decodeURIComponent(raw)
    } catch {
      return { ok: false, error: '无效的 file:// 路径编码' }
    }
  }
  if (/[\0\r\n]/.test(raw)) {
    return { ok: false, error: '路径包含非法控制字符' }
  }
  if (!raw.startsWith('/')) {
    return { ok: false, error: '仅允许读取绝对路径图片' }
  }
  const segments = raw.split('/')
  if (segments.includes('..')) {
    return { ok: false, error: '拒绝包含 .. 的路径遍历请求' }
  }
  const normalized = path.resolve(raw)
  const ext = path.extname(normalized).toLowerCase()
  const mime = IMAGE_MIME_BY_EXT[ext]
  if (!mime) {
    return { ok: false, error: `不支持的图片格式：${ext || '(无扩展名)'}` }
  }
  return { ok: true, absPath: normalized, mime }
}

export function buildRemoteImageReaderScript(absPath: string, maxBytes: number): string {
  const b64Path = Buffer.from(absPath, 'utf8').toString('base64')
  const safeMax = Math.max(1, Math.floor(Number(maxBytes) || MAX_READ_IMAGE_BYTES))
  return [
    'import base64, os, sys',
    `p = base64.b64decode("${b64Path}").decode("utf-8")`,
    'if not os.path.isfile(p):',
    '    sys.exit(2)',
    `if os.path.getsize(p) > ${safeMax}:`,
    '    sys.exit(3)',
    'with open(p, "rb") as f:',
    '    sys.stdout.write(base64.b64encode(f.read()).decode("ascii"))',
    ''
  ].join('\n')
}

export function buildRemoteAttachmentWriterScript(
  stampedFileName: string,
  data: Uint8Array,
  uploadsDir = '~/.orca/chat-scratch/swarm-uploads'
): string {
  const b64Name = Buffer.from(stampedFileName, 'utf8').toString('base64')
  const b64Dir = Buffer.from(uploadsDir, 'utf8').toString('base64')
  const b64Payload = Buffer.from(data).toString('base64')
  return [
    'import base64, os, sys',
    `name = base64.b64decode("${b64Name}").decode("utf-8")`,
    `raw_dir = base64.b64decode("${b64Dir}").decode("utf-8")`,
    'd = os.path.expanduser(raw_dir)',
    'os.makedirs(d, exist_ok=True)',
    'p = os.path.join(d, os.path.basename(name))',
    `raw = base64.b64decode("${b64Payload}")`,
    'with open(p, "wb") as f:',
    '    f.write(raw)',
    'sys.stdout.write(p)',
    ''
  ].join('\n')
}

function runRemotePythonScript(
  env: string,
  script: string,
  options: { timeoutMs: number; maxStdoutChars?: number }
): Promise<{ code: number | null; stdout: string; stderr: string; error?: string; timedOut?: boolean }> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (res: { code: number | null; stdout: string; stderr: string; error?: string; timedOut?: boolean }) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(res)
    }

    // Pass ONLY shell-safe static arguments; pipe the full Python script via stdin (`python3 -`)
    // so remote zsh/bash never parses quotes/parens and ARG_MAX is never exceeded.
    const child = spawn(
      'ssh',
      ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', env, '/usr/bin/python3', '-'],
      { stdio: ['pipe', 'pipe', 'pipe'] }
    )

    const maxOut = options.maxStdoutChars ?? 16 * 1024 * 1024
    let out = ''
    let errOut = ''
    let overflowed = false

    const timer = setTimeout(() => {
      try { child.kill('SIGKILL') } catch { /* ignore */ }
      finish({ code: null, stdout: out, stderr: errOut, timedOut: true })
    }, options.timeoutMs)

    child.stdin.on?.('error', () => {
      // Ignore EPIPE when ssh exits early; close/error handlers report full stderr
    })
    child.stdout.on('data', (chunk: Uint8Array | string) => {
      const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
      if (out.length + text.length > maxOut) {
        overflowed = true
        try { child.kill('SIGKILL') } catch { /* ignore */ }
        return
      }
      out += text
    })
    child.stderr.on('data', (chunk: Uint8Array | string) => {
      const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
      if (errOut.length < 2048) {
        errOut += text.slice(0, 2048 - errOut.length)
      }
    })
    child.on('error', (err) => {
      finish({ code: null, stdout: out, stderr: errOut, error: err.message })
    })
    child.on('close', (code) => {
      if (overflowed) {
        finish({ code, stdout: '', stderr: errOut, error: '远端返回内容超过体积上限' })
        return
      }
      finish({ code, stdout: out, stderr: errOut })
    })

    try {
      child.stdin.write(script)
      child.stdin.end()
    } catch (err) {
      finish({
        code: null,
        stdout: out,
        stderr: errOut,
        error: err instanceof Error ? err.message : String(err)
      })
    }
  })
}

const defaultRemoteImageReader: RemoteImageReader = async (env, absPath, maxBytes) => {
  const script = buildRemoteImageReaderScript(absPath, maxBytes)
  const res = await runRemotePythonScript(env, script, {
    timeoutMs: 15_000,
    maxStdoutChars: Math.ceil(maxBytes * 1.5) + 4096
  })
  if (res.timedOut) return { ok: false, error: '读取远端图片超时' }
  if (res.error) return { ok: false, error: res.error }
  if (res.code === 2) return { ok: false, error: '远端图片文件不存在' }
  if (res.code === 3) return { ok: false, error: '远端图片超过 5 MiB 上限' }
  if (res.code !== 0) {
    const detail = res.stderr.trim()
    return {
      ok: false,
      error: detail ? `读取远端图片失败 (exit ${res.code}): ${detail}` : `读取远端图片失败 (exit ${res.code})`
    }
  }
  const buf = Buffer.from(res.stdout.trim(), 'base64')
  if (buf.length === 0) return { ok: false, error: '远端图片为空' }
  if (buf.length > maxBytes) return { ok: false, error: '图片超过 5 MiB 上限' }
  return { ok: true, data: buf }
}

export async function readLocalImage(
  input: ReadLocalImageInput,
  remoteReader: RemoteImageReader = defaultRemoteImageReader
): Promise<ReadLocalImageResult> {
  const check = normalizeSafeImagePath(input.path)
  if (!check.ok) return { ok: false, error: check.error }

  const env = (input.environment || 'local').trim()
  if (env !== 'local' && !SAFE_SELECTOR_RE.test(env)) {
    return { ok: false, error: '无效的远端主机名' }
  }

  const requestedChunkIdx =
    typeof input.chunkIndex === 'number' && Number.isInteger(input.chunkIndex) && input.chunkIndex >= 0
      ? input.chunkIndex
      : null
  const chunkChars = Math.min(
    MAX_SINGLE_IMAGE_RESPONSE_CHARS,
    Math.max(16 * 1024, Math.floor(Number(input.chunkSize) || DEFAULT_IMAGE_READ_CHUNK_CHARS))
  )
  const cacheKey = `${env}::${check.absPath}`

  let loaded = requestedChunkIdx !== null ? getCachedImageEntry(cacheKey) : null
  if (!loaded) {
    if (env !== 'local') {
      const remoteRes = await remoteReader(env, check.absPath, MAX_READ_IMAGE_BYTES)
      if (!remoteRes.ok) return { ok: false, error: remoteRes.error }
      const b = Buffer.from(remoteRes.data)
      loaded = {
        mime: check.mime,
        sizeBytes: b.length,
        base64: b.toString('base64'),
        expiresAt: Date.now() + IMAGE_CHUNK_CACHE_TTL_MS
      }
    } else {
      try {
        const st = await fsp.stat(check.absPath)
        if (!st.isFile()) return { ok: false, error: '目标路径不是常规文件' }
        if (st.size > MAX_READ_IMAGE_BYTES) {
          return { ok: false, error: `图片超过 5 MiB 限制 (${Math.round(st.size / 1024)} KB)` }
        }
        const rawBuf = await fsp.readFile(check.absPath)
        const b = Buffer.from(rawBuf)
        loaded = {
          mime: check.mime,
          sizeBytes: b.length,
          base64: b.toString('base64'),
          expiresAt: Date.now() + IMAGE_CHUNK_CACHE_TTL_MS
        }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    }

    if (loaded.base64.length > MAX_SINGLE_IMAGE_RESPONSE_CHARS || requestedChunkIdx !== null) {
      setCachedImageEntry(cacheKey, {
        mime: loaded.mime,
        sizeBytes: loaded.sizeBytes,
        base64: loaded.base64
      })
    }
  }

  // Return chunked slice when caller explicitly requests a chunk OR when image exceeds single IPC response threshold
  if (requestedChunkIdx !== null || loaded.base64.length > MAX_SINGLE_IMAGE_RESPONSE_CHARS) {
    const idx = requestedChunkIdx ?? 0
    const totalChunks = Math.max(1, Math.ceil(loaded.base64.length / chunkChars))
    if (idx >= totalChunks) {
      return { ok: false, error: `图片分片索引越界 (${idx}/${totalChunks})` }
    }
    const start = idx * chunkChars
    const end = Math.min(loaded.base64.length, start + chunkChars)
    return {
      ok: true,
      mime: loaded.mime,
      sizeBytes: loaded.sizeBytes,
      chunked: true,
      chunkIndex: idx,
      totalChunks,
      chunkDataBase64: loaded.base64.slice(start, end)
    }
  }

  return {
    ok: true,
    mime: loaded.mime,
    sizeBytes: loaded.sizeBytes,
    dataUrl: `data:${loaded.mime};base64,${loaded.base64}`
  }
}

export async function readLocalImageChunk(
  input: ReadLocalImageInput,
  remoteReader: RemoteImageReader = defaultRemoteImageReader
): Promise<ReadLocalImageResult> {
  return await readLocalImage({ ...input, chunkIndex: input.chunkIndex ?? 0 }, remoteReader)
}

function sanitizeAttachmentFileName(rawName: string): { ok: true; stampedName: string; isImage: boolean } | { ok: false; error: string } {
  const base = path.basename((rawName || '').replace(/\\/g, '/')).trim()
  if (!base) return { ok: false, error: '缺少附件文件名' }
  const ext = path.extname(base).toLowerCase()
  if (!ALLOWED_ATTACHMENT_EXTS.has(ext)) {
    return { ok: false, error: `不支持的附件扩展名：${ext || '(无扩展名)'}` }
  }
  const stemRaw = base.slice(0, base.length - ext.length)
  const safeStem = stemRaw.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'file'
  const stampedName = `${Date.now()}-${safeStem}${ext}`
  return { ok: true, stampedName, isImage: Boolean(IMAGE_MIME_BY_EXT[ext]) }
}

const defaultRemoteAttachmentWriter: RemoteAttachmentWriter = async (env, stampedFileName, data) => {
  const script = buildRemoteAttachmentWriterScript(stampedFileName, data)
  const res = await runRemotePythonScript(env, script, {
    timeoutMs: 30_000,
    maxStdoutChars: 65_536
  })
  if (res.timedOut) return { ok: false, error: '上传附件到远端超时' }
  if (res.error) return { ok: false, error: res.error }
  if (res.code === 0 && res.stdout.trim()) {
    return { ok: true, path: res.stdout.trim() }
  }
  const detail = res.stderr.trim()
  return {
    ok: false,
    error: detail ? `远端写入失败 (exit ${res.code}): ${detail}` : `远端写入失败 (exit ${res.code})`
  }
}

async function persistAttachmentBuffer(
  env: string,
  stampedName: string,
  isImage: boolean,
  buf: Uint8Array,
  options?: { localUploadsDir?: string; remoteWriter?: RemoteAttachmentWriter }
): Promise<UploadChatAttachmentResult> {
  if (buf.length === 0) return { ok: false, error: '附件解码内容为空' }
  if (buf.length > MAX_UPLOAD_ATTACHMENT_BYTES) {
    return { ok: false, error: `附件超过 8 MiB 上限 (${Math.round(buf.length / 1024)} KB)` }
  }

  if (env !== 'local') {
    if (!SAFE_SELECTOR_RE.test(env)) {
      return { ok: false, error: '无效的远端主机名' }
    }
    const writer = options?.remoteWriter ?? defaultRemoteAttachmentWriter
    const remoteRes = await writer(env, stampedName, buf)
    if (!remoteRes.ok) return { ok: false, error: remoteRes.error }
    return {
      ok: true,
      path: remoteRes.path,
      fileName: stampedName,
      sizeBytes: buf.length,
      isImage
    }
  }

  try {
    const destDir =
      options?.localUploadsDir ?? path.join(os.homedir(), '.orca', 'chat-scratch', 'swarm-uploads')
    await fsp.mkdir(destDir, { recursive: true })
    const destPath = path.join(destDir, stampedName)
    await fsp.writeFile(destPath, buf)
    return {
      ok: true,
      path: destPath,
      fileName: stampedName,
      sizeBytes: buf.length,
      isImage
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function uploadChatAttachment(
  input: UploadChatAttachmentInput,
  options?: { localUploadsDir?: string; chunksBaseDir?: string; remoteWriter?: RemoteAttachmentWriter }
): Promise<UploadChatAttachmentResult> {
  const nameCheck = sanitizeAttachmentFileName(input.fileName)
  if (!nameCheck.ok) return { ok: false, error: nameCheck.error }

  const env = (input.environment || 'local').trim()
  if (env !== 'local' && !SAFE_SELECTOR_RE.test(env)) {
    return { ok: false, error: '无效的远端主机名' }
  }

  const rawB64 = String(input.dataBase64 || '')
    .trim()
    .replace(/^data:[^;]+;base64,/i, '')
    .replace(/\s+/g, '')
  if (!rawB64) return { ok: false, error: '附件内容为空' }

  const totalChunksRaw = input.totalChunks
  const isChunked = typeof totalChunksRaw === 'number' && totalChunksRaw > 1

  // Single-shot upload path (zero extra disk overhead for small attachments)
  if (!isChunked) {
    const buf = Buffer.from(rawB64, 'base64')
    return await persistAttachmentBuffer(env, nameCheck.stampedName, nameCheck.isImage, buf, options)
  }

  // Multi-chunk staged upload path (keeps every IPC payload safely < 105 KB)
  const totalChunks = Math.floor(totalChunksRaw)
  if (!Number.isInteger(totalChunksRaw) || totalChunks < 2 || totalChunks > MAX_UPLOAD_CHUNKS) {
    return { ok: false, error: `无效的分片总数：${String(totalChunksRaw)}` }
  }
  const chunkIndex = input.chunkIndex
  if (typeof chunkIndex !== 'number' || !Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= totalChunks) {
    return { ok: false, error: `无效的分片序号：${String(chunkIndex)}` }
  }
  const uploadId = String(input.uploadId || '').trim()
  if (!SAFE_UPLOAD_ID_RE.test(uploadId)) {
    return { ok: false, error: '无效的分片上传标识 uploadId' }
  }

  const chunksRoot = options?.chunksBaseDir ?? path.join(os.tmpdir(), 'bots-swarm-chunks')
  const stagingDir = path.join(chunksRoot, uploadId)
  const chunkFile = (idx: number) => path.join(stagingDir, `chunk-${String(idx).padStart(4, '0')}.b64`)

  try {
    await fsp.mkdir(stagingDir, { recursive: true })
    await fsp.writeFile(chunkFile(chunkIndex), rawB64, 'utf8')
  } catch (err) {
    return { ok: false, error: `暂存分片 #${chunkIndex} 失败：${err instanceof Error ? err.message : String(err)}` }
  }

  if (chunkIndex < totalChunks - 1) {
    return {
      ok: true,
      accepted: true,
      chunkIndex,
      totalChunks
    }
  }

  // Final chunk arrived: verify all 0..totalChunks-1 chunks, reassemble, persist, and clean temp dir
  try {
    const maxB64Chars = Math.ceil((MAX_UPLOAD_ATTACHMENT_BYTES * 4) / 3) + 1024
    const parts: string[] = []
    let totalChars = 0
    for (let i = 0; i < totalChunks; i++) {
      let part = ''
      try {
        part = await fsp.readFile(chunkFile(i), 'utf8')
      } catch {
        return { ok: false, error: `分片上传不完整：缺少分片 #${i}/${totalChunks}` }
      }
      totalChars += part.length
      if (totalChars > maxB64Chars) {
        return { ok: false, error: `附件超过 8 MiB 上限` }
      }
      parts.push(part)
    }
    const buf = Buffer.from(parts.join(''), 'base64')
    return await persistAttachmentBuffer(env, nameCheck.stampedName, nameCheck.isImage, buf, options)
  } finally {
    await fsp.rm(stagingDir, { recursive: true, force: true }).catch(() => {})
  }
}
