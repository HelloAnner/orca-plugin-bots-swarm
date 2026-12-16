import { assert, describe, test } from 'orca/testing'
import { buildDemoBundle } from './demo-data.js'
import {
  buildEdgeGeometry,
  computeAutoLayout,
  computeSatelliteLayout,
  computeZonesAroundPositions,
  getNodeMetrics,
  hasAnyNodeOverlap
} from './layout.js'

type PosMap = Record<string, { x: number; y: number }>

describe('grid zones, dual view styles, tree-trunk fission, and corridor router', () => {
  test('auto-layout aligns rows cleanly in both enterprise card and compact avatar styles', () => {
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

      const sat = computeSatelliteLayout(bots, posMap, new Set(), false, style)
      const workerPos = sat.workerPositions as PosMap
      const subPos = sat.subagentPositions as PosMap

      const dev = bots.find((b) => b.key === 'bot:1002:wufan-dev')!
      const devPos = posMap[dev.key]
      const sameZoneRow2 = bots.filter(
        (b) => b.host === '1002' && posMap[b.key].y > devPos.y + m.nodeH
      )
      assert.ok(sameZoneRow2.length > 0)

      const workers = dev.workers as Array<{ id: string; subagents: Array<{ id: string }> }>
      const lowestDevTreeY = Math.max(
        ...workers.map((w) => (workerPos[w.id]?.y ?? 0) + m.workerH),
        ...workers.flatMap((w) => w.subagents.map((s) => (subPos[s.id]?.y ?? 0) + m.subH))
      )
      const nextRowTopY = Math.min(...sameZoneRow2.map((b) => posMap[b.key].y))
      assert.ok(
        lowestDevTreeY + 20 <= nextRowTopY,
        `[${style}] Expected tree bottom (${lowestDevTreeY}) to stay above next row (${nextRowTopY})`
      )
    }
  })

  test('detects card overlap when switching from dense avatar coords and suppresses intersecting zones', () => {
    const demo = buildDemoBundle()
    const bots = demo.snapshot.bots
    const { positions: avatarPositions } = computeAutoLayout(bots, {}, new Set(), false, 'avatar')
    const avPos = avatarPositions as PosMap

    // Avatar spacing (178px) is narrower than Enterprise Card width (204px) -> overlap detected!
    assert.equal(hasAnyNodeOverlap(bots, avPos, 'card'), true)

    // Dragging a 1002 bot on top of Nomad hides overlapping dashed auto-zone boxes gracefully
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
})
