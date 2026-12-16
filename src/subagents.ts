import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import * as fsp from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { Buffer } from 'node:buffer'
import type { SubagentNode } from './types.ts'

export interface LocalBotMetadata {
  id: string | null
  name: string | null
  dirName: string
  dirPath: string
  avatar: string | null
  avatarDataUri: string | null
  soulPreview: string | null
  soulSummary: string | null
  agent: string | null
}

export interface DiscoveredSubagentRecord extends SubagentNode {
  sessionHashSignature: string | null
  parentPaneHint: string | null
  cwdHint: string | null
}

export interface HostProbeResult {
  host: string
  bots: LocalBotMetadata[]
  subagents: DiscoveredSubagentRecord[]
  probedAt: number
}

const SAFE_SSH_HOST_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/
const MAX_AVATAR_BYTES = 160 * 1024
const MAX_TRANSCRIPT_TAIL_BYTES = 384 * 1024
const MAX_AGY_FILES = 36
const RECENT_WINDOW_MS = 36 * 60 * 60 * 1000

export interface OrcaMascotCatalog {
  assetsDir: string | null
  /** Map of uppercase mascot ID (e.g. "K2", "O1") -> data URL */
  byId: Record<string, string>
  ids: string[]
}

let cachedMascotCatalog: OrcaMascotCatalog | null = null

export function resetMascotCatalogCache(): void {
  cachedMascotCatalog = null
}

function getCandidateOrcaAssetsDirs(): string[] {
  const procWithRes = process as unknown as { resourcesPath?: string }
  const dirs: string[] = []
  if (process.env.ORCA_ASSETS_DIR) dirs.push(process.env.ORCA_ASSETS_DIR)
  if (typeof procWithRes.resourcesPath === 'string' && procWithRes.resourcesPath) {
    dirs.push(path.join(procWithRes.resourcesPath, 'app.asar.unpacked', 'out', 'renderer', 'assets'))
    dirs.push(path.join(procWithRes.resourcesPath, 'out', 'renderer', 'assets'))
  }
  dirs.push(
    '/Applications/Orca.app/Contents/Resources/app.asar.unpacked/out/renderer/assets',
    path.join(os.homedir(), 'Applications', 'Orca.app', 'Contents', 'Resources', 'app.asar.unpacked', 'out', 'renderer', 'assets')
  )
  return dirs
}

/**
 * Dynamically reads Orca's installed desktop mascot artwork at runtime (never committed to Git).
 * Matches `<ID>-<hash>.webp` (preferring crisp WebP portrait over `-cut-`/`-rim-` variants) or `.svg`.
 */
export async function loadOrcaMascotCatalog(overrideDir?: string): Promise<OrcaMascotCatalog> {
  if (!overrideDir && cachedMascotCatalog) return cachedMascotCatalog

  const dirs = overrideDir ? [overrideDir] : getCandidateOrcaAssetsDirs()
  let assetsDir: string | null = null
  for (const dir of dirs) {
    if (existsSync(dir)) {
      assetsDir = dir
      break
    }
  }

  if (!assetsDir) {
    const empty: OrcaMascotCatalog = { assetsDir: null, byId: {}, ids: [] }
    if (!overrideDir) cachedMascotCatalog = empty
    return empty
  }

  const webpFiles = new Map<string, string>()
  const svgFiles = new Map<string, string>()
  try {
    const files = await fsp.readdir(assetsDir)
    for (const file of files) {
      // Match mascot IDs like A1-DvApH1kv.webp, K2-CFNyEEGS.webp, O1-BGtgsd1a.svg
      // Exclude -cut- and -rim- derivative files
      const m = file.match(/^([A-Z][0-9]{1,2})-(?!cut-|rim-)([A-Za-z0-9_-]+)\.(webp|svg|png)$/i)
      if (!m) continue
      const mascotId = m[1].toUpperCase()
      const ext = m[3].toLowerCase()
      if (ext === 'webp' || ext === 'png') {
        if (!webpFiles.has(mascotId)) webpFiles.set(mascotId, path.join(assetsDir, file))
      } else if (ext === 'svg') {
        if (!svgFiles.has(mascotId)) svgFiles.set(mascotId, path.join(assetsDir, file))
      }
    }
  } catch {
    const empty: OrcaMascotCatalog = { assetsDir, byId: {}, ids: [] }
    if (!overrideDir) cachedMascotCatalog = empty
    return empty
  }

  const allIds = Array.from(new Set([...webpFiles.keys(), ...svgFiles.keys()])).sort()
  const byId: Record<string, string> = {}

  for (const id of allIds) {
    const chosen = webpFiles.get(id) ?? svgFiles.get(id)
    if (!chosen) continue
    try {
      const st = await fsp.stat(chosen)
      if (!st.isFile() || st.size <= 0 || st.size > MAX_AVATAR_BYTES) continue
      const bytes = await fsp.readFile(chosen)
      const ext = path.extname(chosen).toLowerCase()
      const mime =
        ext === '.webp' ? 'image/webp' : ext === '.png' ? 'image/png' : 'image/svg+xml'
      byId[id] = `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`
    } catch {
      // Skip unreadable file
    }
  }

  const catalog: OrcaMascotCatalog = { assetsDir, byId, ids: Object.keys(byId).sort() }
  if (!overrideDir) cachedMascotCatalog = catalog
  return catalog
}

export function resolveMascotDataUri(
  avatarValue: string | null | undefined,
  catalog: OrcaMascotCatalog | undefined
): string | null {
  if (!catalog || catalog.ids.length === 0) return null
  if (avatarValue) {
    const normalized = avatarValue.trim().replace(/^mascot:/i, '').toUpperCase()
    if (catalog.byId[normalized]) return catalog.byId[normalized]
  }
  return null
}

/**
 * Orca's `paneKey` for structured sessions looks like:
 *   structured-agent-session-<orcaSessionId>:<uuid>
 * And `~/.orca/agy-sessions/<32-hex>` shares the exact first 12 hex + last 12 hex
 * with `<uuid>` (only UUID version/variant nibbles at positions 12..19 differ).
 */
export function toSessionHashSignature(raw: string | null | undefined): string | null {
  if (!raw) return null
  const hex = raw.replace(/[^0-9a-fA-F]/g, '').toLowerCase()
  if (hex.length !== 32) return null
  return `${hex.slice(0, 12)}:${hex.slice(20, 32)}`
}

export function extractPaneSessionSignature(paneKey: string | null | undefined): string | null {
  if (!paneKey) return null
  const idx = paneKey.lastIndexOf(':')
  const tail = idx >= 0 ? paneKey.slice(idx + 1) : paneKey
  return toSessionHashSignature(tail)
}

export function extractOrcaSessionIdFromPaneKey(paneKey: string | null | undefined): string | null {
  if (!paneKey) return null
  const m = paneKey.match(/structured-agent-session-([0-9a-fA-F-]{36})/)
  return m ? m[1] : null
}

function unquoteArg(val: unknown): string {
  if (typeof val !== 'string') return val == null ? '' : String(val)
  const trimmed = val.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    try {
      const parsed = JSON.parse(trimmed)
      if (typeof parsed === 'string') return parsed
    } catch {
      return trimmed.slice(1, -1)
    }
  }
  return trimmed
}

function truncateText(text: string | null | undefined, maxLen: number): string | null {
  if (!text) return null
  const cleaned = text.replace(/\s+/g, ' ').trim()
  if (!cleaned) return null
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned
}

export function extractSoulSummary(soulMarkdown: string): { preview: string; summary: string | null } {
  const lines = soulMarkdown.split(/\r?\n/)
  const preview = soulMarkdown.trim().slice(0, 1600)
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#') || line.startsWith('---') || line.startsWith('>')) continue
    if (line.startsWith('- ') || line.startsWith('* ')) {
      return { preview, summary: truncateText(line.slice(2), 140) }
    }
    return { preview, summary: truncateText(line, 140) }
  }
  return { preview, summary: null }
}

async function readTailUtf8(filePath: string, maxBytes: number): Promise<string> {
  const fh = await fsp.open(filePath, 'r')
  try {
    const st = await fh.stat()
    const start = Math.max(0, st.size - maxBytes)
    const length = Math.min(st.size, maxBytes)
    if (length <= 0) return ''
    const buf = Buffer.alloc(length)
    const { bytesRead } = await fh.read(buf, 0, length, start)
    return buf.toString('utf8', 0, bytesRead)
  } finally {
    await fh.close()
  }
}

async function readHeadUtf8(filePath: string, maxBytes: number): Promise<string> {
  const fh = await fsp.open(filePath, 'r')
  try {
    const st = await fh.stat()
    const length = Math.min(st.size, maxBytes)
    if (length <= 0) return ''
    const buf = Buffer.alloc(length)
    const { bytesRead } = await fh.read(buf, 0, length, 0)
    return buf.toString('utf8', 0, bytesRead)
  } finally {
    await fh.close()
  }
}

export async function scanLocalBotMetadata(botsDir?: string): Promise<LocalBotMetadata[]> {
  const root = botsDir ?? path.join(os.homedir(), '.orca', 'bots')
  if (!existsSync(root)) return []

  const results: LocalBotMetadata[] = []
  let entries
  try {
    entries = await fsp.readdir(root, { withFileTypes: true })
  } catch {
    return []
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const dirPath = path.join(root, entry.name)
    let id: string | null = null
    let name: string | null = null
    let avatar: string | null = null
    let agent: string | null = null
    let avatarDataUri: string | null = null
    let soulPreview: string | null = null
    let soulSummary: string | null = null

    try {
      const botJsonText = await fsp.readFile(path.join(dirPath, 'bot.json'), 'utf8')
      const parsed = JSON.parse(botJsonText) as Record<string, unknown>
      if (typeof parsed.id === 'string') id = parsed.id
      if (typeof parsed.name === 'string') name = parsed.name
      if (typeof parsed.avatar === 'string') avatar = parsed.avatar
      if (typeof parsed.agent === 'string') agent = parsed.agent
    } catch {
      // Optional bot.json
    }

    for (const candidate of ['avatar.png', 'avatar.webp', 'avatar.jpg', 'avatar.jpeg']) {
      const imgPath = path.join(dirPath, candidate)
      try {
        const st = await fsp.stat(imgPath)
        if (st.isFile() && st.size > 0 && st.size <= MAX_AVATAR_BYTES) {
          const rawBytes = await fsp.readFile(imgPath)
          const ext = path.extname(candidate).toLowerCase()
          const mime =
            ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg'
          avatarDataUri = `data:${mime};base64,${Buffer.from(rawBytes).toString('base64')}`
          break
        }
      } catch {
        // Not present
      }
    }

    try {
      const soulText = await fsp.readFile(path.join(dirPath, 'SOUL.md'), 'utf8')
      const extracted = extractSoulSummary(soulText)
      soulPreview = extracted.preview
      soulSummary = extracted.summary
    } catch {
      // Optional SOUL.md
    }

    results.push({
      id,
      name,
      dirName: entry.name,
      dirPath,
      avatar,
      avatarDataUri,
      soulPreview,
      soulSummary,
      agent
    })
  }

  return results
}

export function parseAgyTranscriptContent(
  content: string,
  sessionHash: string,
  host: string,
  fileMtimeMs: number,
  nowMs = Date.now()
): DiscoveredSubagentRecord[] {
  const sig = toSessionHashSignature(sessionHash)
  const lines = content.split(/\r?\n/)
  const found: DiscoveredSubagentRecord[] = []
  const byRoleKey = new Map<string, DiscoveredSubagentRecord>()
  const convIdToRecord = new Map<string, DiscoveredSubagentRecord>()

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line || !line.startsWith('{')) continue
    if (
      !line.includes('invoke_subagent') &&
      !line.includes('send_message') &&
      !line.includes('conversationId') &&
      !line.includes('SUBAGENT')
    ) {
      continue
    }

    let obj: Record<string, unknown>
    try {
      obj = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }

    const createdMs =
      typeof obj.created_at === 'string' ? Date.parse(obj.created_at) || fileMtimeMs : fileMtimeMs
    const toolCalls = Array.isArray(obj.tool_calls) ? obj.tool_calls : []

    for (let t = 0; t < toolCalls.length; t++) {
      const tc = toolCalls[t] as Record<string, unknown>
      if (!tc || typeof tc.name !== 'string') continue
      const args = (tc.args && typeof tc.args === 'object' ? tc.args : {}) as Record<string, unknown>

      if (tc.name === 'invoke_subagent' || tc.name === 'Agent' || tc.name === 'Task') {
        const role =
          truncateText(
            unquoteArg(args.Role ?? args.role ?? args.description ?? args.TypeName ?? args.subagent_type),
            44
          ) || 'Subagent'
        const typeName =
          truncateText(unquoteArg(args.TypeName ?? args.subagent_type ?? args.type), 32) || 'subagent'
        const modelRaw = unquoteArg(args.Model ?? args.model)
        const model = modelRaw && modelRaw !== 'inherit' ? modelRaw : null
        const promptExcerpt = truncateText(unquoteArg(args.Prompt ?? args.prompt), 180)
        const recId = `sub:agy:${sessionHash.slice(0, 10)}:${i}:${t}`

        const ageMs = nowMs - createdMs
        const record: DiscoveredSubagentRecord = {
          id: recId,
          parentWorkerId: null,
          parentBotKey: null,
          parentSessionId: null,
          role,
          typeName,
          model,
          status: ageMs < 4 * 60 * 1000 && nowMs - fileMtimeMs < 90 * 1000 ? 'working' : 'done',
          source: 'agy-transcript',
          host,
          startedAt: createdMs,
          updatedAt: createdMs,
          promptExcerpt,
          recentTool: tc.name,
          conversationId: null,
          sessionHashSignature: sig,
          parentPaneHint: null,
          cwdHint: null
        }

        found.push(record)
        byRoleKey.set(role.toLowerCase(), record)
      } else if (tc.name === 'send_message') {
        const recipient = unquoteArg(args.Recipient ?? args.recipient)
        const message = truncateText(unquoteArg(args.Message ?? args.message), 120)
        const hit = convIdToRecord.get(recipient)
        if (hit) {
          hit.updatedAt = Math.max(hit.updatedAt ?? 0, createdMs)
          hit.recentTool = message ? `send_message: ${message}` : 'send_message'
        }
      }
    }

    // Check tool response lines mentioning conversationId for previously invoked subagent
    const textCandidate =
      typeof obj.response === 'string'
        ? obj.response
        : typeof obj.output === 'string'
          ? obj.output
          : typeof obj.content === 'string'
            ? obj.content
            : ''
    if (textCandidate && textCandidate.includes('conversationId') && found.length > 0) {
      const m = textCandidate.match(/conversationId["']?\s*[:=]\s*["']?([0-9a-fA-F-]{8,64})/i)
      if (m) {
        const last = found[found.length - 1]
        last.conversationId = m[1]
        convIdToRecord.set(m[1], last)
      }
    }

    // If a subsequent message arrives from a subagent, mark it done
    if (obj.source === 'SYSTEM' || obj.type === 'TOOL_RESULT' || obj.type === 'USER_INPUT') {
      const rawStr = JSON.stringify(obj)
      for (const [cid, rec] of convIdToRecord.entries()) {
        if (rawStr.includes(cid)) {
          rec.updatedAt = Math.max(rec.updatedAt ?? 0, createdMs)
          if (rawStr.toLowerCase().includes('completed') || rawStr.toLowerCase().includes('finished')) {
            rec.status = 'done'
          }
        }
      }
    }
  }

  return found
}

export function parseClaudeSubagentMeta(
  metaRaw: string,
  jsonlTail: string,
  filePath: string,
  host: string,
  mtimeMs: number,
  nowMs = Date.now()
): DiscoveredSubagentRecord | null {
  let meta: Record<string, unknown>
  try {
    meta = JSON.parse(metaRaw) as Record<string, unknown>
  } catch {
    return null
  }

  const baseName = path.basename(filePath).replace(/\.meta\.json$/i, '')
  const role =
    truncateText(
      String(meta.description ?? meta.name ?? meta.agentType ?? meta.subagent_type ?? baseName),
      44
    ) || 'Claude Subagent'
  const typeName =
    truncateText(String(meta.agentType ?? meta.subagent_type ?? meta.type ?? 'claude-subagent'), 32) ||
    'claude-subagent'
  const model = typeof meta.model === 'string' ? meta.model : null
  const parentSessionId =
    typeof meta.parentSessionId === 'string'
      ? meta.parentSessionId
      : typeof meta.sessionId === 'string'
        ? meta.sessionId
        : null

  let promptExcerpt: string | null = null
  let recentTool: string | null = null
  let cwdHint: string | null = typeof meta.cwd === 'string' ? meta.cwd : null

  if (jsonlTail) {
    const lines = jsonlTail.split(/\r?\n/).filter((l) => l.trim().startsWith('{'))
    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 12); i--) {
      try {
        const entry = JSON.parse(lines[i]) as Record<string, unknown>
        if (!cwdHint && typeof entry.cwd === 'string') cwdHint = entry.cwd
        if (!recentTool && typeof entry.tool === 'string') recentTool = entry.tool
        if (!promptExcerpt && typeof entry.summary === 'string') {
          promptExcerpt = truncateText(entry.summary, 160)
        }
      } catch {
        // Ignore partial line
      }
    }
  }

  const isRecent = nowMs - mtimeMs < 90 * 1000
  return {
    id: `sub:claude:${baseName}`,
    parentWorkerId: null,
    parentBotKey: null,
    parentSessionId,
    role,
    typeName,
    model,
    status: isRecent ? 'working' : 'done',
    source: 'claude-log',
    host,
    startedAt: typeof meta.createdAt === 'number' ? meta.createdAt : mtimeMs,
    updatedAt: mtimeMs,
    promptExcerpt,
    recentTool,
    conversationId: baseName,
    sessionHashSignature: null,
    parentPaneHint: null,
    cwdHint
  }
}

export function parseCodexRolloutHeadTail(
  headText: string,
  tailText: string,
  filePath: string,
  host: string,
  mtimeMs: number,
  nowMs = Date.now()
): DiscoveredSubagentRecord | null {
  const headLines = headText.split(/\r?\n/)
  let parentThreadId: string | null = null
  let role: string | null = null
  let model: string | null = null
  let cwdHint: string | null = null
  let threadId: string | null = null

  for (const rawLine of headLines.slice(0, 12)) {
    const line = rawLine.trim()
    if (!line.startsWith('{')) continue
    try {
      const obj = JSON.parse(line) as Record<string, unknown>
      const payload = (obj.payload && typeof obj.payload === 'object'
        ? obj.payload
        : obj) as Record<string, unknown>
      if (obj.type === 'session_meta' || payload.parent_thread_id || payload.source) {
        if (typeof payload.parent_thread_id === 'string') {
          parentThreadId = payload.parent_thread_id
        }
        const src = payload.source as Record<string, unknown> | undefined
        if (!parentThreadId && src && typeof src.subagent === 'object' && src.subagent) {
          const sa = src.subagent as Record<string, unknown>
          if (typeof sa.thread_spawn === 'object' && sa.thread_spawn) {
            const ts = sa.thread_spawn as Record<string, unknown>
            if (typeof ts.parent_thread_id === 'string') parentThreadId = ts.parent_thread_id
            if (typeof ts.agent_role === 'string') role = ts.agent_role
          }
        }
        if (typeof payload.id === 'string') threadId = payload.id
        if (typeof payload.cwd === 'string') cwdHint = payload.cwd
        if (typeof payload.model === 'string') model = payload.model
        if (!role && typeof payload.agent_role === 'string') role = payload.agent_role
      }
    } catch {
      // Ignore malformed line
    }
  }

  if (!parentThreadId) return null

  let recentTool: string | null = null
  let promptExcerpt: string | null = null
  for (const rawLine of tailText.split(/\r?\n/).reverse().slice(0, 16)) {
    const line = rawLine.trim()
    if (!line.startsWith('{')) continue
    try {
      const obj = JSON.parse(line) as Record<string, unknown>
      const payload = (obj.payload && typeof obj.payload === 'object'
        ? obj.payload
        : obj) as Record<string, unknown>
      if (!recentTool && typeof payload.name === 'string') recentTool = payload.name
      if (!promptExcerpt && typeof payload.message === 'string') {
        promptExcerpt = truncateText(payload.message, 160)
      }
    } catch {
      // Ignore
    }
  }

  const baseName = threadId ?? path.basename(filePath, '.jsonl')
  return {
    id: `sub:codex:${baseName}`,
    parentWorkerId: null,
    parentBotKey: null,
    parentSessionId: parentThreadId,
    role: truncateText(role ?? 'Codex Subagent', 44) || 'Codex Subagent',
    typeName: 'codex-subagent',
    model,
    status: nowMs - mtimeMs < 90 * 1000 ? 'working' : 'done',
    source: 'codex-log',
    host,
    startedAt: mtimeMs,
    updatedAt: mtimeMs,
    promptExcerpt,
    recentTool,
    conversationId: threadId,
    sessionHashSignature: null,
    parentPaneHint: null,
    cwdHint
  }
}

async function scanAgyTranscripts(homeDir: string, host: string): Promise<DiscoveredSubagentRecord[]> {
  const agyRoot = path.join(homeDir, '.orca', 'agy-sessions')
  if (!existsSync(agyRoot)) return []

  const now = Date.now()
  const candidates: Array<{ filePath: string; sessionHash: string; mtimeMs: number }> = []

  try {
    const sessionDirs = await fsp.readdir(agyRoot, { withFileTypes: true })
    for (const sDir of sessionDirs) {
      if (!sDir.isDirectory()) continue
      const brainDir = path.join(agyRoot, sDir.name, 'brain')
      let convDirs
      try {
        convDirs = await fsp.readdir(brainDir, { withFileTypes: true })
      } catch {
        continue
      }
      for (const cDir of convDirs) {
        if (!cDir.isDirectory()) continue
        const transcriptPath = path.join(brainDir, cDir.name, '.system_generated', 'logs', 'transcript.jsonl')
        try {
          const st = await fsp.stat(transcriptPath)
          if (st.isFile() && now - st.mtimeMs <= RECENT_WINDOW_MS) {
            candidates.push({ filePath: transcriptPath, sessionHash: sDir.name, mtimeMs: st.mtimeMs })
          }
        } catch {
          // No transcript
        }
      }
    }
  } catch {
    return []
  }

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs)
  const records: DiscoveredSubagentRecord[] = []

  for (const item of candidates.slice(0, MAX_AGY_FILES)) {
    try {
      const tail = await readTailUtf8(item.filePath, MAX_TRANSCRIPT_TAIL_BYTES)
      if (!tail.includes('invoke_subagent') && !tail.includes('"Agent"') && !tail.includes('"Task"')) {
        continue
      }
      const parsed = parseAgyTranscriptContent(tail, item.sessionHash, host, item.mtimeMs, now)
      records.push(...parsed)
    } catch {
      // Skip unreadable file
    }
  }

  return records
}

async function scanClaudeSubagents(homeDir: string, host: string): Promise<DiscoveredSubagentRecord[]> {
  const roots = [path.join(homeDir, '.claude', 'projects')]
  const records: DiscoveredSubagentRecord[] = []
  const now = Date.now()

  for (const projectsRoot of roots) {
    if (!existsSync(projectsRoot)) continue
    let projects
    try {
      projects = await fsp.readdir(projectsRoot, { withFileTypes: true })
    } catch {
      continue
    }

    for (const proj of projects.slice(0, 40)) {
      if (!proj.isDirectory()) continue
      const projDir = path.join(projectsRoot, proj.name)
      let sessions
      try {
        sessions = await fsp.readdir(projDir, { withFileTypes: true })
      } catch {
        continue
      }
      for (const sess of sessions.slice(0, 40)) {
        if (!sess.isDirectory()) continue
        const subDir = path.join(projDir, sess.name, 'subagents')
        let files
        try {
          files = await fsp.readdir(subDir, { withFileTypes: true })
        } catch {
          continue
        }
        for (const f of files) {
          if (!f.isFile() || !f.name.endsWith('.meta.json')) continue
          const metaPath = path.join(subDir, f.name)
          try {
            const st = await fsp.stat(metaPath)
            if (now - st.mtimeMs > RECENT_WINDOW_MS) continue
            const metaRaw = await fsp.readFile(metaPath, 'utf8')
            const jsonlPath = metaPath.replace(/\.meta\.json$/i, '.jsonl')
            let tail = ''
            try {
              tail = await readTailUtf8(jsonlPath, 32 * 1024)
            } catch {
              // Optional jsonl
            }
            const rec = parseClaudeSubagentMeta(metaRaw, tail, metaPath, host, st.mtimeMs, now)
            if (rec) {
              if (!rec.parentSessionId) rec.parentSessionId = sess.name
              records.push(rec)
            }
          } catch {
            // Skip
          }
        }
      }
    }
  }

  return records
}

async function scanCodexRollouts(homeDir: string, host: string): Promise<DiscoveredSubagentRecord[]> {
  const roots = [
    path.join(homeDir, '.codex', 'sessions'),
    path.join(homeDir, '.orca', 'codex-runtime-home', 'sessions')
  ]
  const records: DiscoveredSubagentRecord[] = []
  const now = Date.now()
  const candidates: Array<{ filePath: string; mtimeMs: number }> = []

  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > 4 || candidates.length >= 60) return
    let entries
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) {
        await walk(full, depth + 1)
      } else if (e.isFile() && e.name.startsWith('rollout-') && e.name.endsWith('.jsonl')) {
        try {
          const st = await fsp.stat(full)
          if (now - st.mtimeMs <= RECENT_WINDOW_MS) {
            candidates.push({ filePath: full, mtimeMs: st.mtimeMs })
          }
        } catch {
          // Ignore
        }
      }
    }
  }

  for (const root of roots) {
    if (existsSync(root)) {
      await walk(root, 0)
    }
  }

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs)
  for (const item of candidates.slice(0, 24)) {
    try {
      const head = await readHeadUtf8(item.filePath, 16 * 1024)
      if (!head.includes('parent_thread_id') && !head.includes('subagent')) continue
      const tail = await readTailUtf8(item.filePath, 24 * 1024)
      const rec = parseCodexRolloutHeadTail(head, tail, item.filePath, host, item.mtimeMs, now)
      if (rec) records.push(rec)
    } catch {
      // Ignore
    }
  }

  return records
}

export async function scanLocalHostProbe(hostLabel: string, homeDir?: string): Promise<HostProbeResult> {
  const home = homeDir ?? os.homedir()
  const [bots, agySubs, claudeSubs, codexSubs] = await Promise.all([
    scanLocalBotMetadata(path.join(home, '.orca', 'bots')),
    scanAgyTranscripts(home, hostLabel),
    scanClaudeSubagents(home, hostLabel),
    scanCodexRollouts(home, hostLabel)
  ])
  return {
    host: hostLabel,
    bots,
    subagents: [...agySubs, ...claudeSubs, ...codexSubs],
    probedAt: Date.now()
  }
}

const REMOTE_PROBE_SCRIPT = `
const fs=require('fs'),path=require('path'),os=require('os');
const home=os.homedir(),now=Date.now(),out={bots:[],subagents:[]};
const bRoot=path.join(home,'.orca','bots');
try{for(const d of fs.readdirSync(bRoot,{withFileTypes:true})){
  if(!d.isDirectory())continue;
  const dp=path.join(bRoot,d.name);
  let id=null,name=null,avatar=null,agent=null,soulPreview=null,soulSummary=null;
  try{const j=JSON.parse(fs.readFileSync(path.join(dp,'bot.json'),'utf8'));id=j.id||null;name=j.name||null;avatar=j.avatar||null;agent=j.agent||null;}catch{}
  try{const s=fs.readFileSync(path.join(dp,'SOUL.md'),'utf8').trim();soulPreview=s.slice(0,1200);const ln=s.split(/\\r?\\n/).map(x=>x.trim()).find(x=>x&&!x.startsWith('#')&&!x.startsWith('---'));if(ln)soulSummary=ln.replace(/^[-*]\\s+/,'').slice(0,140);}catch{}
  out.bots.push({id,name,dirName:d.name,dirPath:dp,avatar,avatarDataUri:null,soulPreview,soulSummary,agent});
}}catch{}
const aRoot=path.join(home,'.orca','agy-sessions');
try{
  const files=[];
  for(const s of fs.readdirSync(aRoot,{withFileTypes:true})){
    if(!s.isDirectory())continue;
    const br=path.join(aRoot,s.name,'brain');
    try{for(const c of fs.readdirSync(br,{withFileTypes:true})){
      if(!c.isDirectory())continue;
      const tp=path.join(br,c.name,'.system_generated','logs','transcript.jsonl');
      try{const st=fs.statSync(tp);if(now-st.mtimeMs<36*3600e3)files.push({tp,h:s.name,m:st.mtimeMs});}catch{}
    }}catch{}
  }
  files.sort((a,b)=>b.m-a.m);
  for(const f of files.slice(0,18)){
    try{
      const st=fs.statSync(f.tp),len=Math.min(st.size,196608),fd=fs.openSync(f.tp,'r'),buf=Buffer.alloc(len);
      fs.readSync(fd,buf,0,len,Math.max(0,st.size-len));fs.closeSync(fd);
      const txt=buf.toString('utf8');
      if(!txt.includes('invoke_subagent'))continue;
      const lines=txt.split(/\\r?\\n/);
      for(let i=0;i<lines.length;i++){
        if(!lines[i].includes('invoke_subagent'))continue;
        try{const o=JSON.parse(lines[i]);const at=o.created_at?Date.parse(o.created_at)||f.m:f.m;
          for(const tc of (o.tool_calls||[])){
            if(tc.name!=='invoke_subagent')continue;
            const a=tc.args||{};
            const u=v=>{if(typeof v!=='string')return '';const t=v.trim();if(t.startsWith('"')&&t.endsWith('"')){try{return JSON.parse(t);}catch{return t.slice(1,-1);}}return t;};
            out.subagents.push({h:f.h,role:u(a.Role||a.TypeName||'Subagent').slice(0,44),typeName:u(a.TypeName||'subagent').slice(0,32),model:u(a.Model||'')||null,prompt:u(a.Prompt||'').slice(0,140),at,m:f.m});
          }
        }catch{}
      }
    }catch{}
  }
}catch{}
process.stdout.write(JSON.stringify(out));
`.replace(/\n/g, '')

interface RemoteCacheEntry {
  result: HostProbeResult | null
  expiresAt: number
}

const remoteProbeCache = new Map<string, RemoteCacheEntry>()

export function clearRemoteProbeCache(): void {
  remoteProbeCache.clear()
}

export async function probeRemoteHostSsh(hostAlias: string): Promise<HostProbeResult | null> {
  if (!SAFE_SSH_HOST_RE.test(hostAlias)) return null
  const now = Date.now()
  const cached = remoteProbeCache.get(hostAlias)
  if (cached && cached.expiresAt > now) {
    return cached.result
  }

  return await new Promise<HostProbeResult | null>((resolve) => {
    let settled = false
    const done = (val: HostProbeResult | null) => {
      if (settled) return
      settled = true
      resolve(val)
    }

    const child = spawn(
      'ssh',
      [
        '-o',
        'BatchMode=yes',
        '-o',
        'ConnectTimeout=2',
        '-o',
        'ServerAliveInterval=2',
        hostAlias,
        'PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.nvm/versions/node/$(ls $HOME/.nvm/versions/node 2>/dev/null | tail -n 1)/bin:$PATH" node -'
      ],
      { stdio: ['pipe', 'pipe', 'ignore'] }
    )

    const chunks: string[] = []
    let totalBytes = 0
    const timer = setTimeout(() => {
      try { child.kill('SIGTERM') } catch { /* ignore */ }
      remoteProbeCache.set(hostAlias, { result: null, expiresAt: now + 120_000 })
      done(null)
    }, 4500)

    child.stdout.on('data', (chunk: Uint8Array | string) => {
      const s = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
      totalBytes += s.length
      if (totalBytes <= 2 * 1024 * 1024) chunks.push(s)
    })

    child.on('error', () => {
      clearTimeout(timer)
      remoteProbeCache.set(hostAlias, { result: null, expiresAt: now + 120_000 })
      done(null)
    })

    child.on('close', (code: number | null) => {
      clearTimeout(timer)
      const stdout = chunks.join('')
      if (code !== 0 || !stdout) {
        remoteProbeCache.set(hostAlias, { result: null, expiresAt: now + 120_000 })
        done(null)
        return
      }
      try {
        const parsed = JSON.parse(stdout) as {
          bots?: LocalBotMetadata[]
          subagents?: Array<{
            h: string
            role: string
            typeName: string
            model: string | null
            prompt: string | null
            at: number
            m: number
          }>
        }
        const subagents: DiscoveredSubagentRecord[] = (parsed.subagents ?? []).map((s, idx) => ({
          id: `sub:ssh:${hostAlias}:${s.h.slice(0, 10)}:${idx}`,
          parentWorkerId: null,
          parentBotKey: null,
          parentSessionId: null,
          role: s.role || 'Subagent',
          typeName: s.typeName || 'subagent',
          model: s.model && s.model !== 'inherit' ? s.model : null,
          status: now - s.at < 4 * 60 * 1000 && now - s.m < 90 * 1000 ? 'working' : 'done',
          source: 'ssh-probe',
          host: hostAlias,
          startedAt: s.at,
          updatedAt: s.m,
          promptExcerpt: s.prompt || null,
          recentTool: 'invoke_subagent',
          conversationId: null,
          sessionHashSignature: toSessionHashSignature(s.h),
          parentPaneHint: null,
          cwdHint: null
        }))
        const result: HostProbeResult = {
          host: hostAlias,
          bots: Array.isArray(parsed.bots) ? parsed.bots : [],
          subagents,
          probedAt: now
        }
        remoteProbeCache.set(hostAlias, { result, expiresAt: now + 60_000 })
        done(result)
      } catch {
        remoteProbeCache.set(hostAlias, { result: null, expiresAt: now + 120_000 })
        done(null)
      }
    })

    try {
      child.stdin.write(REMOTE_PROBE_SCRIPT)
      child.stdin.end()
    } catch {
      clearTimeout(timer)
      done(null)
    }
  })
}
