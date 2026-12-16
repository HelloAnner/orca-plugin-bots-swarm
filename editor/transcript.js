// Pure, zero-dependency turn-based transcript normalization engine for Bots Swarm.
// Aligns chat & worker transcripts 1:1 with Orca's native conversational structure:
// 1. Suppresses orphaned tool/reasoning bars between consecutive user messages.
// 2. Consolidates all process steps (tools, reasoning, intermediate narrations, draft duplicates)
//    inside a single assistant turn into one quiet collapsible work-summary bar above the final reply.
// 3. Cleans & folds Orca system envelopes (`──── From: ... ────`, `[Agent mail ...]`, `[Orca: ...]`,
//    `<CONTEXT_SUMMARY>`, `[Payload: ...]`, `[Reply: ...]`) and deduplicates `[Image #N]` / `[image]`
//    into clean user attachment chips.

import { formatElapsedDuration } from './markdown.js'

const SILENT_SENTINEL_RE = /^(NO_REPLY|HEARTBEAT_OK)$/i
const IMAGE_PATH_LINE_RE = /^\/[^\s]+\.(png|jpe?g|webp|gif|svg)$/i
const ATTACH_IMAGE_LINE_RE = /^\[附件图片[:：]\s*([^\]\n]+)\]$/
const ATTACH_FILE_LINE_RE = /^\[附件文件[:：]\s*([^\]\n]+)\]$/
const MD_IMAGE_LINE_RE = /^!\[([^\]]*)\]\(([^)\s]+)\)$/
const BARE_IMAGE_TOKEN_RE = /^\[image\]$/i
const MAIL_ENVELOPE_RE = /^[─━-]{3,}\s*From:\s*([^\n]+?)\s*[─━-]{2,}\n([\s\S]*)$/i

function basenameOf(p) {
  const parts = String(p || '').split('/')
  return parts[parts.length - 1] || p
}

function normalizeForSimilarity(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[`*_~>#[\]()]/g, ' ')
    .replace(/[，。！？、；：,.!?;:'"“”‘’\-—–/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Returns true if `earlierText` is a duplicate or earlier draft superseded by `laterText`
 * within the same assistant turn.
 */
export function isDuplicateOrDraftAssistantText(earlierText, laterText) {
  const a = normalizeForSimilarity(earlierText)
  const b = normalizeForSimilarity(laterText)
  if (!a || !b) return false
  if (a === b) return true
  if (a.length >= 18 && b.includes(a)) return true

  // Shared long prefix (classic draft summary followed by extended final report)
  const minLen = Math.min(a.length, b.length)
  if (minLen >= 24) {
    let common = 0
    while (common < minLen && a[common] === b[common]) common++
    if (common >= 48 || common / a.length >= 0.6) return true
  }

  // Character-trigram Jaccard / containment overlap for CJK + English mixed drafts
  if (a.length >= 28 && b.length >= 28) {
    const trigrams = (s) => {
      const set = new Set()
      for (let i = 0; i <= s.length - 3; i++) set.add(s.slice(i, i + 3))
      return set
    }
    const setA = trigrams(a)
    const setB = trigrams(b)
    let inter = 0
    for (const t of setA) {
      if (setB.has(t)) inter++
    }
    if (setA.size > 0 && inter / setA.size >= 0.72) return true
  }

  return false
}

/**
 * Cleans protocol noise, system envelopes, and duplicate image placeholders from a raw message.
 */
export function cleanMessageEntry(rawText, role = 'assistant') {
  const original = String(rawText ?? '').replace(/\r\n/g, '\n').trim()
  if (!original) {
    return {
      skip: true,
      isSystemEvent: false,
      systemEventLabel: null,
      systemEventBody: null,
      mainText: '',
      attachments: [],
      systemMeta: []
    }
  }

  if (role === 'assistant' && SILENT_SENTINEL_RE.test(original)) {
    return {
      skip: true,
      isSystemEvent: false,
      systemEventLabel: null,
      systemEventBody: null,
      mainText: '',
      attachments: [],
      systemMeta: []
    }
  }

  const systemMeta = []
  let text = original

  // 1. Dispatched worker preamble before `=== TASK ===`
  const taskMarkerIdx = text.indexOf('=== TASK ===')
  if (
    taskMarkerIdx > 40 &&
    (text.startsWith('You are working inside Orca') || text.includes("Your coordinator's Orca session ID"))
  ) {
    const preamble = text.slice(0, taskMarkerIdx).trim()
    text = text.slice(taskMarkerIdx + '=== TASK ==='.length).trim()
    systemMeta.push({ label: 'Orca Worker 调度说明', body: preamble })
  }

  // 2. `<CONTEXT_SUMMARY>...</CONTEXT_SUMMARY>` blocks
  text = text.replace(/<CONTEXT_SUMMARY>([\s\S]*?)<\/CONTEXT_SUMMARY>/gi, (_m, inner) => {
    const body = String(inner || '').trim()
    if (body) systemMeta.push({ label: '上下文摘要', body })
    return ''
  }).trim()

  // 3. Inbound `──── From: ... ────` Agent Mail envelope
  const mailMatch = text.match(MAIL_ENVELOPE_RE)
  if (mailMatch) {
    const senderRaw = mailMatch[1].trim()
    let body = mailMatch[2].trim()

    // Strip trailing `[Agent mail...]` protocol footer (complete or truncated)
    body = body.replace(/\n{1,3}\[Agent mail[\s\S]*$/i, '').trim()
    // Strip closing horizontal box rule `────────`
    body = body.replace(/\n[─━-]{8,}\s*$/, '').trim()

    // Extract Subject line if present
    let subject = ''
    const subjMatch = body.match(/^Subject:\s*([^\n]+)\n?/i)
    if (subjMatch) {
      subject = subjMatch[1].trim()
      body = body.slice(subjMatch[0].length).trim()
    }

    // Strip internal bracketed orchestration lines: [Payload: ...], [Reply: ...], [To give this worker ...], [This worker was started ...]
    const keptLines = []
    for (const line of body.split('\n')) {
      const t = line.trim()
      if (
        /^\[(Payload|Reply|To give this worker more work|This worker was started for item)\b/i.test(t) ||
        /^[─━-]{8,}$/.test(t)
      ) {
        continue
      }
      keptLines.push(line)
    }
    const cleanBody = keptLines.join('\n').trim()

    const typeTagMatch = senderRaw.match(/\((worker_done|status|handoff|question|escalation|reply)\)\s*$/i)
    const mailType = typeTagMatch ? typeTagMatch[1].toLowerCase() : 'mail'
    const senderShort = senderRaw
      .replace(/\s*\([^)]*\)\s*/g, ' ')
      .replace(/^STRUCTWORKER_[A-F0-9-]+/i, 'Worker')
      .replace(/^ORCA_SESSION_ID:[a-f0-9-]+/i, 'Coordinator')
      .trim() || 'Agent'

    const isSystemDelivery =
      mailType === 'worker_done' ||
      /STRUCTWORKER_/i.test(senderRaw) ||
      /\[Payload:/i.test(original) ||
      /\[Agent mail/i.test(original)

    if (isSystemDelivery) {
      const label = subject
        ? `Agent Mail · ${subject}`
        : `Agent Mail · ${senderShort}${mailType !== 'mail' ? ` (${mailType})` : ''}`
      return {
        skip: false,
        isSystemEvent: true,
        systemEventLabel: label,
        systemEventBody: cleanBody || subject || original,
        mainText: '',
        attachments: [],
        systemMeta: []
      }
    }

    systemMeta.push({ label: `来自 ${senderShort}`, body: senderRaw })
    text = subject ? `${subject}\n\n${cleanBody}` : cleanBody
  }

  // 4. Leading `[Orca: ...]` or `[Agent mail ...]` bracket block
  while (/^\[(Agent mail|Orca:)/i.test(text)) {
    const closeIdx = text.indexOf(']')
    if (closeIdx <= 8) break
    const block = text.slice(0, closeIdx + 1).trim()
    const rest = text.slice(closeIdx + 1).trim()
    systemMeta.push({
      label: /^\[Agent mail/i.test(block) ? 'Agent Mail 协议提示' : 'Orca 系统提示',
      body: block
    })
    text = rest
  }

  // 5. Trailing `[Agent mail ...]` footer (including truncated) and standalone `[Payload: ...]` / `[Reply: ...]` lines
  const trailingMailMatch = text.match(/\n{1,3}(\[Agent mail[\s\S]{20,}(?:\]|\.\.\.\s*\(truncated\)))$/i)
  if (trailingMailMatch) {
    systemMeta.push({ label: 'Agent Mail 协议提示', body: trailingMailMatch[1].trim() })
    text = text.slice(0, trailingMailMatch.index).trim()
  }

  const strippedLines = []
  const strippedMetaLines = []
  for (const line of text.split('\n')) {
    const t = line.trim()
    if (/^\[(Payload|Reply|Orca):\s*[\s\S]+\]$/i.test(t)) {
      strippedMetaLines.push(t)
      continue
    }
    strippedLines.push(line)
  }
  if (strippedMetaLines.length > 0) {
    systemMeta.push({ label: '协议元数据', body: strippedMetaLines.join('\n') })
    text = strippedLines.join('\n').trim()
  }

  // 6. User message attachment & `[Image #N]` / `[image]` cleanup & deduplication
  const attachments = []
  if (role === 'user') {
    const explicitImageCountBefore = attachments.length
    const proseLines = []
    const numberedImageIndices = []
    let bareImageCount = 0

    for (const rawLine of text.split('\n')) {
      const t = rawLine.trim()

      const attImg = t.match(ATTACH_IMAGE_LINE_RE)
      if (attImg) {
        const p = attImg[1].trim()
        attachments.push({ kind: 'image', path: p, label: basenameOf(p) })
        continue
      }

      const attFile = t.match(ATTACH_FILE_LINE_RE)
      if (attFile) {
        const p = attFile[1].trim()
        attachments.push({ kind: 'file', path: p, label: basenameOf(p) })
        continue
      }

      const mdImg = t.match(MD_IMAGE_LINE_RE)
      if (mdImg) {
        const alt = mdImg[1].trim()
        const src = mdImg[2].trim()
        if (src.startsWith('/') || /^file:\/\//i.test(src)) {
          const cleanPath = src.replace(/^file:\/\//i, '')
          attachments.push({ kind: 'image', path: cleanPath, label: alt || basenameOf(cleanPath) })
        } else {
          attachments.push({ kind: 'image', url: src, label: alt || '图片' })
        }
        continue
      }

      if (IMAGE_PATH_LINE_RE.test(t) && !t.includes('..')) {
        attachments.push({ kind: 'image', path: t, label: basenameOf(t) })
        continue
      }

      if (BARE_IMAGE_TOKEN_RE.test(t)) {
        bareImageCount++
        continue
      }

      // Extract inline `[Image #N]` or `[image]` placeholders from user prose
      let cleanedLine = rawLine
        .replace(/\[Image\s*#(\d+)\]/gi, (_m, num) => {
          const n = Number(num)
          if (Number.isFinite(n) && !numberedImageIndices.includes(n)) {
            numberedImageIndices.push(n)
          }
          return ''
        })
        .replace(/\[image\]/gi, () => {
          bareImageCount++
          return ''
        })
        .replace(/[ \t]{2,}/g, ' ')
        .trim()

      if (cleanedLine || proseLines.length > 0) {
        proseLines.push(cleanedLine)
      }
    }

    const explicitImageCount = attachments.filter((a) => a.kind === 'image').length - explicitImageCountBefore
    if (explicitImageCount === 0) {
      if (numberedImageIndices.length > 0) {
        for (const n of numberedImageIndices) {
          attachments.push({ kind: 'image', label: `图片 #${n}` })
        }
        // If there were MORE bare `[image]` markers than numbered ones, add the remainder
        const extra = bareImageCount - numberedImageIndices.length
        for (let k = 0; k < extra; k++) {
          attachments.push({ kind: 'image', label: `图片 #${numberedImageIndices.length + k + 1}` })
        }
      } else if (bareImageCount > 0) {
        for (let k = 0; k < bareImageCount; k++) {
          attachments.push({
            kind: 'image',
            label: bareImageCount > 1 ? `图片 #${k + 1}` : '图片附件'
          })
        }
      }
    }

    text = proseLines
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  }

  return {
    skip: !text && attachments.length === 0 && systemMeta.length === 0,
    isSystemEvent: false,
    systemEventLabel: null,
    systemEventBody: null,
    mainText: text,
    attachments,
    systemMeta
  }
}

/**
 * Formats a concise, understated Orca-native single-line work-steps summary label.
 * @param {Array<{ kind: string, name?: string, text?: string }>} workSteps
 * @param {number | null} [durationMs]
 */
export function formatWorkSummaryLabel(workSteps, durationMs = null) {
  const steps = Array.isArray(workSteps) ? workSteps : []
  const tools = steps.filter((s) => s.kind === 'tool')
  const thoughts = steps.filter((s) => s.kind === 'reasoning' && (s.text || '').trim())
  const notes = steps.filter((s) => s.kind === 'note' && (s.text || '').trim())

  const durPrefix =
    typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs >= 1000
      ? `工作了 ${formatElapsedDuration(durationMs)} · `
      : ''

  if (tools.length > 0) {
    const uniqueNames = Array.from(new Set(tools.map((t) => (t.name || 'tool').trim()).filter(Boolean)))
    const topNames = uniqueNames.slice(0, 3).join(', ')
    const suffix = uniqueNames.length > 3 ? '…' : ''
    if (durPrefix) {
      return `${durPrefix}已调用 ${tools.length} 个工具`
    }
    return `已调用 ${tools.length} 个工具 · ${topNames}${suffix}`
  }

  const nonToolCount = thoughts.length + notes.length
  if (nonToolCount > 0) {
    return `${durPrefix}思考与工作过程（${nonToolCount} 步）`
  }

  return ''
}

/**
 * Normalizes a flat array of raw ChatTranscriptEntry items into clean Orca-native conversation turns:
 * - Never leaves orphaned tool/reasoning bars between consecutive user messages.
 * - Merges all tools, reasoning, intermediate progress notes, and superseded draft replies
 *   inside an assistant turn into one consolidated `workSteps` list above the final answer.
 * - Converts inbound Agent Mail envelopes into subtle `system-event` rows.
 * @param {Array<Record<string, any>>} entries
 * @param {{ suppressTrailingWork?: boolean }} [options]
 * @returns {Array<Record<string, any>>}
 */
export function normalizeTranscript(entries, options = {}) {
  const suppressTrailingWork = Boolean(options?.suppressTrailingWork)
  const items = []
  let bufferedWork = []
  let currentAssistant = null

  const updateTsBounds = (turn, ts) => {
    if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
      if (turn.firstTs === null || ts < turn.firstTs) turn.firstTs = ts
      if (turn.lastTs === null || ts > turn.lastTs) turn.lastTs = ts
    }
  }

  const finalizeAssistantTurn = () => {
    if (!currentAssistant) return
    const turn = currentAssistant
    currentAssistant = null

    const workSteps = [...turn.workSteps]
    const rawMsgs = turn.rawMessages
    const keptMessages = []
    const mergedMeta = [...turn.systemMeta]

    if (rawMsgs.length === 1) {
      keptMessages.push({
        text: rawMsgs[0].text,
        timestamp: rawMsgs[0].timestamp
      })
    } else if (rawMsgs.length > 1) {
      const lastMsg = rawMsgs[rawMsgs.length - 1]
      for (let i = 0; i < rawMsgs.length - 1; i++) {
        const cur = rawMsgs[i]
        const next = rawMsgs[i + 1]
        const isIntermediateProcessNote = Boolean(cur.followedByWork)
        const isDraftDuplicate =
          isDuplicateOrDraftAssistantText(cur.text, lastMsg.text) ||
          isDuplicateOrDraftAssistantText(cur.text, next.text)
        if (isIntermediateProcessNote || isDraftDuplicate) {
          workSteps.push({
            kind: 'note',
            text: cur.text,
            timestamp: cur.timestamp
          })
        } else {
          keptMessages.push({
            text: cur.text,
            timestamp: cur.timestamp
          })
        }
      }
      keptMessages.push({
        text: lastMsg.text,
        timestamp: lastMsg.timestamp
      })
    }

    // Re-sort workSteps loosely only if timestamps present? Preserve chronological occurrence order!
    const durationMs =
      turn.firstTs !== null && turn.lastTs !== null && turn.lastTs > turn.firstTs
        ? turn.lastTs - turn.firstTs
        : null
    const finalTimestamp =
      keptMessages[keptMessages.length - 1]?.timestamp ?? turn.lastTs ?? null

    if (keptMessages.length > 0 || workSteps.length > 0 || mergedMeta.length > 0) {
      items.push({
        kind: 'assistant-turn',
        workSteps,
        workSummary: formatWorkSummaryLabel(workSteps, durationMs),
        messages: keptMessages,
        systemMeta: mergedMeta,
        durationMs,
        timestamp: finalTimestamp
      })
    }
  }

  for (const entry of entries || []) {
    if (!entry || typeof entry !== 'object') continue

    if (entry.kind === 'tool' || entry.kind === 'reasoning') {
      if (entry.kind === 'reasoning' && !(entry.text || '').trim()) continue
      if (currentAssistant) {
        currentAssistant.workSteps.push(entry)
        if (currentAssistant.rawMessages.length > 0) {
          currentAssistant.rawMessages[currentAssistant.rawMessages.length - 1].followedByWork = true
        }
        updateTsBounds(currentAssistant, entry.timestamp)
      } else {
        // Carry forward silently until an assistant reply arrives (never leak between consecutive user messages!)
        bufferedWork.push(entry)
      }
      continue
    }

    if (entry.kind === 'message') {
      if (entry.role === 'system') continue
      const role = entry.role === 'user' ? 'user' : 'assistant'
      const cleaned = cleanMessageEntry(entry.text || '', role)
      if (cleaned.skip) continue

      if (cleaned.isSystemEvent) {
        finalizeAssistantTurn()
        items.push({
          kind: 'system-event',
          label: cleaned.systemEventLabel || 'Agent Mail',
          detailText: cleaned.systemEventBody || '',
          timestamp: entry.timestamp ?? null
        })
        continue
      }

      if (role === 'user') {
        // If an assistant turn was open, close it.
        // If NO assistant turn was open, keep `bufferedWork` accumulated forward so
        // orphaned tools between consecutive user messages NEVER show up!
        finalizeAssistantTurn()
        items.push({
          kind: 'user',
          text: cleaned.mainText,
          attachments: cleaned.attachments,
          systemMeta: cleaned.systemMeta,
          timestamp: entry.timestamp ?? null
        })
        continue
      }

      // Assistant message
      if (!currentAssistant) {
        currentAssistant = {
          workSteps: [...bufferedWork],
          rawMessages: [],
          systemMeta: [],
          firstTs: null,
          lastTs: null
        }
        for (const ws of bufferedWork) updateTsBounds(currentAssistant, ws.timestamp)
        bufferedWork = []
      }
      if (cleaned.systemMeta.length > 0) {
        currentAssistant.systemMeta.push(...cleaned.systemMeta)
      }
      if (cleaned.mainText) {
        currentAssistant.rawMessages.push({
          text: cleaned.mainText,
          timestamp: entry.timestamp ?? null,
          followedByWork: false
        })
      }
      updateTsBounds(currentAssistant, entry.timestamp)
    }
  }

  finalizeAssistantTurn()

  if (bufferedWork.length > 0 && !suppressTrailingWork) {
    let firstTs = null
    let lastTs = null
    for (const ws of bufferedWork) {
      if (typeof ws.timestamp === 'number' && ws.timestamp > 0) {
        if (firstTs === null || ws.timestamp < firstTs) firstTs = ws.timestamp
        if (lastTs === null || ws.timestamp > lastTs) lastTs = ws.timestamp
      }
    }
    const durationMs = firstTs !== null && lastTs !== null && lastTs > firstTs ? lastTs - firstTs : null
    items.push({
      kind: 'trailing-work',
      workSteps: bufferedWork,
      workSummary: formatWorkSummaryLabel(bufferedWork, durationMs),
      durationMs
    })
  }

  return items
}
