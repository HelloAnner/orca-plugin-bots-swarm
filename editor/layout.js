// Structured Orca-native spatial layout engine supporting two crisp modes:
// 1. `card` (Default): Executive Enterprise Card (204x84) with aligned host zones
// 2. `avatar`: Ultra-compact Orca Avatar Token (112x88 slot, 54x54 squircle) for 50+ Bots
// Both modes share tree-trunk Worker/Subagent alignment and obstacle-free orthogonal corridor routing.

export const BOT_AVATAR_SIZE = 54
export const BOT_NODE_W = 112
export const BOT_NODE_H = 88

export const CARD_NODE_W = 204
export const CARD_NODE_H = 84

export const WORKER_CHIP_W = 136
export const WORKER_CHIP_H = 24
export const SUBAGENT_CHIP_W = 122
export const SUBAGENT_CHIP_H = 21

const TREE_TOP_GAP = 12

// Calm monochrome Orca idle strokes; purposeful semantic ink only when actively calling
export const RELATION_STYLES = {
  dispatch: { label: '派发', idleColor: '#a3a3a3', activeColor: '#2563eb', dash: '5 4' },
  handoff: { label: '交接', idleColor: '#a3a3a3', activeColor: '#d97706', dash: '5 4' },
  review: { label: '审查', idleColor: '#a3a3a3', activeColor: '#10b981', dash: '5 4' },
  question: { label: '咨询', idleColor: '#a3a3a3', activeColor: '#0284c7', dash: '4 4' },
  sync: { label: '同步', idleColor: '#b5b5b5', activeColor: '#10b981', dash: '4 4' }
}

export function getNodeMetrics(viewStyle = 'card') {
  if (viewStyle === 'avatar') {
    return {
      viewStyle: 'avatar',
      nodeW: BOT_NODE_W,
      nodeH: BOT_NODE_H,
      colStep: 178,
      minRowGap: 64,
      padX: 34,
      padTop: 50,
      padBottom: 32,
      zoneGapX: 84,
      workerW: WORKER_CHIP_W,
      workerH: WORKER_CHIP_H,
      workerStepY: 30,
      subW: SUBAGENT_CHIP_W,
      subH: SUBAGENT_CHIP_H,
      subStepY: 26,
      trunkOffsetX: 14
    }
  }
  return {
    viewStyle: 'card',
    nodeW: CARD_NODE_W,
    nodeH: CARD_NODE_H,
    colStep: 256,
    minRowGap: 62,
    padX: 28,
    padTop: 48,
    padBottom: 28,
    zoneGapX: 76,
    workerW: 184,
    workerH: 26,
    workerStepY: 32,
    subW: 168,
    subH: 22,
    subStepY: 27,
    trunkOffsetX: 12
  }
}

export function getAvatarRect(pos, viewStyle = 'card') {
  if (viewStyle === 'card') {
    return {
      x: pos.x,
      y: pos.y,
      w: CARD_NODE_W,
      h: CARD_NODE_H
    }
  }
  const offsetX = (BOT_NODE_W - BOT_AVATAR_SIZE) / 2
  return {
    x: pos.x + offsetX,
    y: pos.y,
    w: BOT_AVATAR_SIZE,
    h: BOT_AVATAR_SIZE
  }
}

export function getVisibleWorkersForBot(bot, expandedHistorySet, showSettledDefault) {
  const showHistory = Boolean(showSettledDefault) || (expandedHistorySet && expandedHistorySet.has(bot.key))
  return (bot.workers || []).filter((w) => w.isActive || showHistory).slice(0, 6)
}

export function computeBotTreeFootprint(
  bot,
  expandedHistorySet,
  showSettledDefault,
  viewStyle = 'card'
) {
  const m = getNodeMetrics(viewStyle)
  const visibleWorkers = getVisibleWorkersForBot(bot, expandedHistorySet, showSettledDefault)
  const directSubs = (bot.directSubagents || []).slice(0, 3)

  if (visibleWorkers.length === 0 && directSubs.length === 0) {
    return { extraHeight: 0, extraRight: 0 }
  }

  let cursorY = TREE_TOP_GAP
  let maxRight = m.nodeW
  for (const w of visibleWorkers) {
    cursorY += m.workerStepY
    maxRight = Math.max(maxRight, m.trunkOffsetX + 12 + m.workerW)
    const subs = (w.subagents || []).slice(0, 3)
    for (let i = 0; i < subs.length; i++) {
      cursorY += m.subStepY
      maxRight = Math.max(maxRight, m.trunkOffsetX + 26 + m.subW)
    }
  }
  for (let i = 0; i < directSubs.length; i++) {
    cursorY += m.subStepY
    maxRight = Math.max(maxRight, m.trunkOffsetX + 12 + m.subW)
  }

  return {
    extraHeight: cursorY + 4,
    extraRight: Math.max(0, maxRight - m.nodeW)
  }
}

function formatZoneTitle(groupKey, bots) {
  const first = bots[0]
  if (first && first.isLocal && groupKey === first.host) {
    return `${groupKey} · 本机`
  }
  return groupKey
}

function rectOverlapsRect(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
}

/**
 * Returns true if any two positioned Bots would overlap under the given viewStyle metrics
 * (used when switching from compact Avatar mode to wider Enterprise Card mode).
 */
export function hasAnyNodeOverlap(bots, positions, viewStyle = 'card') {
  const m = getNodeMetrics(viewStyle)
  const pad = 10
  const rects = []
  for (const bot of bots) {
    const p = positions[bot.key]
    if (!p) continue
    rects.push({ x: p.x - pad, y: p.y - pad, w: m.nodeW + pad * 2, h: m.nodeH + pad * 2 })
  }
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      if (rectOverlapsRect(rects[i], rects[j])) return true
    }
  }
  return false
}

/**
 * Computes strictly aligned, row-height-aware grid coordinates grouped by host/domain,
 * plus clean translucent Auto Zone bounding boxes.
 */
export function computeAutoLayout(
  bots,
  nodeDomains = {},
  expandedHistorySet = new Set(),
  showSettledDefault = false,
  viewStyle = 'card'
) {
  const m = getNodeMetrics(viewStyle)
  const byGroup = new Map()
  for (const bot of bots) {
    const grp = nodeDomains[bot.key] || bot.host || 'local'
    if (!byGroup.has(grp)) byGroup.set(grp, [])
    byGroup.get(grp).push(bot)
  }

  // Keep active / needs-you bots toward the top of each zone for instant executive scanability
  const priorityScore = (b) => {
    if (b.statusKind === 'needs-you') return 0
    if (b.statusKind === 'working') return 1
    if (b.activeWorkerCount > 0) return 2
    if (b.statusKind === 'waiting') return 3
    if (b.paused) return 5
    return 4
  }

  const positions = {}
  const autoZones = []
  const groups = Array.from(byGroup.entries())

  let cursorX = 80
  const baseTopY = 96

  for (const [grpKey, rawGrpBots] of groups) {
    const grpBots = [...rawGrpBots].sort((a, b) => {
      const pa = priorityScore(a)
      const pb = priorityScore(b)
      if (pa !== pb) return pa - pb
      return a.name.localeCompare(b.name)
    })

    const cols = grpBots.length <= 3 ? 1 : grpBots.length <= 6 ? 2 : grpBots.length <= 12 ? 3 : 4
    const rows = Math.ceil(grpBots.length / cols)
    let curY = baseTopY + m.padTop
    let maxZoneRight = cursorX + m.padX + m.nodeW

    for (let r = 0; r < rows; r++) {
      let maxRowHeight = m.nodeH
      const rowBots = grpBots.slice(r * cols, (r + 1) * cols)

      rowBots.forEach((bot, c) => {
        const x = Math.round(cursorX + m.padX + c * m.colStep)
        const y = Math.round(curY)
        positions[bot.key] = { x, y }
        const fp = computeBotTreeFootprint(bot, expandedHistorySet, showSettledDefault, viewStyle)
        maxRowHeight = Math.max(maxRowHeight, m.nodeH + fp.extraHeight)
        maxZoneRight = Math.max(maxZoneRight, x + m.nodeW + fp.extraRight)
      })

      curY += maxRowHeight + (r < rows - 1 ? m.minRowGap : 0)
    }

    const usedCols = Math.min(cols, grpBots.length)
    const minZoneWidth = m.padX * 2 + (usedCols - 1) * m.colStep + m.nodeW
    const zoneWidth = Math.max(minZoneWidth, maxZoneRight - cursorX + m.padX)
    const zoneHeight = Math.max(176, curY - baseTopY + m.padBottom)

    autoZones.push({
      id: `zone:${grpKey}`,
      key: grpKey,
      title: formatZoneTitle(grpKey, grpBots),
      count: grpBots.length,
      x: Math.round(cursorX),
      y: Math.round(baseTopY),
      width: Math.round(zoneWidth),
      height: Math.round(zoneHeight)
    })

    cursorX += zoneWidth + m.zoneGapX
  }

  return { positions, autoZones }
}

/**
 * Recomputes clean translucent auto-zone frames dynamically around current bot positions.
 * If the user manually dragged bots across host boundaries so two zone boxes would overlap,
 * returns [] so messy crossing dashed rectangles are never shown.
 */
export function computeZonesAroundPositions(
  bots,
  positions,
  nodeDomains = {},
  expandedHistorySet = new Set(),
  showSettledDefault = false,
  viewStyle = 'card'
) {
  const m = getNodeMetrics(viewStyle)
  const byGroup = new Map()
  for (const bot of bots) {
    if (!positions[bot.key]) continue
    const grp = nodeDomains[bot.key] || bot.host || 'local'
    if (!byGroup.has(grp)) byGroup.set(grp, [])
    byGroup.get(grp).push(bot)
  }

  const zones = []
  for (const [grpKey, grpBots] of byGroup.entries()) {
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const bot of grpBots) {
      const p = positions[bot.key]
      const fp = computeBotTreeFootprint(bot, expandedHistorySet, showSettledDefault, viewStyle)
      minX = Math.min(minX, p.x)
      minY = Math.min(minY, p.y)
      maxX = Math.max(maxX, p.x + m.nodeW + fp.extraRight)
      maxY = Math.max(maxY, p.y + m.nodeH + fp.extraHeight)
    }
    if (!Number.isFinite(minX)) continue
    zones.push({
      id: `zone:${grpKey}`,
      key: grpKey,
      title: formatZoneTitle(grpKey, grpBots),
      count: grpBots.length,
      x: Math.round(minX - m.padX),
      y: Math.round(minY - m.padTop),
      width: Math.round(Math.max(m.nodeW + m.padX * 2, maxX - minX + m.padX * 2)),
      height: Math.round(Math.max(164, maxY - minY + m.padTop + m.padBottom))
    })
  }

  // Prevent intersecting dashed frames if user manually dragged bots across host boundaries
  for (let i = 0; i < zones.length; i++) {
    for (let j = i + 1; j < zones.length; j++) {
      const a = { x: zones[i].x, y: zones[i].y, w: zones[i].width, h: zones[i].height }
      const b = { x: zones[j].x, y: zones[j].y, w: zones[j].width, h: zones[j].height }
      if (rectOverlapsRect(a, b)) return []
    }
  }

  return zones
}

/**
 * Places expanded Child Workers & Tier-3 Subagents along a crisp left-aligned
 * vertical tree trunk under each Bot, returning exact obstacle bounding rects.
 */
export function computeSatelliteLayout(
  bots,
  botPositions,
  expandedHistorySet,
  showSettledDefault,
  viewStyle = 'card'
) {
  const m = getNodeMetrics(viewStyle)
  const workerPositions = {}
  const subagentPositions = {}
  const branchLinks = []
  const obstacles = []

  for (const bot of bots) {
    const bPos = botPositions[bot.key]
    if (!bPos) continue

    obstacles.push({
      ownerId: bot.key,
      x: bPos.x - 6,
      y: bPos.y - 6,
      w: m.nodeW + 12,
      h: m.nodeH + 10
    })

    const visibleWorkers = getVisibleWorkersForBot(bot, expandedHistorySet, showSettledDefault)
    const directSubs = (bot.directSubagents || []).slice(0, 3)

    const trunkX = Math.round(bPos.x + m.trunkOffsetX)
    const trunkStartY = Math.round(bPos.y + m.nodeH + 1)
    let cursorY = trunkStartY + TREE_TOP_GAP

    for (const w of visibleWorkers) {
      const wx = Math.round(trunkX + 12)
      const wy = Math.round(cursorY)
      workerPositions[w.id] = { x: wx, y: wy }
      obstacles.push({
        ownerId: bot.key,
        x: wx - 4,
        y: wy - 3,
        w: m.workerW + 8,
        h: m.workerH + 6
      })

      branchLinks.push({
        id: `branch:${bot.key}:${w.id}`,
        kind: 'tree-branch',
        active: w.isActive,
        fromX: trunkX,
        fromY: trunkStartY,
        toX: wx,
        toY: Math.round(wy + m.workerH / 2)
      })

      cursorY += m.workerStepY

      const subs = (w.subagents || []).slice(0, 3)
      const subTrunkX = wx + 8
      const subStartY = wy + m.workerH
      for (const sub of subs) {
        const sx = Math.round(subTrunkX + 10)
        const sy = Math.round(cursorY)
        subagentPositions[sub.id] = { x: sx, y: sy }
        obstacles.push({
          ownerId: bot.key,
          x: sx - 4,
          y: sy - 2,
          w: m.subW + 8,
          h: m.subH + 4
        })
        branchLinks.push({
          id: `branch:${w.id}:${sub.id}`,
          kind: 'tree-branch',
          active: sub.status === 'working',
          fromX: subTrunkX,
          fromY: subStartY,
          toX: sx,
          toY: Math.round(sy + m.subH / 2)
        })
        cursorY += m.subStepY
      }
    }

    for (const sub of directSubs) {
      const sx = Math.round(trunkX + 12)
      const sy = Math.round(cursorY)
      subagentPositions[sub.id] = { x: sx, y: sy }
      obstacles.push({
        ownerId: bot.key,
        x: sx - 4,
        y: sy - 2,
        w: m.subW + 8,
        h: m.subH + 4
      })
      branchLinks.push({
        id: `branch:${bot.key}:${sub.id}`,
        kind: 'tree-branch',
        active: sub.status === 'working',
        fromX: trunkX,
        fromY: trunkStartY,
        toX: sx,
        toY: Math.round(sy + m.subH / 2)
      })
      cursorY += m.subStepY
    }
  }

  return { workerPositions, subagentPositions, branchLinks, obstacles }
}

export function buildBranchPath(link) {
  const { fromX, fromY, toX, toY } = link
  const r = Math.min(8, Math.max(2, Math.abs(toY - fromY) / 2, Math.abs(toX - fromX) / 2))
  if (Math.abs(toY - fromY) < 4) {
    return `M ${fromX} ${fromY} L ${toX} ${toY}`
  }
  const cornerY = toY - r
  return `M ${fromX} ${fromY} L ${fromX} ${cornerY} Q ${fromX} ${toY} ${fromX + r} ${toY} L ${toX} ${toY}`
}

// ===== Obstacle-Aware Orthogonal Corridor Router =====

function segmentHitsRect(p1, p2, r) {
  const minX = Math.min(p1.x, p2.x)
  const maxX = Math.max(p1.x, p2.x)
  const minY = Math.min(p1.y, p2.y)
  const maxY = Math.max(p1.y, p2.y)
  return maxX > r.x && minX < r.x + r.w && maxY > r.y && minY < r.y + r.h
}

function polylineStats(points, blockers) {
  let hits = 0
  let length = 0
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]
    const b = points[i + 1]
    length += Math.hypot(b.x - a.x, b.y - a.y)
    for (const r of blockers) {
      if (segmentHitsRect(a, b, r)) hits++
    }
  }
  return { hits, length, bends: Math.max(0, points.length - 2) }
}

function simplifyPolyline(pts) {
  const out = []
  for (const p of pts) {
    const prev = out[out.length - 1]
    if (prev && Math.abs(prev.x - p.x) < 1 && Math.abs(prev.y - p.y) < 1) continue
    out.push({ x: Math.round(p.x), y: Math.round(p.y) })
  }
  const cleaned = []
  for (let i = 0; i < out.length; i++) {
    const prev = cleaned[cleaned.length - 1]
    const cur = out[i]
    const next = out[i + 1]
    if (prev && next) {
      const sameX = prev.x === cur.x && cur.x === next.x
      const sameY = prev.y === cur.y && cur.y === next.y
      if (sameX || sameY) continue
    }
    cleaned.push(cur)
  }
  return cleaned
}

function polylineToRoundedSvgPath(points, radius = 10) {
  if (points.length < 2) return ''
  const parts = [`M ${points[0].x} ${points[0].y}`]
  for (let i = 1; i < points.length - 1; i++) {
    const p0 = points[i - 1]
    const p1 = points[i]
    const p2 = points[i + 1]
    const d1 = Math.hypot(p1.x - p0.x, p1.y - p0.y)
    const d2 = Math.hypot(p2.x - p1.x, p2.y - p1.y)
    const r = Math.min(radius, d1 / 2, d2 / 2)
    if (r < 2) {
      parts.push(`L ${p1.x} ${p1.y}`)
      continue
    }
    const ax = p1.x - ((p1.x - p0.x) / d1) * r
    const ay = p1.y - ((p1.y - p0.y) / d1) * r
    const bx = p1.x + ((p2.x - p1.x) / d2) * r
    const by = p1.y + ((p2.y - p1.y) / d2) * r
    parts.push(`L ${Math.round(ax)} ${Math.round(ay)} Q ${p1.x} ${p1.y} ${Math.round(bx)} ${Math.round(by)}`)
  }
  const last = points[points.length - 1]
  parts.push(`L ${last.x} ${last.y}`)
  return parts.join(' ')
}

function evaluateBestPillAnchor(points, obstacles, placedPills, estPillW = 136, estPillH = 24) {
  const candidates = []
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]
    const b = points[i + 1]
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    if (len < 22) continue
    const isHoriz = Math.abs(a.y - b.y) < 2
    for (const t of [0.5, 0.36, 0.64]) {
      const mx = a.x + (b.x - a.x) * t
      const my = a.y + (b.y - a.y) * t
      const pillRect = { x: mx - estPillW / 2 - 4, y: my - estPillH / 2 - 4, w: estPillW + 8, h: estPillH + 8 }
      let obsHits = 0
      for (const r of obstacles) {
        if (rectOverlapsRect(pillRect, r)) obsHits++
      }
      let pillHits = 0
      for (const pr of placedPills) {
        if (rectOverlapsRect(pillRect, pr)) pillHits++
      }
      const centerBonus = t === 0.5 ? 0 : 14
      const horizBonus = isHoriz ? 0 : 32
      const score = obsHits * 6000 + pillHits * 900 + horizBonus + centerBonus - Math.min(len, 240) * 0.12
      candidates.push({ mx, my, score, obsHits, pillHits, pillRect })
    }
  }

  candidates.sort((a, b) => a.score - b.score)
  return (
    candidates[0] || {
      mx: (points[0].x + points[points.length - 1].x) / 2,
      my: (points[0].y + points[points.length - 1].y) / 2,
      score: 1000,
      obsHits: 1,
      pillHits: 0,
      pillRect: { x: 0, y: 0, w: estPillW, h: estPillH }
    }
  )
}

/**
 * Computes a clean, obstacle-free orthogonal corridor (default) or Bezier curve
 * between two Bot nodes, optimizing both wire AND label pill clearance.
 */
export function buildEdgeGeometry(
  srcKey,
  dstKey,
  srcPos,
  dstPos,
  style = 'orthogonal',
  pairIndex = 0,
  obstacles = [],
  placedPills = [],
  srcHasBottomChildren = false,
  viewStyle = 'card'
) {
  const m = getNodeMetrics(viewStyle)
  const src = getAvatarRect(srcPos, viewStyle)
  const dst = getAvatarRect(dstPos, viewStyle)
  const scx = src.x + src.w / 2
  const scy = src.y + src.h / 2
  const dcx = dst.x + dst.w / 2
  const dcy = dst.y + dst.h / 2
  const dx = dcx - scx
  const dy = dcy - scy
  const pad = 7
  const laneOffset = pairIndex === 0 ? 0 : (pairIndex % 2 === 1 ? 1 : -1) * Math.ceil(pairIndex / 2) * 28

  const blockers = obstacles.filter((o) => o.ownerId !== srcKey && o.ownerId !== dstKey)
  const allObsIncludingTree = obstacles.filter((o) => {
    if (o.ownerId === dstKey && o.y < dstPos.y + m.nodeH) return false
    if (o.ownerId === srcKey && o.y < srcPos.y + m.nodeH) return false
    return true
  })

  if (style === 'bezier') {
    let sx, sy, tx, ty, startDir, endDir
    if (Math.abs(dx) >= Math.abs(dy) * 0.8) {
      sx = dx >= 0 ? src.x + src.w + pad : src.x - pad
      sy = scy + laneOffset * 0.25
      tx = dx >= 0 ? dst.x - pad : dst.x + dst.w + pad
      ty = dcy + laneOffset * 0.25
      startDir = dx >= 0 ? 'right' : 'left'
      endDir = dx >= 0 ? 'left' : 'right'
    } else {
      sx = scx + laneOffset * 0.35
      sy = dy >= 0 ? srcPos.y + m.nodeH + 4 : src.y - pad
      tx = dcx + laneOffset * 0.35
      ty = dy >= 0 ? dst.y - pad : dstPos.y + m.nodeH + 4
      startDir = dy >= 0 ? 'bottom' : 'top'
      endDir = dy >= 0 ? 'top' : 'bottom'
    }
    const dist = Math.hypot(tx - sx, ty - sy)
    const pull = Math.min(110, Math.max(40, dist * 0.35))
    const c1x = sx + (startDir === 'right' ? pull : startDir === 'left' ? -pull : 0)
    const c1y = sy + (startDir === 'bottom' ? pull : startDir === 'top' ? -pull : 0)
    const c2x = tx + (endDir === 'right' ? pull : endDir === 'left' ? -pull : 0)
    const c2y = ty + (endDir === 'bottom' ? pull : endDir === 'top' ? -pull : 0)
    const d = `M ${Math.round(sx)} ${Math.round(sy)} C ${Math.round(c1x)} ${Math.round(c1y)}, ${Math.round(c2x)} ${Math.round(c2y)}, ${Math.round(tx)} ${Math.round(ty)}`
    const midX = Math.round(0.125 * sx + 0.375 * c1x + 0.375 * c2x + 0.125 * tx)
    const midY = Math.round(0.125 * sy + 0.375 * c1y + 0.375 * c2y + 0.125 * ty)
    placedPills.push({ x: midX - 68, y: midY - 12, w: 136, h: 24 })
    return { d, midX, midY }
  }

  // Port positions on node perimeter
  const sTop = { x: scx, y: src.y - pad }
  const sBot = { x: scx, y: srcPos.y + m.nodeH + 4 }
  const sRight = { x: src.x + src.w + pad, y: scy }
  const sLeft = { x: src.x - pad, y: scy }

  const dTop = { x: dcx, y: dst.y - pad }
  const dBot = { x: dcx, y: dstPos.y + m.nodeH + 4 }
  const dRight = { x: dst.x + dst.w + pad, y: dcy }
  const dLeft = { x: dst.x - pad, y: dcy }

  const spanMinX = Math.min(srcPos.x, dstPos.x) - 20
  const spanMaxX = Math.max(srcPos.x + m.nodeW, dstPos.x + m.nodeW) + 20
  const spanMinY = Math.min(srcPos.y, dstPos.y) - 20
  const spanMaxY = Math.max(srcPos.y + m.nodeH, dstPos.y + m.nodeH) + 20
  const midObstacles = allObsIncludingTree.filter(
    (r) => r.x + r.w > spanMinX && r.x < spanMaxX && r.y + r.h > spanMinY && r.y < spanMaxY
  )

  const highestObsY = midObstacles.reduce((acc, r) => Math.min(acc, r.y), Math.min(src.y, dst.y))
  const lowestObsY = midObstacles.reduce(
    (acc, r) => Math.max(acc, r.y + r.h),
    Math.max(srcPos.y + m.nodeH, dstPos.y + m.nodeH)
  )
  const rightmostObsX = midObstacles.reduce(
    (acc, r) => Math.max(acc, r.x + r.w),
    Math.max(srcPos.x + m.nodeW, dstPos.x + m.nodeW)
  )
  const leftmostObsX = midObstacles.reduce((acc, r) => Math.min(acc, r.x), Math.min(srcPos.x, dstPos.x))

  const candidates = []

  // Candidate 1: Horizontal mid-aisle (Right -> Left or Left -> Right)
  if (Math.abs(dx) >= m.nodeW * 0.7) {
    const start = dx >= 0 ? sRight : sLeft
    const end = dx >= 0 ? dLeft : dRight
    const midX = Math.round((start.x + end.x) / 2 + laneOffset * 0.6)
    candidates.push(simplifyPolyline([start, { x: midX, y: start.y }, { x: midX, y: end.y }, end]))
  }

  // Candidate 2: Vertical direct aisle (Bottom -> Top or Top -> Bottom)
  if (Math.abs(dy) >= m.nodeH * 0.8 && !(dy > 0 && srcHasBottomChildren)) {
    const start = dy >= 0 ? sBot : sTop
    const end = dy >= 0 ? dTop : dBot
    const midY = Math.round((start.y + end.y) / 2 + laneOffset * 0.6)
    candidates.push(simplifyPolyline([start, { x: start.x, y: midY }, { x: end.x, y: midY }, end]))
  }

  // Candidate 3: Right side corridor
  {
    const aisleX = Math.round(Math.max(rightmostObsX + 34, Math.max(sRight.x, dRight.x) + 46) + Math.abs(laneOffset))
    candidates.push(simplifyPolyline([sRight, { x: aisleX, y: sRight.y }, { x: aisleX, y: dRight.y }, dRight]))
  }

  // Candidate 4: Left side corridor
  {
    const aisleX = Math.round(Math.min(leftmostObsX - 34, Math.min(sLeft.x, dLeft.x) - 46) - Math.abs(laneOffset))
    candidates.push(simplifyPolyline([sLeft, { x: aisleX, y: sLeft.y }, { x: aisleX, y: dLeft.y }, dLeft]))
  }

  // Candidate 5: Upper sky corridor (Top -> Glide cleanly above zone borders & header pills -> Top)
  {
    const skyY = Math.round(Math.min(highestObsY - 58, Math.min(sTop.y, dTop.y) - 58) - Math.abs(laneOffset))
    candidates.push(simplifyPolyline([sTop, { x: sTop.x, y: skyY }, { x: dTop.x, y: skyY }, dTop]))
  }

  // Candidate 6: Lower floor corridor
  if (!srcHasBottomChildren) {
    const floorY = Math.round(Math.max(lowestObsY + 34, Math.max(sBot.y, dBot.y) + 34) + Math.abs(laneOffset))
    candidates.push(simplifyPolyline([sBot, { x: sBot.x, y: floorY }, { x: dBot.x, y: floorY }, dBot]))
  }

  // Jointly score BOTH wire collisions AND midpoint pill clearance!
  let bestPts = candidates[0] || [sRight, dLeft]
  let bestPill = evaluateBestPillAnchor(bestPts, obstacles, placedPills)
  let bestScore = Infinity

  for (const pts of candidates) {
    const st = polylineStats(pts, allObsIncludingTree)
    const softSt = polylineStats(pts, blockers)
    const pill = evaluateBestPillAnchor(pts, obstacles, placedPills)
    const score =
      st.hits * 14000 +
      softSt.hits * 9000 +
      pill.obsHits * 6500 +
      pill.pillHits * 1000 +
      st.bends * 32 +
      st.length
    if (score < bestScore) {
      bestScore = score
      bestPts = pts
      bestPill = pill
    }
  }

  const d = polylineToRoundedSvgPath(bestPts, 10)
  placedPills.push(bestPill.pillRect)
  return { d, midX: Math.round(bestPill.mx), midY: Math.round(bestPill.my) }
}
