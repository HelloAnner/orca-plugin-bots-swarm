import { execFile } from 'node:child_process'
import { accessSync, constants, existsSync } from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  correlateSwarmSnapshotWithAvatars,
  type CorrelatedSwarmResult,
  type EnvironmentRawBundle,
  type RawAgentListEntry,
  type RawBotChatEntry,
  type RawBotEntry,
  type RawBotItemEntry,
  type RawEnvironmentEntry,
  type RawInboxMessage,
  type RawRunEntry,
  type RawWorkerEntry,
  type RawWorktreeEntry
} from './correlator.ts'
import {
  loadOrcaMascotCatalog,
  probeRemoteHostSsh,
  scanLocalHostProbe,
  type HostProbeResult
} from './subagents.ts'
import type {
  HookSubagentObservation,
  LiveAgentStatusPatch,
  SwarmSettings,
  SwarmSnapshot
} from './types.ts'

const SAFE_ENV_SELECTOR_RE = /^[a-zA-Z0-9._:@-]+$/
const CLI_TIMEOUT_MS = 7500
const CLI_MAX_BUFFER = 10 * 1024 * 1024

let cachedOrcaBin: string | null = null

export function resolveOrcaBin(): string {
  if (cachedOrcaBin) return cachedOrcaBin

  const candidates = [
    process.env.ORCA_CLI_BIN,
    '/Applications/Orca.app/Contents/Resources/bin/orca',
    path.join(os.homedir(), '.orca', 'cli', 'bin', 'orca'),
    '/opt/homebrew/bin/orca',
    '/usr/local/bin/orca'
  ].filter((p): p is string => Boolean(p))

  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) {
        accessSync(candidate, constants.X_OK)
        cachedOrcaBin = candidate
        return candidate
      }
    } catch {
      // Try next
    }
  }

  return 'orca'
}

export function resetOrcaBinCache(): void {
  cachedOrcaBin = null
}

interface OrcaEnvelope<T> {
  ok?: boolean
  result?: T
  error?: { code?: string; message?: string }
}

export async function runOrcaJson<T>(
  args: readonly string[],
  timeoutMs = CLI_TIMEOUT_MS
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  const bin = resolveOrcaBin()
  return await new Promise((resolve) => {
    execFile(
      bin,
      [...args, '--json'],
      {
        timeout: timeoutMs,
        maxBuffer: CLI_MAX_BUFFER,
        env: {
          ...process.env,
          PATH: `${path.join(os.homedir(), '.orca', 'cli', 'bin')}:/Applications/Orca.app/Contents/Resources/bin:/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ''}`
        }
      },
      (err, stdout, stderr) => {
        const text = (stdout || '').trim()
        if (text) {
          try {
            const parsed = JSON.parse(text) as OrcaEnvelope<T>
            if (parsed.ok && parsed.result !== undefined) {
              resolve({ ok: true, data: parsed.result })
              return
            }
            if (parsed.error?.message) {
              resolve({ ok: false, error: parsed.error.message })
              return
            }
          } catch {
            // Fall through to error handling
          }
        }
        const msg = err?.message || stderr.trim() || 'Orca CLI returned empty output'
        resolve({ ok: false, error: msg })
      }
    )
  })
}

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let nextIdx = 0

  async function worker(): Promise<void> {
    while (nextIdx < items.length) {
      const idx = nextIdx++
      results[idx] = await fn(items[idx])
    }
  }

  const count = Math.min(Math.max(1, limit), items.length)
  const runners: Promise<void>[] = []
  for (let i = 0; i < count; i++) runners.push(worker())
  await Promise.all(runners)
  return results
}

function getLocalHostLabel(): string {
  const raw = os.hostname().replace(/\.local$/i, '').trim()
  return raw || 'local'
}

export async function collectSwarmSnapshot(options: {
  settings: SwarmSettings
  liveAgentPatches: LiveAgentStatusPatch[]
  hookSubagents: HookSubagentObservation[]
}): Promise<CorrelatedSwarmResult> {
  const warnings: string[] = []
  const localHost = getLocalHostLabel()

  const [envRes, botsRes] = await Promise.all([
    runOrcaJson<{ environments?: RawEnvironmentEntry[] }>(['environment', 'list']),
    runOrcaJson<{ bots?: RawBotEntry[]; unreachable?: unknown[] }>(['bot', 'list'])
  ])

  const rawEnvironments: RawEnvironmentEntry[] = envRes.ok ? envRes.data.environments ?? [] : []
  if (!envRes.ok) warnings.push(`environment list: ${envRes.error}`)

  const rawBots: RawBotEntry[] = botsRes.ok ? botsRes.data.bots ?? [] : []
  if (!botsRes.ok) warnings.push(`bot list: ${botsRes.error}`)

  // Build deduplicated environment list: always include 'local', plus paired environments & bot servers
  const envDescriptors = new Map<string, { id: string; name: string; isLocal: boolean }>()
  envDescriptors.set('local', { id: 'local', name: 'local', isLocal: true })

  for (const e of rawEnvironments) {
    if (e.name && SAFE_ENV_SELECTOR_RE.test(e.name)) {
      envDescriptors.set(e.name, { id: e.id || e.name, name: e.name, isLocal: false })
    }
  }
  for (const b of rawBots) {
    const sel = b.server?.on || b.server?.name
    if (sel && SAFE_ENV_SELECTOR_RE.test(sel) && !envDescriptors.has(sel)) {
      envDescriptors.set(sel, { id: sel, name: sel, isLocal: false })
    }
  }

  // Group bots by environment
  const botsByEnv = new Map<string, RawBotEntry[]>()
  for (const b of rawBots) {
    const env = b.server?.on || b.server?.name || 'local'
    const list = botsByEnv.get(env) ?? []
    list.push(b)
    botsByEnv.set(env, list)
  }

  // Collect per-environment orchestration + worktree + agent + bot chats/items in bounded concurrency
  const envList = Array.from(envDescriptors.values())
  const envBundles = await mapWithConcurrency(envList, 3, async (envDesc): Promise<EnvironmentRawBundle> => {
    const envFlag = envDesc.isLocal ? [] : ['--environment', envDesc.name]
    const [runsRes, workersRes, wtRes, agentsRes, inboxRes] = await Promise.all([
      runOrcaJson<{ runs?: RawRunEntry[] }>(['orchestration', 'run-list', ...envFlag]),
      runOrcaJson<{ workers?: RawWorkerEntry[] }>(['orchestration', 'worker-list', ...envFlag]),
      runOrcaJson<{ worktrees?: RawWorktreeEntry[] }>(['worktree', 'ps', ...envFlag]),
      runOrcaJson<{ agents?: RawAgentListEntry[] }>(['agent', 'list', ...envFlag]),
      runOrcaJson<{ messages?: RawInboxMessage[] }>(['orchestration', 'inbox', ...envFlag])
    ])

    const envBots = botsByEnv.get(envDesc.name) ?? []
    const botChats: Record<string, RawBotChatEntry[]> = {}
    const botItems: Record<string, RawBotItemEntry[]> = {}

    await mapWithConcurrency(envBots, 4, async (bot) => {
      const [chatsRes, itemsRes] = await Promise.all([
        runOrcaJson<{ chats?: RawBotChatEntry[] }>(['bot', 'chats', '--bot', bot.name, ...envFlag]),
        runOrcaJson<{ items?: RawBotItemEntry[] }>(['bot', 'item', 'list', '--bot', bot.name, ...envFlag])
      ])
      botChats[bot.name] = chatsRes.ok ? chatsRes.data.chats ?? [] : []
      botItems[bot.name] = itemsRes.ok ? itemsRes.data.items ?? [] : []
    })

    const anyReachable =
      runsRes.ok || workersRes.ok || wtRes.ok || agentsRes.ok || inboxRes.ok || envBots.length > 0
    const firstErr = !anyReachable
      ? wtRes.ok === false
        ? wtRes.error
        : workersRes.ok === false
          ? workersRes.error
          : undefined
      : undefined

    return {
      environment: envDesc.name,
      envId: envDesc.id,
      isLocal: envDesc.isLocal,
      reachable: anyReachable,
      error: firstErr,
      runs: runsRes.ok ? runsRes.data.runs ?? [] : [],
      workers: workersRes.ok ? workersRes.data.workers ?? [] : [],
      worktrees: wtRes.ok ? wtRes.data.worktrees ?? [] : [],
      agents: agentsRes.ok ? agentsRes.data.agents ?? [] : [],
      inbox: inboxRes.ok ? inboxRes.data.messages ?? [] : [],
      botChats,
      botItems
    }
  })

  // Probe local filesystem metadata + subagents + runtime Orca mascot artwork, and optionally non-blocking SSH probes
  const hostProbes: Record<string, HostProbeResult> = {}
  const [mascotCatalog] = await Promise.all([
    loadOrcaMascotCatalog(),
    scanLocalHostProbe(localHost).then((res) => {
      hostProbes.local = res
    }),
    ...(options.settings.enableRemoteSshProbe
      ? envList
          .filter((e) => !e.isLocal)
          .map((envDesc) =>
            probeRemoteHostSsh(envDesc.name).then((res) => {
              if (res) hostProbes[envDesc.name] = res
            })
          )
      : [])
  ])

  return correlateSwarmSnapshotWithAvatars({
    localHost,
    rawBots,
    rawEnvironments,
    envBundles,
    hostProbes,
    mascotCatalog,
    liveAgentPatches: options.liveAgentPatches,
    hookSubagents: options.hookSubagents,
    warnings
  })
}

export async function openBotChatInOrca(params: {
  botName: string
  chatId: string
  environment?: string
}): Promise<{ ok: boolean; message: string }> {
  const args = ['bot', 'chats', 'open', params.chatId, '--bot', params.botName, '--focus']
  if (params.environment && params.environment !== 'local') {
    if (!SAFE_ENV_SELECTOR_RE.test(params.environment)) {
      return { ok: false, message: 'Invalid environment selector' }
    }
    args.push('--environment', params.environment)
  }
  const res = await runOrcaJson<unknown>(args, 6000)
  return res.ok
    ? { ok: true, message: `Opened chat for ${params.botName}` }
    : { ok: false, message: res.error }
}
