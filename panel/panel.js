const hasOrca = typeof window !== 'undefined' && typeof window.orca !== 'undefined'

const kpiGrid = document.getElementById('kpiGrid')
const botList = document.getElementById('botList')
const sbSearch = document.getElementById('sbSearch')
const sbFooter = document.getElementById('sbFooter')

let snapshot = null
let query = ''
let computerUse = { available: false, hasPermission: false }
const avatarCache = {}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function avatarHtml(bot) {
  const src =
    (bot.avatarDataUri && bot.avatarDataUri.startsWith('data:image/') ? bot.avatarDataUri : null) ||
    (bot.avatarKey && avatarCache[bot.avatarKey]) ||
    (bot.avatar && avatarCache[bot.avatar]) ||
    null
  if (src) {
    return `<span class="sb-avatar"><img src="${esc(src)}" alt="${esc(bot.name)}" /></span>`
  }
  const ch = Array.from((bot.name || 'B').trim())[0] || 'B'
  return `<span class="sb-avatar">${esc(ch.toUpperCase())}</span>`
}

async function fetchMissingAvatars(bots) {
  if (!hasOrca || !bots || bots.length === 0) return
  const missing = Array.from(
    new Set(bots.map((b) => b.avatarKey || b.avatar).filter((k) => k && !avatarCache[k]))
  )
  if (missing.length === 0) return
  try {
    const res = await window.orca.plugin.request('swarm.getAvatars', { keys: missing })
    if (res?.avatars && Object.keys(res.avatars).length > 0) {
      Object.assign(avatarCache, res.avatars)
      render()
    }
  } catch { /* ignore */ }
}

function render() {
  const m = snapshot?.metrics || {
    totalBots: 0,
    conversingBots: 0,
    needsYouBots: 0,
    activeWorkers: 0
  }

  kpiGrid.innerHTML = `
    <div class="sb-kpi"><div class="sb-kpi-val">${m.totalBots}</div><div class="sb-kpi-label">Bots</div></div>
    <div class="sb-kpi"><div class="sb-kpi-val live">${m.conversingBots}</div><div class="sb-kpi-label">对话中</div></div>
    <div class="sb-kpi"><div class="sb-kpi-val warn">${m.needsYouBots}</div><div class="sb-kpi-label">待确认</div></div>
    <div class="sb-kpi"><div class="sb-kpi-val">${m.activeWorkers}</div><div class="sb-kpi-label">Worker</div></div>
  `

  const q = query.trim().toLowerCase()
  const bots = (snapshot?.bots || []).filter((b) => {
    if (!q) return true
    return `${b.name} ${b.host} ${b.statusLabel} ${b.specialty || ''}`.toLowerCase().includes(q)
  })

  if (bots.length === 0) {
    botList.innerHTML = '<div style="text-align:center;padding:24px 8px;color:var(--orca-muted-foreground,#64748b)">暂无匹配的 Bot</div>'
  } else {
    botList.innerHTML = bots
      .map((b) => {
        const rowCls =
          b.statusKind === 'needs-you'
            ? 'is-needs'
            : b.statusKind === 'working'
              ? 'is-working'
              : ''
        const pillCls =
          b.statusKind === 'needs-you' ? 'warn' : b.statusKind === 'working' ? 'live' : ''
        return `
          <div class="sb-bot-row ${rowCls}" data-bot-key="${esc(b.key)}">
            ${avatarHtml(b)}
            <div class="sb-bot-info">
              <div class="sb-bot-top">
                <span class="sb-bot-name">${esc(b.name)}</span>
                <span class="sb-pill ${pillCls}">${esc(b.statusLabel)}</span>
              </div>
              <div class="sb-bot-meta">${esc(b.host)} · ${b.activeWorkerCount} Worker · ${esc(b.latestSnippet || b.specialty || '空闲')}</div>
            </div>
          </div>`
      })
      .join('')

    botList.querySelectorAll('.sb-bot-row').forEach((row) => {
      row.addEventListener('click', async () => {
        const bot = (snapshot?.bots || []).find((x) => x.key === row.dataset.botKey)
        if (!bot || !hasOrca) return
        const chatId = bot.chats?.find((c) => c.home)?.id || bot.chats?.[0]?.id
        if (chatId) {
          await window.orca.plugin.request('swarm.focusTarget', {
            kind: 'bot-chat',
            botName: bot.name,
            chatId,
            environment: bot.environment
          })
        } else {
          await window.orca.plugin.request('swarm.openCanvas')
        }
      })
    })
  }

  if (snapshot?.generatedAt) {
    const d = new Date(snapshot.generatedAt)
    const hh = String(d.getHours()).padStart(2, '0')
    const mm = String(d.getMinutes()).padStart(2, '0')
    const ss = String(d.getSeconds()).padStart(2, '0')
    sbFooter.textContent = `${snapshot.environments.length} 个主机已连接 · 上次更新 ${hh}:${mm}:${ss}`
  }
}

sbSearch.addEventListener('input', () => {
  query = sbSearch.value
  render()
})

document.getElementById('btnOpenCanvas').addEventListener('click', async () => {
  if (!hasOrca) return
  const res = await window.orca.plugin.request('swarm.openCanvas', {
    fromRightSidebar: true,
    fullscreen: true
  })
  if (res && !res.ok) sbFooter.textContent = res.message
})

document.getElementById('btnNewBot').addEventListener('click', async () => {
  if (!hasOrca) return
  if (computerUse?.available && computerUse?.hasPermission) {
    const res = await window.orca.plugin.request('swarm.triggerNativeUi', { action: 'create-bot' }).catch(() => null)
    if (res?.usedNative) return
  }
  await window.orca.plugin.request('swarm.openCanvas', { fromRightSidebar: true, fullscreen: true })
})

document.getElementById('btnRefresh').addEventListener('click', async () => {
  if (!hasOrca) return
  sbFooter.textContent = '正在刷新…'
  snapshot = await window.orca.plugin.request('swarm.refresh')
  render()
})

async function init() {
  if (!hasOrca) return
  window.orca.on('theme', (t) => {
    document.documentElement.classList.toggle('dark', t?.colorScheme === 'dark')
  })
  window.orca.plugin.on('swarm.snapshot', (snap) => {
    snapshot = snap
    render()
    void fetchMissingAvatars(snap?.bots || [])
  })
  const boot = await window.orca.plugin.request('swarm.getBootstrap', { forceRefresh: false })
  if (boot.avatars) Object.assign(avatarCache, boot.avatars)
  if (boot.computerUse) computerUse = boot.computerUse
  snapshot = boot.snapshot
  render()
  void fetchMissingAvatars(boot.snapshot?.bots || [])
}

void init()
