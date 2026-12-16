// Minimal Orca-native avatar renderer backed by a deduplicated runtime avatarCache.
// Supports both `avatarDataUri` (standalone/demo) and `avatarKey` -> `avatarCache[avatarKey]`.

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function pickInitial(name, avatarId) {
  const clean = (name || '').trim()
  if (clean) {
    const first = Array.from(clean)[0]
    if (/[\u4e00-\u9fff]/.test(first)) return first
    const parts = clean.split(/[\s_-]+/).filter(Boolean)
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
    return clean.slice(0, 2).toUpperCase()
  }
  if (avatarId) return avatarId.replace(/^mascot:/i, '').slice(0, 2).toUpperCase()
  return 'B'
}

export function resolveAvatarSrc(bot, avatarCache = {}) {
  if (!bot) return null
  if (typeof bot.avatarDataUri === 'string' && bot.avatarDataUri.startsWith('data:image/')) {
    return bot.avatarDataUri
  }
  const key = bot.avatarKey || bot.avatar
  if (key && typeof avatarCache[key] === 'string' && avatarCache[key].startsWith('data:image/')) {
    return avatarCache[key]
  }
  if (bot.avatar && typeof avatarCache[bot.avatar] === 'string' && avatarCache[bot.avatar].startsWith('data:image/')) {
    return avatarCache[bot.avatar]
  }
  return null
}

export function renderBotAvatarHtml(bot, size = 54, avatarCache = {}) {
  const radius = Math.round(size * 0.28)
  const src = resolveAvatarSrc(bot, avatarCache)
  if (src) {
    return `<span class="orca-avatar orca-avatar-img" style="width:${size}px;height:${size}px;border-radius:${radius}px"><img src="${escapeHtml(src)}" alt="${escapeHtml(bot.name || 'Bot')}" draggable="false" /></span>`
  }

  const label = pickInitial(bot?.name, bot?.avatar)
  const fontSize = label.length > 1 ? Math.round(size * 0.34) : Math.round(size * 0.42)
  return `<span class="orca-avatar orca-avatar-fallback" style="width:${size}px;height:${size}px;border-radius:${radius}px;font-size:${fontSize}px">${escapeHtml(label)}</span>`
}
