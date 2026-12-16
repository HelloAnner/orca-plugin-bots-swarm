// Minimal monochrome fallback avatar matching Orca's native neutral UI when local Orca desktop assets aren't present.
// Primary path always renders bot.avatarDataUri loaded at runtime from Orca.app / bot folder.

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

export function renderBotAvatarHtml(bot, size = 32) {
  const radius = Math.round(size * 0.28)
  if (bot && typeof bot.avatarDataUri === 'string' && bot.avatarDataUri.startsWith('data:image/')) {
    return `<span class="orca-avatar orca-avatar-img" style="width:${size}px;height:${size}px;border-radius:${radius}px"><img src="${escapeHtml(bot.avatarDataUri)}" alt="${escapeHtml(bot.name || 'Bot')}" draggable="false" /></span>`
  }

  const label = pickInitial(bot?.name, bot?.avatar)
  const fontSize = label.length > 1 ? Math.round(size * 0.35) : Math.round(size * 0.43)
  return `<span class="orca-avatar orca-avatar-fallback" style="width:${size}px;height:${size}px;border-radius:${radius}px;font-size:${fontSize}px">${escapeHtml(label)}</span>`
}
