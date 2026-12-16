// Document sync module for `.botswarm` custom editor files using `orca.document.session()`.
// Uses ID-based 3-way merging so concurrent saves or external edits never clobber user wiring.

export function createDefaultScene() {
  return {
    version: 1,
    kind: 'orca-bots-swarm-canvas',
    updatedAt: 0,
    viewStyle: 'card',
    positions: {},
    manualEdges: [],
    groups: [],
    nodeDomains: {},
    nodeColors: {},
    nodeAvatars: {},
    expandedHistoryBots: [],
    expandedChatsBots: [],
    hiddenChatIds: []
  }
}

export function normalizeScene(raw) {
  const empty = createDefaultScene()
  if (!raw || typeof raw !== 'object') return empty
  const positions = {}
  if (raw.positions && typeof raw.positions === 'object') {
    for (const [k, v] of Object.entries(raw.positions)) {
      if (v && typeof v.x === 'number' && typeof v.y === 'number') {
        positions[k] = { x: Math.round(v.x), y: Math.round(v.y) }
      }
    }
  }
  const manualEdges = Array.isArray(raw.manualEdges)
    ? raw.manualEdges.filter((e) => e && typeof e.id === 'string' && typeof e.source === 'string' && typeof e.target === 'string')
    : []
  const groups = Array.isArray(raw.groups)
    ? raw.groups.filter((g) => g && typeof g.id === 'string')
    : []
  return {
    version: 1,
    kind: 'orca-bots-swarm-canvas',
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
    viewStyle: raw.viewStyle === 'avatar' ? 'avatar' : 'card',
    positions,
    manualEdges,
    groups,
    nodeDomains: raw.nodeDomains && typeof raw.nodeDomains === 'object' ? { ...raw.nodeDomains } : {},
    nodeColors: raw.nodeColors && typeof raw.nodeColors === 'object' ? { ...raw.nodeColors } : {},
    nodeAvatars: raw.nodeAvatars && typeof raw.nodeAvatars === 'object' ? { ...raw.nodeAvatars } : {},
    expandedHistoryBots: Array.isArray(raw.expandedHistoryBots)
      ? Array.from(new Set(raw.expandedHistoryBots.filter((x) => typeof x === 'string')))
      : [],
    expandedChatsBots: Array.isArray(raw.expandedChatsBots)
      ? Array.from(new Set(raw.expandedChatsBots.filter((x) => typeof x === 'string')))
      : [],
    hiddenChatIds: Array.isArray(raw.hiddenChatIds)
      ? Array.from(new Set(raw.hiddenChatIds.filter((x) => typeof x === 'string')))
      : []
  }
}

function mergeArrayById(base, outside, mine) {
  const bMap = new Map(base.map((x) => [x.id, x]))
  const oMap = new Map(outside.map((x) => [x.id, x]))
  const mMap = new Map(mine.map((x) => [x.id, x]))
  const ids = new Set([...oMap.keys(), ...mMap.keys()])
  const out = []
  for (const id of ids) {
    const b = bMap.get(id)
    const o = oMap.get(id)
    const m = mMap.get(id)
    if (o && m) {
      const mineChanged = !b || JSON.stringify(b) !== JSON.stringify(m)
      out.push(mineChanged ? m : o)
    } else if (m && !o) {
      if (!b) out.push(m)
    } else if (o && !m) {
      if (!b) out.push(o)
    }
  }
  return out
}

function mergeRecord(base, outside, mine) {
  const keys = new Set([...Object.keys(outside), ...Object.keys(mine)])
  const out = {}
  for (const k of keys) {
    const hasB = Object.prototype.hasOwnProperty.call(base, k)
    const hasO = Object.prototype.hasOwnProperty.call(outside, k)
    const hasM = Object.prototype.hasOwnProperty.call(mine, k)
    if (hasO && hasM) {
      const mineChanged = !hasB || JSON.stringify(base[k]) !== JSON.stringify(mine[k])
      out[k] = mineChanged ? mine[k] : outside[k]
    } else if (hasM && !hasO) {
      if (!hasB) out[k] = mine[k]
    } else if (hasO && !hasM) {
      if (!hasB) out[k] = outside[k]
    }
  }
  return out
}

function mergeStringSet(base, outside, mine) {
  const bSet = new Set(base || [])
  const oSet = new Set(outside || [])
  const mSet = new Set(mine || [])
  const all = new Set([...oSet, ...mSet])
  const out = []
  for (const id of all) {
    const inB = bSet.has(id)
    const inO = oSet.has(id)
    const inM = mSet.has(id)
    if (inO && inM) out.push(id)
    else if (inM && !inO && !inB) out.push(id)
    else if (inO && !inM && !inB) out.push(id)
  }
  return out
}

export function mergeScenes(base, outside, mine) {
  const b = normalizeScene(base)
  const o = normalizeScene(outside)
  const m = normalizeScene(mine)
  return {
    version: 1,
    kind: 'orca-bots-swarm-canvas',
    updatedAt: Math.max(b.updatedAt, o.updatedAt, m.updatedAt),
    viewStyle: m.viewStyle !== b.viewStyle ? m.viewStyle : o.viewStyle,
    positions: mergeRecord(b.positions, o.positions, m.positions),
    manualEdges: mergeArrayById(b.manualEdges, o.manualEdges, m.manualEdges),
    groups: mergeArrayById(b.groups, o.groups, m.groups),
    nodeDomains: mergeRecord(b.nodeDomains, o.nodeDomains, m.nodeDomains),
    nodeColors: mergeRecord(b.nodeColors, o.nodeColors, m.nodeColors),
    nodeAvatars: mergeRecord(b.nodeAvatars, o.nodeAvatars, m.nodeAvatars),
    expandedHistoryBots: Array.from(new Set([...o.expandedHistoryBots, ...m.expandedHistoryBots])),
    expandedChatsBots: mergeStringSet(b.expandedChatsBots, o.expandedChatsBots, m.expandedChatsBots),
    hiddenChatIds: mergeStringSet(b.hiddenChatIds, o.hiddenChatIds, m.hiddenChatIds)
  }
}

export function decodeDocumentContent(content) {
  if (!content || content.kind !== 'text' || !content.text.trim()) {
    return createDefaultScene()
  }
  try {
    return normalizeScene(JSON.parse(content.text))
  } catch {
    return createDefaultScene()
  }
}

export function encodeDocumentContent(scene) {
  return {
    kind: 'text',
    text: `${JSON.stringify(normalizeScene(scene), null, 2)}\n`
  }
}

export function startDocumentSession() {
  if (typeof globalThis.orca === 'undefined' || !globalThis.orca.document) {
    return Promise.resolve(null)
  }
  return globalThis.orca.document.session({
    decode: decodeDocumentContent,
    encode: encodeDocumentContent,
    merge: mergeScenes,
    debounceMs: 320
  })
}
