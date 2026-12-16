// Minimal Avatar-Token Spatial Layout & Calm Edge Routing
// Designed to stay airy, refined, and scannable with 30–50+ Bots on screen.

export const BOT_AVATAR_SIZE = 54
export const BOT_NODE_W = 86
export const BOT_NODE_H = 88

export const WORKER_CHIP_W = 128
export const WORKER_CHIP_H = 26

export const SUBAGENT_CHIP_W = 108
export const SUBAGENT_CHIP_H = 22

// Restrained Orca monochrome idle strokes; semantic color ONLY when actively calling
export const RELATION_STYLES = {
  dispatch: { label: '派发', idleColor: '#bdbdbd', activeColor: '#171717', dash: '4 4' },
  handoff: { label: '交接', idleColor: '#bdbdbd', activeColor: '#0284c7', dash: '4 4' },
  review: { label: '审查', idleColor: '#bdbdbd', activeColor: '#10b981', dash: '4 4' },
  question: { label: '咨询', idleColor: '#bdbdbd', activeColor: '#d97706', dash: '4 4' },
  sync: { label: '同步', idleColor: '#c8c8c8', activeColor: '#10b981', dash: '3 4' }
}

/**
 * Computes clean gallery-spaced coordinates for dozens of compact Bot avatar tokens,
 * clustered gently by host/domain with generous breathing room.
 */
export function computeAutoLayout(bots, nodeDomains = {}) {
  const byGroup = new Map()
  for (const bot of bots) {
    const grp = nodeDomains[bot.key] || bot.host || 'local'
    if (!byGroup.has(grp)) byGroup.set(grp, [])
    byGroup.get(grp).push(bot)
  }

  const positions = {}
  const groups = Array.from(byGroup.entries())
  const colStep = 148
  const rowStep = 142
  const groupGapX = 110
  let cursorX = 110
  const startY = 128

  for (const [, grpBots] of groups) {
    const cols = grpBots.length <= 2 ? 1 : grpBots.length <= 6 ? 2 : grpBots.length <= 12 ? 3 : 4
    for (let i = 0; i < grpBots.length; i++) {
      const bot = grpBots[i]
      const col = i % cols
      const row = Math.floor(i / cols)
      positions[bot.key] = {
        x: Math.round(cursorX + col * colStep),
        y: Math.round(startY + row * rowStep)
      }
    }
    const usedCols = Math.min(cols, grpBots.length)
    cursorX += usedCols * colStep + groupGapX
  }

  return positions
}

/**
 * Returns the exact bounding box of the 54×54 squircle avatar inside the Bot node
 * so edges connect cleanly to the avatar perimeter rather than floating in empty space.
 */
export function getAvatarRect(pos) {
  const offsetX = (BOT_NODE_W - BOT_AVATAR_SIZE) / 2
  return {
    x: pos.x + offsetX,
    y: pos.y,
    w: BOT_AVATAR_SIZE,
    h: BOT_AVATAR_SIZE
  }
}

/**
 * Places active Child Workers & Tier-3 Subagents as ultra-light miniature satellite chips
 * branching gently beneath their Bot avatar.
 */
export function computeSatelliteLayout(bots, botPositions, expandedHistorySet, showSettledDefault) {
  const workerPositions = {}
  const subagentPositions = {}
  const branchLinks = []

  for (const bot of bots) {
    const bPos = botPositions[bot.key]
    if (!bPos) continue

    const showHistory = showSettledDefault || expandedHistorySet.has(bot.key)
    const visibleWorkers = (bot.workers || []).filter((w) => w.isActive || showHistory).slice(0, 5)
    const cx = bPos.x + BOT_NODE_W / 2
    const anchorBottomY = bPos.y + BOT_NODE_H + 2

    if (visibleWorkers.length > 0) {
      const gap = 10
      const totalW = visibleWorkers.length * WORKER_CHIP_W + (visibleWorkers.length - 1) * gap
      const startX = Math.round(cx - totalW / 2)
      const workerY = Math.round(anchorBottomY + 20)

      visibleWorkers.forEach((w, idx) => {
        const wx = startX + idx * (WORKER_CHIP_W + gap)
        const wy = workerY
        workerPositions[w.id] = { x: wx, y: wy }
        branchLinks.push({
          id: `branch:${bot.key}:${w.id}`,
          kind: 'worker-branch',
          active: w.isActive,
          fromX: cx,
          fromY: anchorBottomY,
          toX: wx + WORKER_CHIP_W / 2,
          toY: wy
        })

        const visibleSubs = (w.subagents || []).slice(0, 3)
        visibleSubs.forEach((sub, sIdx) => {
          const sx = Math.round(wx + 14)
          const sy = Math.round(wy + WORKER_CHIP_H + 10 + sIdx * (SUBAGENT_CHIP_H + 6))
          subagentPositions[sub.id] = { x: sx, y: sy }
          branchLinks.push({
            id: `branch:${w.id}:${sub.id}`,
            kind: 'subagent-branch',
            active: sub.status === 'working',
            fromX: wx + 8,
            fromY: wy + WORKER_CHIP_H,
            toX: sx,
            toY: sy + SUBAGENT_CHIP_H / 2
          })
        })
      })
    }

    const directSubs = (bot.directSubagents || []).slice(0, 3)
    if (directSubs.length > 0) {
      const baseSubY = visibleWorkers.length > 0 ? bPos.y + 4 : anchorBottomY + 14
      const baseSubX = visibleWorkers.length > 0 ? bPos.x + BOT_NODE_W + 16 : cx - SUBAGENT_CHIP_W / 2
      directSubs.forEach((sub, sIdx) => {
        const sx = Math.round(baseSubX)
        const sy = Math.round(baseSubY + sIdx * (SUBAGENT_CHIP_H + 6))
        subagentPositions[sub.id] = { x: sx, y: sy }
        branchLinks.push({
          id: `branch:${bot.key}:${sub.id}`,
          kind: 'subagent-branch',
          active: sub.status === 'working',
          fromX: visibleWorkers.length > 0 ? bPos.x + (BOT_NODE_W + BOT_AVATAR_SIZE) / 2 : cx,
          fromY: visibleWorkers.length > 0 ? bPos.y + BOT_AVATAR_SIZE / 2 : anchorBottomY,
          toX: sx,
          toY: sy + SUBAGENT_CHIP_H / 2
        })
      })
    }
  }

  return { workerPositions, subagentPositions, branchLinks }
}

/**
 * Clean minimal connector routing between two Bot avatar squircles.
 */
export function buildEdgeGeometry(srcPos, dstPos, style = 'bezier', pairIndex = 0, srcHasBottomChildren = false) {
  const src = getAvatarRect(srcPos)
  const dst = getAvatarRect(dstPos)
  const scx = src.x + src.w / 2
  const scy = src.y + src.h / 2
  const dcx = dst.x + dst.w / 2
  const dcy = dst.y + dst.h / 2
  const dx = dcx - scx
  const dy = dcy - scy
  const pad = 7
  const offset = pairIndex === 0 ? 0 : (pairIndex % 2 === 1 ? 1 : -1) * Math.ceil(pairIndex / 2) * 22

  // If vertical edge and source has satellite workers below it, curve gracefully around the right side
  if (srcHasBottomChildren && dy > 0 && Math.abs(dx) < 110) {
    const sx = src.x + src.w + pad
    const sy = scy
    const tx = dst.x + dst.w + pad
    const ty = dcy
    const bow = Math.max(118, Math.abs(dy) * 0.48) + offset
    const cx = Math.max(sx, tx) + bow
    const d = `M ${sx} ${sy} C ${cx} ${sy}, ${cx} ${ty}, ${tx} ${ty}`
    const midX = 0.125 * sx + 0.75 * cx + 0.125 * tx
    const midY = (sy + ty) / 2
    return { d, midX, midY, sx, sy, tx, ty }
  }

  let sx, sy, tx, ty, startDir, endDir
  if (Math.abs(dx) >= Math.abs(dy) * 0.85) {
    if (dx >= 0) {
      sx = src.x + src.w + pad
      sy = scy + offset * 0.25
      tx = dst.x - pad
      ty = dcy + offset * 0.25
      startDir = 'right'
      endDir = 'left'
    } else {
      sx = src.x - pad
      sy = scy + offset * 0.25
      tx = dst.x + dst.w + pad
      ty = dcy + offset * 0.25
      startDir = 'left'
      endDir = 'right'
    }
  } else if (dy >= 0) {
    sx = scx + offset * 0.35
    sy = srcPos.y + BOT_NODE_H + 4
    tx = dcx + offset * 0.35
    ty = dst.y - pad
    startDir = 'bottom'
    endDir = 'top'
  } else {
    sx = scx + offset * 0.35
    sy = src.y - pad
    tx = dcx + offset * 0.35
    ty = dstPos.y + BOT_NODE_H + 4
    startDir = 'top'
    endDir = 'bottom'
  }

  if (style === 'orthogonal') {
    const r = 10
    if (startDir === 'right' || startDir === 'left') {
      const midX = Math.round((sx + tx) / 2 + offset * 0.5)
      if (Math.abs(ty - sy) < r * 2.2) {
        return { d: `M ${sx} ${sy} L ${tx} ${ty}`, midX: (sx + tx) / 2, midY: (sy + ty) / 2, sx, sy, tx, ty }
      }
      const dirX = tx >= sx ? 1 : -1
      const dirY = ty >= sy ? 1 : -1
      const d = [
        `M ${sx} ${sy}`,
        `L ${midX - dirX * r} ${sy}`,
        `Q ${midX} ${sy} ${midX} ${sy + dirY * r}`,
        `L ${midX} ${ty - dirY * r}`,
        `Q ${midX} ${ty} ${midX + dirX * r} ${ty}`,
        `L ${tx} ${ty}`
      ].join(' ')
      return { d, midX, midY: (sy + ty) / 2, sx, sy, tx, ty }
    } else {
      const midY = Math.round((sy + ty) / 2 + offset * 0.5)
      if (Math.abs(tx - sx) < r * 2.2) {
        return { d: `M ${sx} ${sy} L ${tx} ${ty}`, midX: (sx + tx) / 2, midY: (sy + ty) / 2, sx, sy, tx, ty }
      }
      const dirX = tx >= sx ? 1 : -1
      const dirY = ty >= sy ? 1 : -1
      const d = [
        `M ${sx} ${sy}`,
        `L ${sx} ${midY - dirY * r}`,
        `Q ${sx} ${midY} ${sx + dirX * r} ${midY}`,
        `L ${tx - dirX * r} ${midY}`,
        `Q ${tx} ${midY} ${tx} ${midY + dirY * r}`,
        `L ${tx} ${ty}`
      ].join(' ')
      return { d, midX: (sx + tx) / 2, midY, sx, sy, tx, ty }
    }
  }

  // Smooth restrained cubic Bezier curve (default for avatar-to-avatar minimalism)
  const dist = Math.hypot(tx - sx, ty - sy)
  const pull = Math.min(110, Math.max(38, dist * 0.34))
  const c1x = sx + (startDir === 'right' ? pull : startDir === 'left' ? -pull : 0)
  const c1y = sy + (startDir === 'bottom' ? pull : startDir === 'top' ? -pull : 0) + offset * 0.4
  const c2x = tx + (endDir === 'right' ? pull : endDir === 'left' ? -pull : 0)
  const c2y = ty + (endDir === 'bottom' ? pull : endDir === 'top' ? -pull : 0) + offset * 0.4
  const d = `M ${sx} ${sy} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${tx} ${ty}`
  const midX = 0.125 * sx + 0.375 * c1x + 0.375 * c2x + 0.125 * tx
  const midY = 0.125 * sy + 0.375 * c1y + 0.375 * c2y + 0.125 * ty
  return { d, midX, midY, sx, sy, tx, ty }
}

export function buildBranchPath(link) {
  const { fromX, fromY, toX, toY, kind } = link
  if (kind === 'subagent-branch') {
    const r = 6
    const cornerY = Math.max(fromY + 3, toY - r)
    return `M ${fromX} ${fromY} L ${fromX} ${cornerY} Q ${fromX} ${toY} ${fromX + r} ${toY} L ${toX} ${toY}`
  }
  const cy = fromY + (toY - fromY) * 0.55
  return `M ${fromX} ${fromY} C ${fromX} ${cy}, ${toX} ${cy}, ${toX} ${toY}`
}
