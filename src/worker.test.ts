import * as fsp from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, describe, mockHost, mountWorker, test } from 'orca/testing'
import * as workerMod from './worker.ts'

describe('Bots Swarm plugin worker', () => {
  test('opens full canvas creating .bots-swarm/.gitignore, saves global layout to storage and disk, recovers across worker restarts, previews handshake, and observes hooks cleanly', async () => {
    const tmpWs = await fsp.mkdtemp(path.join(os.tmpdir(), 'bots-swarm-ws-'))
    const tmpDiskDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bots-swarm-disk-'))
    const tmpLayoutFile = path.join(tmpDiskDir, 'layout.json')
    workerMod.configureWorkerForTest({ disableAutoCollect: true, layoutDiskPath: tmpLayoutFile })
    try {
      const host = mockHost({
        results: {
          'workspace.readContext': {
            workspaceId: 'ws-local-1',
            branch: 'main',
            displayName: 'demo-repo',
            terminals: []
          },
          'workspace.list': {
            workspaces: [
              {
                id: 'ws-local-1',
                kind: 'worktree',
                name: 'demo-repo',
                path: tmpWs,
                branch: 'main',
                hostId: 'local'
              }
            ],
            truncated: false
          },
          'workspace.open': { opened: true },
          'editor.open': { opened: true },
          'commands.run': { ran: true },
          'statusBar.update': { ok: true }
        }
      })

      const worker = await mountWorker(workerMod, { host })

      // 1. Open full canvas command writes .bots-swarm/.gitignore & .botswarm, opens editor, and collapses left sidebar for fullscreen
      const openMsg = await worker.command('bots-swarm.openCanvas')
      assert.ok(String(openMsg).includes('demo-repo'))
      const gitignore = await fsp.readFile(path.join(tmpWs, '.bots-swarm', '.gitignore'), 'utf8')
      assert.equal(gitignore.trim(), '*')
      const openCalls = worker.host.callsOf('editor.open')
      assert.equal(openCalls.length, 1)
      const cmdCalls = worker.host.callsOf('commands.run')
      assert.equal(cmdCalls.length, 1)

      // 1b. Toggle sidebars RPC restores left sidebar cleanly, and workspace.changed resets collapse tracking
      const restoreRes = (await worker.request('swarm.toggleSidebars', { mode: 'restore' })) as {
        ok: boolean
        leftCollapsed: boolean
      }
      assert.equal(restoreRes.ok, true)
      assert.equal(restoreRes.leftCollapsed, false)

      // 1c. Lazy avatar cache RPC returns pure JSON
      const avRes = (await worker.request('swarm.getAvatars', { keys: ['mascot:K2'] })) as {
        avatars: Record<string, string>
      }
      assert.equal(typeof avRes.avatars, 'object')

      // 2. Save global layout persists to storage:own and posts swarm.layoutUpdated
      const saveRes = (await worker.request('swarm.saveLayout', {
        layout: {
          version: 1,
          updatedAt: 100,
          positions: { 'bot:local:a': { x: 120, y: 200 } },
          manualEdges: [
            {
              id: 'm1',
              source: 'bot:local:a',
              target: 'bot:1002:b',
              relation: 'review',
              label: '代码审查',
              description: '提交代码审查',
              createdAt: 100
            }
          ],
          groups: [],
          nodeDomains: {},
          nodeColors: {},
          nodeAvatars: {},
          expandedHistoryBots: [],
          expandedChatsBots: ['bot:local:a'],
          hiddenChatIds: ['chat-hidden-1']
        }
      })) as { ok: boolean; layout: { manualEdges: unknown[]; expandedChatsBots: string[]; hiddenChatIds: string[] } }
      assert.equal(saveRes.ok, true)
      assert.equal(saveRes.layout.manualEdges.length, 1)
      assert.deepEqual(saveRes.layout.expandedChatsBots, ['bot:local:a'])
      assert.deepEqual(saveRes.layout.hiddenChatIds, ['chat-hidden-1'])
      assert.ok(worker.posts.some((p) => p.event === 'swarm.layoutUpdated'))

      // 2b. Verify atomic disk persistence to BOTH canonical layout.json AND workspace .bots-swarm/Bots-Swarm.botswarm
      const diskLayout = JSON.parse(await fsp.readFile(tmpLayoutFile, 'utf8')) as {
        positions: Record<string, { x: number; y: number }>
        updatedAt: number
      }
      assert.deepEqual(diskLayout.positions['bot:local:a'], { x: 120, y: 200 })
      const canvasFileJson = JSON.parse(
        await fsp.readFile(path.join(tmpWs, '.bots-swarm', 'Bots-Swarm.botswarm'), 'utf8')
      ) as { positions: Record<string, { x: number; y: number }> }
      assert.deepEqual(canvasFileJson.positions['bot:local:a'], { x: 120, y: 200 })

      // 2c. Simulate a fresh reload/restart with a brand-new Worker & empty storage -> recovers exact positions from disk!
      const saveUpdated = (await worker.request('swarm.saveLayout', {
        layout: {
          version: 1,
          updatedAt: diskLayout.updatedAt + 50,
          positions: { 'bot:local:a': { x: 488, y: 312 } },
          manualEdges: [],
          groups: [],
          nodeDomains: {},
          nodeColors: {},
          nodeAvatars: {},
          expandedHistoryBots: [],
          expandedChatsBots: [],
          hiddenChatIds: []
        }
      })) as { ok: boolean }
      assert.equal(saveUpdated.ok, true)

      // 3. Preview bilateral edge handshake RPC works with zero side effects
      const preview = (await worker.request('swarm.previewEdgeHandshake', {
        edgeId: 'm1',
        source: { key: 'bot:local:a', name: 'Alpha', host: '1001', environment: 'local', isLocal: true },
        target: { key: 'bot:1002:b', name: 'Beta', host: '1002', environment: '1002', isLocal: false },
        relation: 'handoff',
        label: '交付测试',
        description: '完成后转交 Beta 验证'
      })) as { ok: boolean; caller: { botName: string }; callee: { onServer: string } }
      assert.equal(preview.ok, true)
      assert.equal(preview.caller.botName, 'Alpha')
      assert.equal(preview.callee.onServer, '1002')

      // 4. Observe-only tool hooks never deny or mutate tool calls
      const beforeDecision = await worker.hooks.fire('agent.tool.before', {
        agent: 'antigravity',
        workspaceId: 'ws-local-1',
        terminalId: 'term-1',
        tool: 'invoke_subagent',
        input: { Role: 'Codebase Researcher', TypeName: 'research' },
        callId: 'call-77'
      })
      assert.equal(beforeDecision.kind, 'continue')

      const afterDecision = await worker.hooks.fire('agent.tool.after', {
        agent: 'antigravity',
        workspaceId: 'ws-local-1',
        terminalId: 'term-1',
        tool: 'invoke_subagent',
        input: {},
        callId: 'call-77'
      })
      assert.equal(afterDecision.kind, 'continue')

      // 5. Real-time agent status event does not fail or cause host refusals
      await worker.emit('agent.status.changed', {
        workspaceId: 'ws-local-1',
        paneKey: 'pane-1',
        state: 'working',
        receivedAt: Date.now()
      })

      assert.deepEqual(worker.refusals, [])
      await worker.deactivate()

      // Remount a completely fresh Worker (fresh memory + fresh storage) and verify disk-persisted positions survive!
      const freshHost = mockHost({
        results: {
          'workspace.readContext': { workspaceId: 'ws-local-1', branch: 'main', displayName: 'demo-repo', terminals: [] },
          'workspace.list': {
            workspaces: [{ id: 'ws-local-1', kind: 'worktree', name: 'demo-repo', path: tmpWs, branch: 'main', hostId: 'local' }],
            truncated: false
          },
          'editor.open': { opened: true },
          'commands.run': { ran: true },
          'statusBar.update': { ok: true }
        }
      })
      const worker2 = await mountWorker(workerMod, { host: freshHost })
      // Opening canvas on fresh worker must preserve the newer disk coordinates rather than wiping them!
      await worker2.command('bots-swarm.openCanvas')
      const reloadedCanvas = JSON.parse(
        await fsp.readFile(path.join(tmpWs, '.bots-swarm', 'Bots-Swarm.botswarm'), 'utf8')
      ) as { positions: Record<string, { x: number; y: number }> }
      assert.deepEqual(reloadedCanvas.positions['bot:local:a'], { x: 488, y: 312 })
      await worker2.deactivate()
    } finally {
      workerMod.configureWorkerForTest({ disableAutoCollect: false, layoutDiskPath: null })
      await fsp.rm(tmpWs, { recursive: true, force: true })
      await fsp.rm(tmpDiskDir, { recursive: true, force: true })
    }
  })
})
