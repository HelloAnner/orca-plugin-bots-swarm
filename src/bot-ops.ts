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
  CreateBotOfferInput,
  CreateBotOfferResult,
  EdgeHandshakeConfirmResult,
  EdgeHandshakePreviewInput,
  EdgeHandshakePreviewResult,
  HandshakeMessagePreview,
  InstalledAgentOption,
  MutateBotToolInput,
  NativeUiTriggerInput,
  NativeUiTriggerResult,
  ReadChatInput,
  SaveBotFileInput,
  SendChatInput,
  SendChatResult,
  UpdateBotConfigInput
} from './protocol.ts'
import type { AgentChatHistoryResult, ChatTranscriptEntry, EdgeRelationKind } from './types.ts'

export type OrcaCliRunner = <T>(
  args: readonly string[],
  timeoutMs?: number
) => Promise<{ ok: true; data: T } | { ok: false; error: string }>

const SAFE_SELECTOR_RE = /^[a-zA-Z0-9._:@-]+$/
const SAFE_AGENT_ID_RE = /^[a-zA-Z0-9._-]+$/
const SAFE_EFFORT_RE = /^[a-zA-Z0-9._-]+$/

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

export function resetComputerUseCache(): void {
  cachedComputerStatus = null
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
    cachedComputerStatus = { value: val, expiresAt: now + 30_000 }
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
  cachedComputerStatus = { value: val, expiresAt: now + 15_000 }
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
  runner: OrcaCliRunner = runOrcaJson
): Promise<AgentsAndModelsResult> {
  const env = params?.environment && params.environment !== 'local' && SAFE_SELECTOR_RE.test(params.environment)
    ? params.environment
    : null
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
    params?.agent && SAFE_AGENT_ID_RE.test(params.agent)
      ? params.agent
      : agents.find((a) => a.isDefault)?.id || agents[0]?.id || 'antigravity'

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

  return {
    ok: installedRes.ok || models.length > 0,
    agents,
    models,
    selectedAgent,
    error
  }
}

export async function createBotViaOfficialCli(
  input: CreateBotOfferInput,
  runner: OrcaCliRunner = runOrcaJson
): Promise<CreateBotOfferResult> {
  const name = input.name.trim()
  const purpose = input.purpose.trim()
  if (!name || !purpose) {
    return {
      ok: false,
      channel: 'fallback',
      message: '请填写 Bot 名称与职责说明（Purpose）'
    }
  }

  const args = ['bot', 'create', '--offer', '--name', name, '--purpose', purpose]
  if (
    input.targetEnvironment &&
    input.targetEnvironment !== 'local' &&
    SAFE_SELECTOR_RE.test(input.targetEnvironment)
  ) {
    args.push('--on', input.targetEnvironment)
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

  const entries: ChatTranscriptEntry[] = (res.data.entries ?? []).map((e) => {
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

  const stateStr = (res.data.state ?? '').toLowerCase()
  const turnState: AgentChatHistoryResult['turnState'] =
    stateStr === 'working' ? 'working' : stateStr === 'done' ? 'done' : 'unknown'

  return {
    ok: true,
    chatId: res.data.orcaSessionId || chatId,
    agent: res.data.agent || '',
    turnState,
    entries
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
