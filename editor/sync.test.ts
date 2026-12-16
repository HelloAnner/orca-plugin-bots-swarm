import { assert, mockEditorHost, test } from 'orca/testing'
import { startDocumentSession } from './sync.js'

test('merges concurrent outside .botswarm writes with local manual edge edits on conflict', async () => {
  const initial = JSON.stringify({
    version: 1,
    kind: 'orca-bots-swarm-canvas',
    updatedAt: 10,
    positions: { 'bot:a': { x: 100, y: 100 } },
    manualEdges: [],
    groups: [],
    nodeDomains: {},
    nodeColors: {},
    nodeAvatars: {},
    expandedHistoryBots: []
  })

  const host = mockEditorHost({ text: initial })
  try {
    const session = await startDocumentSession()
    assert.ok(session, 'Expected document session to initialize')

    // Local user adds manual edge e-mine while dragging bot:a
    session!.change({
      ...session!.value,
      updatedAt: 20,
      positions: { 'bot:a': { x: 240, y: 180 } },
      manualEdges: [
        {
          id: 'e-mine',
          source: 'bot:a',
          target: 'bot:b',
          relation: 'review',
          label: '代码复审',
          createdAt: 20
        }
      ]
    })

    // Outside write lands first with another edge e-outside
    host.replace(
      JSON.stringify({
        version: 1,
        kind: 'orca-bots-swarm-canvas',
        updatedAt: 15,
        positions: { 'bot:a': { x: 100, y: 100 }, 'bot:c': { x: 420, y: 200 } },
        manualEdges: [
          {
            id: 'e-outside',
            source: 'bot:b',
            target: 'bot:c',
            relation: 'handoff',
            label: '发布同步',
            createdAt: 15
          }
        ],
        groups: [],
        nodeDomains: {},
        nodeColors: {},
        nodeAvatars: {},
        expandedHistoryBots: []
      })
    )

    await host.flush()

    const saved = JSON.parse(host.text ?? '{}')
    assert.deepEqual(saved.positions['bot:a'], { x: 240, y: 180 })
    assert.deepEqual(saved.positions['bot:c'], { x: 420, y: 200 })
    const edgeIds = saved.manualEdges.map((e: { id: string }) => e.id).sort()
    assert.deepEqual(edgeIds, ['e-mine', 'e-outside'])

    session!.dispose()
  } finally {
    host.dispose()
  }
})
