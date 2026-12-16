// Zero-dependency, XSS-safe CommonMark / GFM Markdown renderer for Orca Bots Swarm.
// Supports headings, horizontal rules, merged blockquotes, nested ul/ol/task lists,
// GFM tables with column alignment, fenced code blocks with language bar & copy button,
// inline code/bold/italic/strikethrough/links/file-chips, and Orca system-noise folding.

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function isSafeExternalUrl(url) {
  return /^(https?:\/\/|mailto:)/i.test(url)
}

function isSafeImageDataUrl(url) {
  return /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=\s]+$/i.test(url)
}

function isFileUrl(url) {
  return /^file:\/\//i.test(url)
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|svg)$/i

function extractLocalImagePath(src) {
  const s = String(src ?? '').trim()
  if (!s) return null
  let p = s
  if (isFileUrl(p)) {
    p = p.replace(/^file:\/\//i, '')
    try { p = decodeURIComponent(p) } catch { return null }
  }
  if (!p.startsWith('/') || p.includes('..') || /[\0\r\n]/.test(p)) return null
  if (!IMAGE_EXT_RE.test(p)) return null
  return p
}

function basenameOfPath(p) {
  const parts = String(p ?? '').split('/')
  return parts[parts.length - 1] || p
}

/**
 * @param {string} absPath
 * @param {string} [altLabel]
 * @param {{ resolveLocalImage?: (absPath: string) => string | null } | null} [options]
 */
function renderLocalImageCard(absPath, altLabel = '', options = undefined) {
  const caption = (altLabel || '').trim() || basenameOfPath(absPath)
  const resolved = typeof options?.resolveLocalImage === 'function' ? options.resolveLocalImage(absPath) : null
  if (resolved && (isSafeImageDataUrl(resolved) || isSafeExternalUrl(resolved))) {
    const safeSrc = escapeHtml(resolved)
    const safeAlt = escapeHtml(caption)
    return `<figure class="orca-md-img-card"><img class="orca-md-img" src="${safeSrc}" alt="${safeAlt}" data-lightbox-src="${safeSrc}" data-lightbox-cap="${safeAlt}" /><figcaption class="orca-md-img-cap" title="${escapeHtml(absPath)}">${safeAlt}</figcaption></figure>`
  }
  return `<figure class="orca-md-img-card is-loading" data-local-img-path="${escapeHtml(absPath)}" data-img-alt="${escapeHtml(caption)}"><div class="orca-md-img-placeholder">🖼 正在加载图片…</div><figcaption class="orca-md-img-cap" title="${escapeHtml(absPath)}">${escapeHtml(caption)}</figcaption></figure>`
}

function renderDirectImageCard(src, altLabel = '') {
  const caption = (altLabel || '').trim()
  const safeSrc = escapeHtml(src)
  const safeAlt = escapeHtml(caption || '图片')
  return `<figure class="orca-md-img-card"><img class="orca-md-img" src="${safeSrc}" alt="${safeAlt}" loading="lazy" data-lightbox-src="${safeSrc}" data-lightbox-cap="${safeAlt}" />${caption ? `<figcaption class="orca-md-img-cap">${safeAlt}</figcaption>` : ''}</figure>`
}

function renderOrcaVisualChip(attrStr) {
  const attrs = {}
  const re = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let m
  while ((m = re.exec(String(attrStr || ''))) !== null) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? ''
  }
  const title = (attrs.title || attrs.file || '可视化总览').trim()
  const file = (attrs.file || '').trim()
  const titleAttr = file ? ` title="${escapeHtml(file)}"` : ''
  return `<div class="orca-md-visual-chip"${titleAttr}><span class="orca-md-visual-ico" aria-hidden="true">📊</span><span class="orca-md-visual-label">可视化总览</span><span class="orca-md-visual-sep">·</span><span class="orca-md-visual-title">${escapeHtml(title)}</span></div>`
}

/**
 * @param {string} rawText
 * @param {{ resolveLocalImage?: (absPath: string) => string | null } | null} [options]
 */
export function formatInline(rawText, options = undefined) {
  const src = String(rawText ?? '')
  // 1. Extract inline code spans first so inner markdown/HTML is untouched
  const codeSpans = []
  const withCodeTokens = src.replace(/`([^`\n]+)`/g, (_m, inner) => {
    const idx = codeSpans.length
    codeSpans.push(`<code>${escapeHtml(inner)}</code>`)
    return `@@ICODE_${idx}@@`
  })

  // 2. Extract Orca inline visuals, Markdown images `![alt](src)` and Swarm attachment tags BEFORE links
  const mediaTokens = []
  const withMediaTokens = withCodeTokens
    .replace(/::orca-visual\{([^}\n]+)\}/g, (_m, attrStr) => {
      const idx = mediaTokens.length
      mediaTokens.push(renderOrcaVisualChip(attrStr))
      return `@@IMEDIA_${idx}@@`
    })
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt, rawHref) => {
      const idx = mediaTokens.length
      const localPath = extractLocalImagePath(rawHref)
      if (localPath) {
        mediaTokens.push(renderLocalImageCard(localPath, alt, options))
      } else if (isSafeExternalUrl(rawHref) || isSafeImageDataUrl(rawHref)) {
        mediaTokens.push(renderDirectImageCard(rawHref, alt))
      } else {
        // Unsafe scheme (e.g. javascript: / data:text/html) -> neutralize safely
        mediaTokens.push(escapeHtml(alt || '[图片]'))
      }
      return `@@IMEDIA_${idx}@@`
    })
    .replace(/\[附件图片[:：]\s*([^\]\n]+)\]/g, (_m, rawPath) => {
      const idx = mediaTokens.length
      const localPath = extractLocalImagePath(rawPath.trim())
      if (localPath) {
        mediaTokens.push(renderLocalImageCard(localPath, '', options))
      } else {
        mediaTokens.push(`<span class="orca-md-img-pill">🖼 ${escapeHtml(rawPath.trim())}</span>`)
      }
      return `@@IMEDIA_${idx}@@`
    })
    .replace(/\[附件文件[:：]\s*([^\]\n]+)\]/g, (_m, rawPath) => {
      const idx = mediaTokens.length
      const clean = rawPath.trim()
      mediaTokens.push(
        `<span class="orca-md-file-chip" title="${escapeHtml(clean)}">📎 ${escapeHtml(basenameOfPath(clean))}</span>`
      )
      return `@@IMEDIA_${idx}@@`
    })
    .replace(/\[(?:image|Image(?:\s*#(\d+))?)\]/g, (_m, num) => {
      const idx = mediaTokens.length
      mediaTokens.push(`<span class="orca-md-img-pill">🖼 ${num ? `图片 #${escapeHtml(num)}` : '图片附件'}</span>`)
      return `@@IMEDIA_${idx}@@`
    })

  // 3. Extract markdown links [label](href) before escaping so URL validation sees raw scheme
  const linkTokens = []
  const withLinkTokens = withMediaTokens.replace(
    /\[([^\]]+)\]\(([^)\s]+)\)/g,
    (_m, label, href) => {
      const idx = linkTokens.length
      const safeLabel = formatEmphasis(escapeHtml(label))
      const itemMatch = href.match(/^item:(\d+)$/i)
      const convMatch = href.match(/^conversation:([a-zA-Z0-9._:/-]+)$/i)
      const localImg = extractLocalImagePath(href)
      if (itemMatch) {
        linkTokens.push(
          `<span class="orca-md-item-chip" data-orca-item="${escapeHtml(itemMatch[1])}"><span class="orca-md-item-num">#${escapeHtml(itemMatch[1])}</span><span class="orca-md-item-sep">·</span><span class="orca-md-item-label">${safeLabel}</span></span>`
        )
      } else if (convMatch) {
        linkTokens.push(
          `<span class="orca-md-conv-chip" title="${escapeHtml(href)}"><span class="orca-md-conv-ico" aria-hidden="true">💬</span><span>${safeLabel}</span></span>`
        )
      } else if (localImg) {
        linkTokens.push(renderLocalImageCard(localImg, label, options))
      } else if (isSafeExternalUrl(href)) {
        linkTokens.push(
          `<a class="orca-md-link" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${safeLabel}</a>`
        )
      } else if (isFileUrl(href)) {
        const displayPath = href.replace(/^file:\/\//i, '')
        linkTokens.push(
          `<span class="orca-md-file-chip" title="${escapeHtml(displayPath)}">${safeLabel}</span>`
        )
      } else {
        // Unsafe scheme (e.g. javascript:) -> neutralize to escaped label text only
        linkTokens.push(safeLabel)
      }
      return `@@ILINK_${idx}@@`
    }
  )

  // 4. Escape remaining HTML and apply emphasis formatting
  let out = formatEmphasis(escapeHtml(withLinkTokens))

  // 5. Restore link, media & inline code tokens
  out = out.replace(/@@ILINK_(\d+)@@/g, (_m, i) => linkTokens[Number(i)] ?? '')
  out = out.replace(/@@IMEDIA_(\d+)@@/g, (_m, i) => mediaTokens[Number(i)] ?? '')
  out = out.replace(/@@ICODE_(\d+)@@/g, (_m, i) => codeSpans[Number(i)] ?? '')
  return out
}

function formatEmphasis(escaped) {
  let out = escaped
  // Bold: **text** or __text__
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
  out = out.replace(/(^|[\s(（【])__([^_\n]+)__(?=[\s.,!?;:)\]}）】]|$)/g, '$1<strong>$2</strong>')
  // Strikethrough: ~~text~~
  out = out.replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
  // Italic: *text* or _text_ (word-boundary safe so snake_case is preserved)
  out = out.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>')
  out = out.replace(/(^|[\s(（【])_([^_\n]+)_(?=[\s.,!?;:)\]}）】]|$)/g, '$1<em>$2</em>')
  return out
}

function isTableSeparatorLine(line) {
  const t = line.trim()
  if (!t.includes('-')) return false
  const stripped = t.replace(/^\|/, '').replace(/\|$/, '')
  const cells = stripped.split('|').map((c) => c.trim())
  if (cells.length === 0) return false
  return cells.every((c) => /^:?-{3,}:?$/.test(c))
}

function splitTableRow(line) {
  const t = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  // Respect escaped pipes \|
  const cells = []
  let cur = ''
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '\\' && t[i + 1] === '|') {
      cur += '|'
      i++
    } else if (t[i] === '|') {
      cells.push(cur.trim())
      cur = ''
    } else {
      cur += t[i]
    }
  }
  cells.push(cur.trim())
  return cells
}

function parseTableAlignments(sepLine) {
  return splitTableRow(sepLine).map((cell) => {
    const left = cell.startsWith(':')
    const right = cell.endsWith(':')
    if (left && right) return 'center'
    if (right) return 'right'
    return 'left'
  })
}

function parseListLine(rawLine) {
  const expanded = rawLine.replace(/\t/g, '  ')
  const ulMatch = expanded.match(/^(\s*)([-*•])\s+(.*)$/)
  if (ulMatch) {
    const content = ulMatch[3]
    const taskMatch = content.match(/^\[([ xX])\]\s+(.*)$/)
    return {
      indent: ulMatch[1].length,
      tag: 'ul',
      isTask: Boolean(taskMatch),
      checked: taskMatch ? taskMatch[1].toLowerCase() === 'x' : false,
      text: taskMatch ? taskMatch[2] : content
    }
  }
  const olMatch = expanded.match(/^(\s*)\d+[.)]\s+(.*)$/)
  if (olMatch) {
    return {
      indent: olMatch[1].length,
      tag: 'ol',
      isTask: false,
      checked: false,
      text: olMatch[2]
    }
  }
  return null
}

function renderListBlock(lines, startIdx, options = undefined) {
  const html = []
  const stack = [] // Array<{ tag: 'ul'|'ol', indent: number }>
  let i = startIdx

  const closeTo = (targetLen) => {
    while (stack.length > targetLen) {
      const top = stack.pop()
      html.push(`</li></${top.tag}>`)
    }
  }

  while (i < lines.length) {
    const parsed = parseListLine(lines[i])
    if (!parsed) break

    if (stack.length === 0) {
      stack.push({ tag: parsed.tag, indent: parsed.indent })
      html.push(`<${parsed.tag} class="orca-md-list">`)
    } else {
      const top = stack[stack.length - 1]
      if (parsed.indent > top.indent) {
        stack.push({ tag: parsed.tag, indent: parsed.indent })
        html.push(`<${parsed.tag} class="orca-md-list">`)
      } else {
        while (stack.length > 1 && parsed.indent < stack[stack.length - 1].indent) {
          const popped = stack.pop()
          html.push(`</li></${popped.tag}>`)
        }
        const curTop = stack[stack.length - 1]
        if (curTop.tag !== parsed.tag) {
          html.push(`</li></${curTop.tag}>`)
          curTop.tag = parsed.tag
          html.push(`<${parsed.tag} class="orca-md-list">`)
        } else {
          html.push('</li>')
        }
      }
    }

    if (parsed.isTask) {
      html.push(
        `<li class="orca-md-task-item"><span class="orca-md-checkbox ${parsed.checked ? 'is-checked' : ''}" aria-hidden="true">${parsed.checked ? '✓' : ''}</span><span>${formatInline(parsed.text, options)}</span>`
      )
    } else {
      html.push(`<li>${formatInline(parsed.text, options)}`)
    }
    i++
  }

  closeTo(0)
  return { html: html.join(''), nextIdx: i }
}

/**
 * @param {string} rawText
 * @param {{ resolveLocalImage?: (absPath: string) => string | null } | null} [options]
 */
export function renderMarkdown(rawText, options = undefined) {
  const src = String(rawText ?? '').replace(/\r\n/g, '\n')
  if (!src.trim()) return '<p></p>'

  const lines = src.split('\n')
  const out = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()

    // Blank line
    if (!trimmed) {
      i++
      continue
    }

    // Fenced code block (``` or ~~~)
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})([a-zA-Z0-9_.#+-]*)\s*$/)
    if (fenceMatch) {
      const fenceChar = fenceMatch[1][0]
      const fenceLen = fenceMatch[1].length
      const lang = fenceMatch[2] || ''
      const codeLines = []
      i++
      while (i < lines.length) {
        const closeTrim = lines[i].trim()
        if (closeTrim.startsWith(fenceChar.repeat(fenceLen)) && closeTrim.replaceAll(fenceChar, '') === '') {
          i++
          break
        }
        codeLines.push(lines[i])
        i++
      }
      const codeHtml = escapeHtml(codeLines.join('\n'))
      out.push(
        `<div class="orca-md-code-block"><div class="orca-md-code-head"><span class="orca-md-code-lang">${escapeHtml(lang || 'code')}</span><button type="button" class="orca-md-copy-btn" data-copy-code="1">复制</button></div><pre><code>${codeHtml}</code></pre></div>`
      )
      continue
    }

    // Heading (# .. ####)
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/)
    if (headingMatch) {
      const level = headingMatch[1].length
      out.push(`<h${level} class="orca-md-h${level}">${formatInline(headingMatch[2].trim(), options)}</h${level}>`)
      i++
      continue
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      out.push('<hr class="orca-md-hr" />')
      i++
      continue
    }

    // Blockquote (merge consecutive > lines)
    if (trimmed.startsWith('>')) {
      const quoteLines = []
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''))
        i++
      }
      out.push(`<blockquote class="orca-md-quote">${renderMarkdown(quoteLines.join('\n'), options)}</blockquote>`)
      continue
    }

    // GFM Table (header + separator row)
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
      const headers = splitTableRow(line)
      const aligns = parseTableAlignments(lines[i + 1])
      i += 2
      const bodyRows = []
      while (i < lines.length) {
        const rowLine = lines[i].trim()
        if (!rowLine || !rowLine.includes('|')) break
        bodyRows.push(splitTableRow(lines[i]))
        i++
      }
      const headCells = headers
        .map((h, idx) => `<th style="text-align:${aligns[idx] || 'left'}">${formatInline(h, options)}</th>`)
        .join('')
      const bodyHtml = bodyRows
        .map((row) => {
          const cells = headers
            .map((_, idx) => `<td style="text-align:${aligns[idx] || 'left'}">${formatInline(row[idx] ?? '', options)}</td>`)
            .join('')
          return `<tr>${cells}</tr>`
        })
        .join('')
      out.push(
        `<div class="orca-md-table-wrap"><table class="orca-md-table"><thead><tr>${headCells}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`
      )
      continue
    }

    // Lists (unordered, ordered, nested, task lists)
    if (parseListLine(line)) {
      const { html, nextIdx } = renderListBlock(lines, i, options)
      out.push(html)
      i = nextIdx
      continue
    }

    // Orca inline visual block directive: ::orca-visual{file="..." title="..."}
    const visualBlockMatch = trimmed.match(/^::orca-visual\{([^}\n]+)\}$/)
    if (visualBlockMatch) {
      out.push(renderOrcaVisualChip(visualBlockMatch[1]))
      i++
      continue
    }

    // Standalone local image path line (e.g. `/tmp/v5-1.png` or `file:///tmp/v5-1.png`)
    const standaloneImg = !trimmed.includes(' ') ? extractLocalImagePath(trimmed) : null
    if (standaloneImg) {
      out.push(renderLocalImageCard(standaloneImg, '', options))
      i++
      continue
    }

    // Plain paragraph (accumulate until next block starter or blank line)
    const paraLines = []
    while (i < lines.length) {
      const cur = lines[i]
      const ct = cur.trim()
      if (!ct) break
      if (
        /^(`{3,}|~{3,})/.test(ct) ||
        /^#{1,4}\s+/.test(ct) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(ct) ||
        /^::orca-visual\{[^}\n]+\}$/.test(ct) ||
        ct.startsWith('>') ||
        parseListLine(cur) ||
        (ct.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]))
      ) {
        break
      }
      paraLines.push(formatInline(ct, options))
      i++
    }
    if (paraLines.length > 0) {
      out.push(`<p>${paraLines.join('<br />')}</p>`)
    } else {
      i++
    }
  }

  return out.join('') || '<p></p>'
}

/**
 * Separates noisy Orca orchestration preambles / agent-mail boilerplate from the
 * actual human/agent prose so the single-chat page stays focused and readable.
 */
export function splitSystemNoise(rawText) {
  const text = String(rawText ?? '').trim()
  if (!text) return { noiseLabel: null, noiseText: null, mainText: '' }

  // 1. Dispatched worker preamble before `=== TASK ===`
  const taskMarkerIdx = text.indexOf('=== TASK ===')
  if (
    taskMarkerIdx > 40 &&
    (text.startsWith('You are working inside Orca') || text.includes('Your coordinator\'s Orca session ID'))
  ) {
    const preamble = text.slice(0, taskMarkerIdx).trim()
    const body = text.slice(taskMarkerIdx + '=== TASK ==='.length).trim()
    return {
      noiseLabel: 'Orca Worker 调度系统说明',
      noiseText: preamble,
      mainText: body
    }
  }

  // 2. Bracketed `[Agent mail...]` or `[Orca:...]` blocks
  if (/^\[(Agent mail|Orca:)/i.test(text)) {
    const closeIdx = text.indexOf(']')
    if (closeIdx > 20) {
      const prefix = text.slice(0, closeIdx + 1).trim()
      const rest = text.slice(closeIdx + 1).trim()
      return {
        noiseLabel: /^\[Agent mail/i.test(prefix) ? 'Agent Mail 投递说明' : 'Orca 系统提示',
        noiseText: prefix,
        mainText: rest
      }
    }
  }

  // 3. Multi-line `──── From: ... ────` envelope followed by optional trailing `[Agent mail...]` (including truncated)
  const mailFooterMatch = text.match(/\n\n(\[Agent mail[\s\S]{30,}(?:\]|\.\.\.\s*\(truncated\)))$/)
  if (mailFooterMatch) {
    const main = text.slice(0, mailFooterMatch.index).trim()
    return {
      noiseLabel: 'Agent Mail 协议提示',
      noiseText: mailFooterMatch[1].trim(),
      mainText: main
    }
  }

  return { noiseLabel: null, noiseText: null, mainText: text }
}

/**
 * Formats an elapsed duration in milliseconds identically to Orca's native
 * live work timer (`8s`, `14m 11s`, `1h 05m`).
 */
export function formatElapsedDuration(elapsedMs) {
  const totalSec = Math.max(0, Math.floor((Number(elapsedMs) || 0) / 1000))
  if (totalSec < 60) return `${totalSec}s`
  const totalMin = Math.floor(totalSec / 60)
  const sec = totalSec % 60
  if (totalMin < 60) return `${totalMin}m ${sec}s`
  const hr = Math.floor(totalMin / 60)
  const min = totalMin % 60
  return `${hr}h ${String(min).padStart(2, '0')}m`
}
