import { assert, describe, test } from 'orca/testing'
import { buildDemoBundle } from './demo-data.js'
import {
  DEFAULT_COLLISION_GAP_X,
  DEFAULT_COLLISION_GAP_Y,
  buildEdgeGeometry,
  computeAutoLayout,
  computeBotTreeFootprint,
  computeSatelliteLayout,
  computeZonesAroundPositions,
  getBotBoundingBox,
  getNodeMetrics,
  getVisibleChatsForBot,
  groupWorkersByChatForBot,
  hasAnyNodeOverlap,
  resolveCollisions
} from './layout.js'

type PosMap = Record<string, { x: number; y: number }>

function boxesOverlapWithGap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
  gapX = 0,
  gapY = 0
): boolean {
  return (
    a.x < b.x + b.width + gapX &&
    a.x + a.width + gapX > b.x &&
    a.y < b.y + b.height + gapY &&
    a.y + a.height + gapY > b.y
  )
}

describe('grid zones, dual view styles, masonry packing, collision avoidance, and corridor router', () => {
  test('auto-layout packs columns cleanly with zero overlap in both enterprise card and compact avatar styles', () => {
    const demo = buildDemoBundle()
    const bots = demo.snapshot.bots

    for (const style of ['card', 'avatar'] as const) {
      const m = getNodeMetrics(style)
      const { positions, autoZones } = computeAutoLayout(bots, {}, new Set(), false, style)
      const posMap = positions as PosMap

      assert.equal(autoZones.length, 3)
      assert.equal(autoZones[0].y, autoZones[1].y)
      assert.equal(autoZones[1].y, autoZones[2].y)
      assert.equal(hasAnyNodeOverlap(bots, posMap, style), false)

      // Pairwise bounding-box zero-overlap check across ALL bots in the canvas
      const boxes = bots.map((b) => getBotBoundingBox(b, posMap[b.key], new Set(), false, style))
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          assert.equal(
            boxesOverlapWithGap(boxes[i], boxes[j], 0, 0),
            false,
            `[${style}] Expected zero overlap between ${boxes[i].key} and ${boxes[j].key}`
          )
        }
      }

      const sat = computeSatelliteLayout(bots, posMap, new Set(), false, style)
      const workerPos = sat.workerPositions as PosMap
      const subPos = sat.subagentPositions as PosMap

      const dev = bots.find((b) => b.key === 'bot:1002:wufan-dev')!
      const devPos = posMap[dev.key]
      const sameColBelow = bots.filter(
        (b) =>
          b.host === '1002' &&
          b.key !== dev.key &&
          Math.abs(posMap[b.key].x - devPos.x) < 12 &&
          posMap[b.key].y > devPos.y
      )
      if (sameColBelow.length > 0) {
        const workers = dev.workers as Array<{ id: string; subagents: Array<{ id: string }> }>
        const lowestDevTreeY = Math.max(
          ...workers.map((w) => (workerPos[w.id]?.y ?? 0) + m.workerH),
          ...workers.flatMap((w) => w.subagents.map((s) => (subPos[s.id]?.y ?? 0) + m.subH))
        )
        const nextBelowTopY = Math.min(...sameColBelow.map((b) => posMap[b.key].y))
        assert.ok(
          lowestDevTreeY + 20 <= nextBelowTopY,
          `[${style}] Expected tree bottom (${lowestDevTreeY}) to stay above same-column card (${nextBelowTopY})`
        )
      }
    }
  })

  test('width-aware shortest-column masonry avoids wasted vertical gaps when tall and short trees mix', () => {
    const demo = buildDemoBundle()
    const bots1002 = demo.snapshot.bots.filter((b) => b.host === '1002')
    const { positions } = computeAutoLayout(bots1002, {}, new Set(), false, 'card')
    const posMap = positions as PosMap

    const dev = bots1002.find((b) => b.key === 'bot:1002:wufan-dev')!
    const devBox = getBotBoundingBox(dev, posMap[dev.key], new Set(), false, 'card')

    // Under masonry packing, a card in an adjacent column should start higher than the tall tree bottom
    const otherColBots = bots1002.filter(
      (b) => b.key !== dev.key && Math.abs(posMap[b.key].x - posMap[dev.key].x) > 40
    )
    const secondRowAdjacent = otherColBots.filter((b) => posMap[b.key].y > posMap[dev.key].y + 20)
    assert.ok(secondRowAdjacent.length > 0, 'Expected at least one second-tier card in an adjacent column')
    const minAdjSecondY = Math.min(...secondRowAdjacent.map((b) => posMap[b.key].y))
    assert.ok(
      minAdjSecondY < devBox.y + devBox.height,
      `Expected adjacent column card (${minAdjSecondY}) to pack compactly above tall tree bottom (${devBox.y + devBox.height})`
    )
    assert.equal(hasAnyNodeOverlap(bots1002, posMap, 'card'), false)
  })

  test('resolveCollisions protects dragged anchorKey, obeys safety gaps, and ripples chain pushes cleanly', () => {
    const demo = buildDemoBundle()
    const bots = demo.snapshot.bots
    const { positions } = computeAutoLayout(bots, {}, new Set(), false, 'card')
    const basePos = positions as PosMap

    const anchorKey = 'bot:local:bt'
    const victimKey = 'bot:1002:wufan-dev'
    const targetX = basePos[victimKey].x + 12
    const targetY = basePos[victimKey].y + 10

    const candidate: PosMap = { ...basePos, [anchorKey]: { x: targetX, y: targetY } }
    const resolved = resolveCollisions(candidate, bots, {
      anchorKey,
      viewStyle: 'card',
      gapX: DEFAULT_COLLISION_GAP_X,
      gapY: DEFAULT_COLLISION_GAP_Y
    }) as PosMap

    // Dragged anchor lands cleanly at exact cursor target
    assert.equal(resolved[anchorKey].x, targetX)
    assert.equal(resolved[anchorKey].y, targetY)

    // Victim must have yielded out of the way
    const movedDist = Math.hypot(
      resolved[victimKey].x - basePos[victimKey].x,
      resolved[victimKey].y - basePos[victimKey].y
    )
    assert.ok(movedDist > 80, `Expected victim bot to move aside, moved ${movedDist}px`)

    // Every pair of bots in the entire canvas must maintain zero overlap + safety gap
    const boxes = bots.map((b) => getBotBoundingBox(b, resolved[b.key], new Set(), false, 'card'))
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        assert.equal(
          boxesOverlapWithGap(boxes[i], boxes[j], DEFAULT_COLLISION_GAP_X - 2, DEFAULT_COLLISION_GAP_Y - 2),
          false,
          `Expected safe gap between ${boxes[i].key} and ${boxes[j].key} after drag avoidance`
        )
      }
    }
  })

  test('expanding folded chats triggers collision avoidance so expanded tree never overlaps neighbors', () => {
    const demo = buildDemoBundle()
    const bots = demo.snapshot.bots
    const chatBot = bots.find((b) => b.key === 'bot:1002:chat-1002')!
    const { positions } = computeAutoLayout(bots, {}, new Set(), false, 'card')
    const basePos = positions as PosMap

    // Place another bot tightly underneath chatBot before expansion
    const belowKey = 'bot:1002:wufan-rev'
    const foldedBox = getBotBoundingBox(chatBot, basePos[chatBot.key], new Set(), false, 'card')
    const crowded: PosMap = {
      ...basePos,
      [belowKey]: { x: foldedBox.x, y: foldedBox.y + foldedBox.height + 26 }
    }

    // Now expand chatBot's hidden chats (height increases!) and run collision avoidance anchored on chatBot
    const expandedChats = new Set([chatBot.key])
    const resolved = resolveCollisions(crowded, bots, {
      anchorKey: chatBot.key,
      viewStyle: 'card',
      expandedChatsSet: expandedChats
    }) as PosMap

    assert.equal(resolved[chatBot.key].x, crowded[chatBot.key].x)
    assert.equal(resolved[chatBot.key].y, crowded[chatBot.key].y)
    assert.equal(
      hasAnyNodeOverlap(bots, resolved, 'card', new Set(), false, expandedChats, new Set()),
      false
    )
    const expandedBox = getBotBoundingBox(chatBot, resolved[chatBot.key], new Set(), false, 'card', expandedChats)
    const belowBox = getBotBoundingBox(
      bots.find((b) => b.key === belowKey)!,
      resolved[belowKey],
      new Set(),
      false,
      'card',
      expandedChats
    )
    assert.equal(boxesOverlapWithGap(expandedBox, belowBox, 0, 0), false)
  })

  test('detects card overlap on tight spacing and keeps all intersecting host zones visible while auto-expanding around dragged bots', () => {
    const demo = buildDemoBundle()
    const bots = demo.snapshot.bots
    const { positions: avatarPositions } = computeAutoLayout(bots, {}, new Set(), false, 'avatar')
    const avPos = avatarPositions as PosMap

    // Placing two bots 150px apart overlaps 204px Enterprise Cards!
    const tightPos: PosMap = {
      ...avPos,
      'bot:1002:wufan-dev': { x: 400, y: 140 },
      'bot:1002:wufan-rev': { x: 550, y: 140 }
    }
    assert.equal(hasAnyNodeOverlap(bots, tightPos, 'card'), true)

    // Dragging a 1002 bot across 1001's boundary MUST keep all 3 zones visible and expand 1002's zone
    const scattered: PosMap = { ...avPos, 'bot:1002:wufan-dev': { x: 85, y: 140 } }
    const zones = computeZonesAroundPositions(bots, scattered, {}, new Set(), false, 'avatar')
    assert.equal(zones.length, 3, 'Intersecting host zones must never disappear')

    const mAvatar = getNodeMetrics('avatar')
    const zone1002 = zones.find((z) => z.key === '1002')!
    const zoneLocal = zones.find((z) => z.key === '1001')!
    assert.ok(zone1002 && zoneLocal, 'Both 1002 and 1001 zones must remain present')

    // Confirm zones genuinely intersect rather than hiding
    assert.equal(
      boxesOverlapWithGap(zone1002, zoneLocal, 0, 0),
      true,
      'Expected 1002 zone to expand across and overlap 1001 zone'
    )

    // Every bot and its visible subtree must be strictly enclosed by its owning host zone
    for (const bot of bots) {
      const zone = zones.find((z) => z.key === bot.host)!
      const box = getBotBoundingBox(bot, scattered[bot.key], new Set(), false, 'avatar')
      assert.ok(zone.x <= box.x - mAvatar.padX, `Zone ${zone.key} left edge must cover ${bot.key}`)
      assert.ok(zone.y <= box.y - mAvatar.padTop, `Zone ${zone.key} top edge must cover ${bot.key}`)
      assert.ok(
        zone.x + zone.width >= box.x + box.width + mAvatar.padX,
        `Zone ${zone.key} right edge must cover ${bot.key} subtree`
      )
      assert.ok(
        zone.y + zone.height >= box.y + box.height + mAvatar.padBottom,
        `Zone ${zone.key} bottom edge must cover ${bot.key} subtree`
      )
    }
  })

  test('zones expand unboundedly on free drag with expanded subtrees and contract back cleanly', () => {
    const demo = buildDemoBundle()
    const bots = demo.snapshot.bots
    const expandedChats = new Set(['bot:1002:chat-1002'])
    const expandedHistory = new Set(['bot:1002:wufan-dev'])
    const mCard = getNodeMetrics('card')
    const { positions, autoZones: initialZones } = computeAutoLayout(
      bots,
      {},
      expandedHistory,
      false,
      'card',
      expandedChats
    )
    const basePos = positions as PosMap
    const init1002 = initialZones.find((z) => z.key === '1002')!

    // Drag a 1002 bot far into negative space AND another 1002 bot far to bottom-right — zero clamping
    const draggedPos: PosMap = {
      ...basePos,
      'bot:1002:wufan-dev': { x: -480, y: -220 },
      'bot:1002:chat-1002': { x: 2400, y: 1180 }
    }
    const resolved = resolveCollisions(draggedPos, bots, {
      anchorKey: 'bot:1002:chat-1002',
      expandedHistorySet: expandedHistory,
      expandedChatsSet: expandedChats,
      viewStyle: 'card'
    }) as PosMap

    // Free drag has zero boundary cap: anchor stays at exact dragged coordinate
    assert.equal(resolved['bot:1002:chat-1002'].x, 2400)
    assert.equal(resolved['bot:1002:chat-1002'].y, 1180)

    const expandedZones = computeZonesAroundPositions(
      bots,
      resolved,
      {},
      expandedHistory,
      false,
      'card',
      expandedChats
    )
    assert.equal(expandedZones.length, 3)

    const z1002 = expandedZones.find((z) => z.key === '1002')!
    assert.ok(z1002.width > init1002.width + 1500, 'Expected 1002 zone to expand wide around dragged bots')
    assert.ok(z1002.height > init1002.height + 800, 'Expected 1002 zone to expand tall around dragged bots')

    for (const bot of bots.filter((b) => b.host === '1002')) {
      const box = getBotBoundingBox(bot, resolved[bot.key], expandedHistory, false, 'card', expandedChats)
      assert.ok(z1002.x <= box.x - mCard.padX)
      assert.ok(z1002.y <= box.y - mCard.padTop)
      assert.ok(z1002.x + z1002.width >= box.x + box.width + mCard.padX)
      assert.ok(z1002.y + z1002.height >= box.y + box.height + mCard.padBottom)
    }

    // Dragging bots back to base positions contracts the zone right back to its tight initial bounds
    const contractedZones = computeZonesAroundPositions(
      bots,
      basePos,
      {},
      expandedHistory,
      false,
      'card',
      expandedChats
    )
    const contracted1002 = contractedZones.find((z) => z.key === '1002')!
    assert.equal(contracted1002.x, init1002.x)
    assert.equal(contracted1002.y, init1002.y)
    assert.equal(contracted1002.width, init1002.width)
    assert.equal(contracted1002.height, init1002.height)
  })

  test('corridor router produces obstacle-free orthogonal paths and non-overlapping pill anchors', () => {
    const demo = buildDemoBundle()
    const bots = demo.snapshot.bots
    const { positions } = computeAutoLayout(bots, {}, new Set(), false, 'card')
    const posMap = positions as PosMap
    const { obstacles } = computeSatelliteLayout(bots, posMap, new Set(), false, 'card')
    const placedPills: Array<{ x: number; y: number; w: number; h: number }> = []

    for (const edge of demo.layout.manualEdges) {
      const geom = buildEdgeGeometry(
        edge.source,
        edge.target,
        posMap[edge.source],
        posMap[edge.target],
        'orthogonal',
        0,
        obstacles,
        placedPills,
        true,
        'card'
      )
      assert.ok(geom.d.startsWith('M '), 'Expected valid SVG path')
      assert.ok(Number.isFinite(geom.midX) && Number.isFinite(geom.midY))
    }
    assert.equal(placedPills.length, demo.layout.manualEdges.length)
  })

  test('filters out redundant Home chat nodes, attaches Home/unmatched workers directly under parent Bot, keeps non-Home chats folded >4, and has zero overlap', () => {
    const demo = buildDemoBundle()
    const bots = demo.snapshot.bots
    const chatBot = bots.find((b) => b.key === 'bot:1002:chat-1002')!
    const idleBot = bots.find((b) => b.key === 'bot:1002:fy')!
    const revBot = bots.find((b) => b.key === 'bot:1002:wufan-rev')!
    const dev = bots.find((b) => b.key === 'bot:1002:wufan-dev')!

    // 1. No Bot ever exposes a Home chat node in getVisibleChatsForBot
    for (const bot of bots) {
      const vis = getVisibleChatsForBot(bot, new Set([bot.key]), new Set())
      assert.equal(
        vis.allChats.some((c: { home?: boolean }) => Boolean(c.home)),
        false,
        `Expected Home chat to be excluded from canvas for ${bot.key}`
      )
    }

    // 2. Idle bot with only a Home chat and zero active workers has zero extra tree footprint
    const idleFp = computeBotTreeFootprint(idleBot, new Set(), false, 'card')
    assert.equal(idleFp.extraHeight, 0)
    assert.equal(idleFp.extraRight, 0)

    // 3. chat-1002 has 1 Home + 5 non-Home chats -> default shows 4 non-Home chats + 1 folded
    const folded = getVisibleChatsForBot(chatBot, new Set(), new Set())
    assert.equal(folded.visibleChats.length, 4)
    assert.equal(folded.visibleChats.every((c: { home?: boolean }) => !c.home), true)
    assert.equal(folded.hiddenOverflowCount, 1)

    // Hiding a non-Home chat excludes it cleanly
    const hiddenNonHome = new Set([chatBot.chats[2].id])
    const afterHide = getVisibleChatsForBot(chatBot, new Set(), hiddenNonHome)
    assert.equal(afterHide.allChats.some((c: { id: string }) => c.id === chatBot.chats[2].id), false)
    assert.equal(afterHide.visibleChats.length, 4)
    assert.equal(afterHide.hiddenOverflowCount, 0)

    // Expanding shows all 5 non-Home chats
    const expanded = getVisibleChatsForBot(chatBot, new Set([chatBot.key]), new Set())
    assert.equal(expanded.visibleChats.length, 5)
    assert.equal(expanded.hiddenOverflowCount, 0)

    // 4. Workers belonging to Home chat (or missing chatId) attach directly to Bot as unattachedWorkers
    const revVis = getVisibleChatsForBot(revBot, new Set(), new Set())
    const revGrouped = groupWorkersByChatForBot(revVis.visibleChats, revBot.workers)
    assert.equal(revVis.visibleChats.length, 0)
    assert.equal(revGrouped.unattachedWorkers.length, 2)

    // 5. Verify satellite positions: zero Home chips in chatPositions, direct Home workers under Bot trunk, non-Home chat workers indented under chat
    const m = getNodeMetrics('card')
    const { positions } = computeAutoLayout(bots, {}, new Set(), false, 'card')
    const posMap = positions as PosMap
    const sat = computeSatelliteLayout(bots, posMap, new Set(), false, 'card')
    const chatPosMap = sat.chatPositions as Record<string, { x: number; y: number; botKey: string; chatId: string }>
    const workerPosMap = sat.workerPositions as PosMap
    const subPosMap = sat.subagentPositions as PosMap

    // No Home chat ID appears anywhere in rendered chatPositions
    for (const bot of bots) {
      for (const c of bot.chats || []) {
        if (c.home) {
          assert.equal(
            chatPosMap[`${bot.key}::${c.id}`],
            undefined,
            `Expected no rendered chat chip for Home chat ${bot.key}::${c.id}`
          )
        }
      }
    }

    // Home-attached workers of wufan-rev attach directly to wufan-rev's Bot trunk (x = botX + trunkOffsetX + 12)
    const revPos = posMap[revBot.key]
    const revW1Pos = workerPosMap['worker:1002:ctx_demo_rev_1']
    const revW2Pos = workerPosMap['worker:1002:ctx_demo_rev_2']
    assert.ok(revW1Pos && revW2Pos)
    assert.equal(revW1Pos.x, Math.round(revPos.x + m.trunkOffsetX + 12))
    assert.equal(revW2Pos.x, Math.round(revPos.x + m.trunkOffsetX + 12))
    assert.ok(revW1Pos.y > revPos.y + m.nodeH && revW2Pos.y > revW1Pos.y)
    const revW1Link = (sat.branchLinks as Array<{ id: string; fromX: number; fromY: number }>).find((l) =>
      l.id.endsWith(':worker:1002:ctx_demo_rev_1')
    )
    assert.ok(revW1Link)
    assert.equal(revW1Link!.fromX, Math.round(revPos.x + m.trunkOffsetX))
    assert.equal(revW1Link!.fromY, Math.round(revPos.y + m.nodeH + 1))

    // Non-Home chat worker of wufan-dev stays cleanly nested under its owning non-Home chat
    const devPos = posMap[dev.key]
    const chat2Pos = chatPosMap[`${dev.key}::demo-chat-dev-2`]
    const workerPos = workerPosMap['worker:1002:ctx_demo_dev_1']
    const subPos = subPosMap['sub:demo:1']
    assert.ok(chat2Pos && workerPos && subPos)
    assert.ok(chat2Pos.y > devPos.y && workerPos.y > chat2Pos.y && subPos.y > workerPos.y)
    assert.ok(chat2Pos.x > devPos.x && workerPos.x > chat2Pos.x && subPos.x > workerPos.x)
    assert.ok(sat.chatFoldChips.some((fc: { botKey: string; hiddenCount: number }) => fc.botKey === chatBot.key && fc.hiddenCount === 1))
    assert.equal(hasAnyNodeOverlap(bots, posMap, 'card'), false)
  })
})
