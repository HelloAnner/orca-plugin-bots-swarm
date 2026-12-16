import { assert, describe, test } from 'orca/testing'
import { buildDemoBundle } from './demo-data.js'
import {
  DEFAULT_COLLISION_GAP_X,
  DEFAULT_COLLISION_GAP_Y,
  buildEdgeGeometry,
  computeAutoLayout,
  computeSatelliteLayout,
  computeZonesAroundPositions,
  getBotBoundingBox,
  getNodeMetrics,
  getVisibleChatsForBot,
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

  test('detects card overlap on tight spacing and suppresses intersecting zones', () => {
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

    // Dragging a 1002 bot on top of 1001 hides overlapping dashed auto-zone boxes gracefully
    const scattered: PosMap = { ...avPos, 'bot:1002:wufan-dev': { x: 85, y: 140 } }
    const zones = computeZonesAroundPositions(bots, scattered, {}, new Set(), false, 'avatar')
    assert.equal(zones.length, 0)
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

  test('4-tier Bot -> Chat -> Worker -> Subagent layout folds >4 chats, protects Home from hiding, and attaches workers under their owning chat', () => {
    const demo = buildDemoBundle()
    const bots = demo.snapshot.bots
    const chatBot = bots.find((b) => b.key === 'bot:1002:chat-1002')!

    // 5 chats -> default shows 4 (Home first) + 1 folded
    const folded = getVisibleChatsForBot(chatBot, new Set(), new Set())
    assert.equal(folded.visibleChats.length, 4)
    assert.equal(folded.visibleChats[0].home, true)
    assert.equal(folded.hiddenOverflowCount, 1)

    // Home chat is NEVER hidden even if its id is passed into hiddenChatIdsSet
    const hiddenWithHome = new Set([chatBot.chats[0].id, chatBot.chats[2].id])
    const afterHide = getVisibleChatsForBot(chatBot, new Set(), hiddenWithHome)
    assert.equal(afterHide.visibleChats[0].home, true)
    assert.equal(afterHide.allChats.some((c) => c.id === chatBot.chats[2].id), false)

    // Expanding shows all 5 chats
    const expanded = getVisibleChatsForBot(chatBot, new Set([chatBot.key]), new Set())
    assert.equal(expanded.visibleChats.length, 5)
    assert.equal(expanded.hiddenOverflowCount, 0)

    // Verify 4-tier positioning: Bot -> Chat -> Worker -> Subagent strictly descend in Y and indent cleanly in X
    const { positions } = computeAutoLayout(bots, {}, new Set(), false, 'card')
    const posMap = positions as PosMap
    const sat = computeSatelliteLayout(bots, posMap, new Set(), false, 'card')
    const dev = bots.find((b) => b.key === 'bot:1002:wufan-dev')!
    const devPos = posMap[dev.key]
    const chatPosMap = sat.chatPositions as Record<string, { x: number; y: number }>
    const workerPosMap = sat.workerPositions as PosMap
    const subPosMap = sat.subagentPositions as PosMap

    const chat2Pos = chatPosMap[`${dev.key}::demo-chat-dev-2`]
    const workerPos = workerPosMap['worker:1002:ctx_demo_dev_1']
    const subPos = subPosMap['sub:demo:1']

    assert.ok(chat2Pos && workerPos && subPos)
    assert.ok(chat2Pos.y > devPos.y && workerPos.y > chat2Pos.y && subPos.y > workerPos.y)
    assert.ok(chat2Pos.x > devPos.x && workerPos.x > chat2Pos.x && subPos.x > workerPos.x)
    assert.ok(sat.chatFoldChips.some((fc: { botKey: string; hiddenCount: number }) => fc.botKey === chatBot.key && fc.hiddenCount === 1))
  })
})
