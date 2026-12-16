import { assert, describe, test } from 'orca/testing'
import {
  correlateSwarmSnapshotWithAvatars,
  createEmptyLayout,
  mergeLayouts,
  normalizeLayout
} from './correlator.ts'

describe('correlateSwarmSnapshot', () => {
  test('correlates multi-host bots, decouples deduplicated avatarMap, guarantees pure JSON, and attaches 3-tier fission + live collab edges', () => {
    const now = 1_800_000_000_000
    const { snapshot: snap, avatarMap } = correlateSwarmSnapshotWithAvatars({
      nowMs: now,
      localHost: '1001',
      rawEnvironments: [{ id: 'env-1002', name: '1002' }],
      rawBots: [
        {
          id: 'bot-local-1',
          name: 'breakthrough',
          agent: 'antigravity',
          paused: false,
          specialty: '个人突破助手',
          chats: { count: 2, home: true }
        },
        {
          id: 'bot-dev',
          name: '新悟帆开发',
          agent: 'antigravity',
          paused: false,
          specialty: '负责 fx-agent 代码实现',
          server: { name: '1002', on: '1002' }
        },
        {
          id: 'bot-rev',
          name: '新悟帆 reviewer',
          agent: 'antigravity',
          paused: false,
          specialty: '负责独立对抗代码审查',
          server: { name: '1002', on: '1002' }
        },
        {
          id: 'bot-paused',
          name: '休眠助手',
          agent: 'claude',
          paused: true,
          specialty: '暂停中',
          server: { name: '1002', on: '1002' }
        }
      ],
      mascotCatalog: {
        assetsDir: '/Applications/Orca.app/Contents/Resources/app.asar.unpacked/out/renderer/assets',
        byId: {
          K2: 'data:image/webp;base64,SzI=',
          L2: 'data:image/webp;base64,TDI=',
          E1: 'data:image/webp;base64,RTE='
        },
        ids: ['E1', 'K2', 'L2']
      },
      hostProbes: {
        local: {
          host: '1001',
          probedAt: now,
          bots: [
            {
              id: 'bot-local-1',
              name: 'breakthrough',
              dirName: 'breakthrough',
              dirPath: '/Users/test/.orca/bots/breakthrough',
              avatar: 'mascot:K2',
              avatarDataUri: null,
              soulPreview: '# breakthrough\n帮主人突破',
              soulSummary: '帮主人突破',
              agent: 'antigravity'
            }
          ],
          subagents: []
        },
        '1002': {
          host: '1002',
          probedAt: now,
          bots: [
            {
              id: 'bot-dev',
              name: '新悟帆开发',
              dirName: 'bot-2',
              dirPath: '/Users/test/.orca/bots/bot-2',
              avatar: 'mascot:L2',
              avatarDataUri: null,
              soulPreview: null,
              soulSummary: null,
              agent: 'antigravity'
            },
            {
              id: 'bot-rev',
              name: '新悟帆 reviewer',
              dirName: 'reviewer',
              dirPath: '/Users/test/.orca/bots/reviewer',
              avatar: 'mascot:E1',
              avatarDataUri: 'data:image/png;base64,Q1VTVE9N',
              soulPreview: null,
              soulSummary: null,
              agent: 'antigravity'
            }
          ],
          subagents: [
            {
              id: 'sub:agy:rev:1',
              parentWorkerId: null,
              parentBotKey: null,
              parentSessionId: null,
              role: 'Security Boundary Auditor',
              typeName: 'research',
              model: 'gemini-4-neon',
              status: 'working',
              source: 'ssh-probe',
              host: '1002',
              startedAt: now - 10_000,
              updatedAt: now - 2_000,
              promptExcerpt: 'Audit SkillPathGuard',
              recentTool: 'invoke_subagent',
              conversationId: 'conv-1',
              // Matches worker paneKey tail: 9737e279-5b4e-4605-ace4-d4cdb1ce7147
              sessionHashSignature: '9737e2795b4e:d4cdb1ce7147',
              parentPaneHint: null,
              cwdHint: null
            }
          ]
        }
      },
      envBundles: [
        {
          environment: 'local',
          envId: 'local',
          isLocal: true,
          reachable: true,
          runs: [],
          workers: [],
          worktrees: [],
          agents: [],
          inbox: [],
          botChats: {
            breakthrough: [
              { id: '11111111-1111-4111-8111-111111111111', title: 'Home', home: true, lastActivityAt: now - 1000 }
            ]
          },
          botItems: { breakthrough: [] }
        },
        {
          environment: '1002',
          envId: 'env-1002',
          isLocal: false,
          reachable: true,
          runs: [{ id: 'run_rev', objective: '独立对抗复审 fx-agent' }],
          workers: [
            {
              dispatchId: 'ctx_rev_1',
              taskId: 'task_rev_1',
              runId: 'run_rev',
              state: 'ready',
              outcome: 'in_progress',
              liveness: 'live',
              agent: 'antigravity',
              terminal: 'structworker_rev_1',
              terminalState: 'active',
              workspace: 'repo::/workspaces/fx-agent-skill-design',
              host: 'local'
            }
          ],
          worktrees: [
            {
              worktreeId: 'folder:dev-home',
              bot: '新悟帆开发',
              botHome: true,
              agents: [
                {
                  orcaSessionId: '8ca14092-f995-4517-ac07-a207b21e6a4d',
                  paneKey: 'structured-agent-session-8ca14092-f995-4517-ac07-a207b21e6a4d:bc9d1e55-bb74-4173-a6ea-e5dd309984c7',
                  state: 'done'
                }
              ]
            },
            {
              worktreeId: 'folder:rev-home',
              bot: '新悟帆 reviewer',
              botHome: true,
              agents: [
                {
                  orcaSessionId: '1733d7a6-e255-4a0e-b2ab-792437c4bdb1',
                  paneKey: 'structured-agent-session-1733d7a6-e255-4a0e-b2ab-792437c4bdb1:576d31f4-aec4-491f-a473-8ad008193de5',
                  state: 'working'
                }
              ]
            },
            {
              // Hosted under 新悟帆开发's worktree, but spawned by 新悟帆 reviewer via parentPaneKey!
              worktreeId: 'repo::/workspaces/fx-agent-skill-design',
              displayName: 'fx-agent-skill-design',
              branch: 'feat/skills',
              bot: '新悟帆开发',
              botHome: false,
              agents: [
                {
                  orcaSessionId: 'da690ac6-b2b4-40c4-b985-70b17a225450',
                  parentPaneKey: 'structured-agent-session-1733d7a6-e255-4a0e-b2ab-792437c4bdb1:576d31f4-aec4-491f-a473-8ad008193de5',
                  paneKey: 'structured-agent-session-da690ac6-b2b4-40c4-b985-70b17a225450:9737e279-5b4e-4605-ace4-d4cdb1ce7147',
                  state: 'working'
                }
              ]
            }
          ],
          agents: [],
          inbox: [
            {
              id: 'msg_1',
              type: 'question',
              from: 'orca_session_id:8ca14092-f995-4517-ac07-a207b21e6a4d',
              to: 'run:run_rev',
              subject: '独立审查：node-local 默认 Skill 目录',
              body: '请复审改动',
              handled: false,
              timestamp: now - 5_000
            }
          ],
          botChats: {
            新悟帆开发: [
              { id: '8ca14092-f995-4517-ac07-a207b21e6a4d', title: 'Home', home: true, lastActivityAt: now - 30_000 }
            ],
            '新悟帆 reviewer': [
              { id: '1733d7a6-e255-4a0e-b2ab-792437c4bdb1', title: 'Home', home: true, lastActivityAt: now - 5_000 }
            ],
            休眠助手: []
          },
          botItems: {
            新悟帆开发: [
              {
                uid: 'item-11',
                number: 11,
                title: '确认合并分支策略',
                status: 'needs-you',
                chat: { id: '8ca14092-f995-4517-ac07-a207b21e6a4d' },
                question: {
                  ask: '是否立即合入 dev？',
                  comment: '64 条单测全绿',
                  options: [
                    { label: '立即合入 dev (Recommended)', value: '立即合入 dev', recommended: true },
                    { label: '暂缓合并', value: '暂缓合并' }
                  ]
                }
              }
            ],
            '新悟帆 reviewer': [],
            休眠助手: []
          }
        }
      ],
      liveAgentPatches: [],
      hookSubagents: []
    })

    assert.equal(snap.bots.length, 4)

    // Snapshot must NEVER embed heavy base64 blobs or explicit `undefined` properties
    for (const env of snap.environments) {
      assert.equal(env.error, null)
    }
    const serializedBytes = new TextEncoder().encode(JSON.stringify(snap)).length
    assert.ok(serializedBytes < 30 * 1024, `Expected slim snapshot < 30 KiB, got ${serializedBytes}`)
    // Ensure round-trip JSON equality (no explicit undefined fields)
    assert.deepEqual(snap, JSON.parse(JSON.stringify(snap)))

    const bt = snap.bots.find((b) => b.name === 'breakthrough')!
    assert.equal(bt.avatarDataUri, null)
    assert.equal(bt.avatarKey, 'mascot:K2')
    assert.equal(avatarMap[bt.avatarKey], 'data:image/webp;base64,SzI=')
    assert.equal(bt.statusKind, 'idle')

    const dev = snap.bots.find((b) => b.name === '新悟帆开发')!
    assert.equal(dev.avatarDataUri, null)
    assert.equal(dev.avatarKey, 'mascot:L2')
    assert.equal(avatarMap[dev.avatarKey], 'data:image/webp;base64,TDI=')
    assert.equal(dev.statusKind, 'needs-you')
    assert.equal(dev.glow, 'needs-you')
    assert.equal(dev.needsYouCount, 1)
    assert.equal(dev.items[0].questionOptions[0].recommended, true)

    const rev = snap.bots.find((b) => b.name === '新悟帆 reviewer')!
    // Custom bot avatar gets its own deduplicated custom:<botKey> entry and takes precedence!
    assert.equal(rev.avatarDataUri, null)
    assert.equal(rev.avatarKey, `custom:${rev.key}`)
    assert.equal(avatarMap[rev.avatarKey], 'data:image/png;base64,Q1VTVE9N')
    assert.equal(rev.statusKind, 'working')
    assert.equal(rev.glow, 'conversing')
    // Worker attributed to reviewer via parentPaneKey even though worktree.bot is 新悟帆开发!
    assert.equal(rev.workers.length, 1)
    assert.equal(rev.workers[0].dispatchId, 'ctx_rev_1')
    // Tier-3 Subagent attached to that exact worker via sessionHashSignature!
    assert.equal(rev.workers[0].subagents.length, 1)
    assert.equal(rev.workers[0].subagents[0].role, 'Security Boundary Auditor')

    const paused = snap.bots.find((b) => b.name === '休眠助手')!
    assert.equal(paused.statusKind, 'paused')

    // Real-time collaboration edge between 新悟帆开发 -> 新悟帆 reviewer
    const edge = snap.collabEdges.find((e) => e.source === dev.key && e.target === rev.key)
    assert.ok(edge, 'Expected live collab edge from dev to reviewer')
    assert.equal(edge!.active, true)
    assert.equal(edge!.relation, 'review')
    assert.equal(edge!.callPhase, 'waiting')
    assert.equal(edge!.messages.length, 1)
  })

  test('3-way mergeLayouts preserves non-conflicting manual edges and positions by id', () => {
    const base = normalizeLayout({
      ...createEmptyLayout(),
      positions: { 'bot:a': { x: 10, y: 20 } },
      manualEdges: [
        { id: 'e1', source: 'bot:a', target: 'bot:b', relation: 'handoff', label: 'old', createdAt: 1 }
      ]
    })
    const outside = normalizeLayout({
      ...base,
      positions: { 'bot:a': { x: 10, y: 20 }, 'bot:c': { x: 300, y: 400 } },
      manualEdges: [
        ...base.manualEdges,
        { id: 'e2', source: 'bot:b', target: 'bot:c', relation: 'review', label: 'outside', createdAt: 2 }
      ]
    })
    const mine = normalizeLayout({
      ...base,
      positions: { 'bot:a': { x: 88, y: 99 } },
      manualEdges: [
        { id: 'e1', source: 'bot:a', target: 'bot:b', relation: 'handoff', label: 'edited', synced: true, createdAt: 1 },
        { id: 'e3', source: 'bot:a', target: 'bot:c', relation: 'dispatch', label: 'mine', createdAt: 3 }
      ]
    })

    const merged = mergeLayouts(base, outside, mine)
    assert.deepEqual(merged.positions['bot:a'], { x: 88, y: 99 })
    assert.deepEqual(merged.positions['bot:c'], { x: 300, y: 400 })
    const ids = merged.manualEdges.map((e) => e.id).sort()
    assert.deepEqual(ids, ['e1', 'e2', 'e3'])
    assert.equal(merged.manualEdges.find((e) => e.id === 'e1')?.label, 'edited')
    assert.equal(merged.manualEdges.find((e) => e.id === 'e1')?.synced, true)
  })

  test('attributes Bot -> Chat -> Worker hierarchy via item.chat.id, parentPaneKey, and Home fallback while filtering closed chats', () => {
    const now = 1_800_000_000_000
    const { snapshot: snap, mascotIds } = correlateSwarmSnapshotWithAvatars({
      nowMs: now,
      localHost: '1001',
      rawEnvironments: [],
      rawBots: [{ id: 'b1', name: '1002 随便聊聊', agent: 'antigravity', paused: false }],
      hostProbes: {},
      envBundles: [
        {
          environment: 'local',
          envId: 'local',
          isLocal: true,
          reachable: true,
          runs: [{ id: 'run_1', objective: 'v4 升级' }],
          workers: [
            {
              dispatchId: 'ctx_item_linked',
              taskId: 'task_1',
              runId: 'run_1',
              state: 'ready',
              outcome: 'in_progress',
              liveness: 'live',
              agent: 'antigravity',
              workspace: 'ws-design'
            },
            {
              dispatchId: 'ctx_orphan_chat',
              taskId: 'task_2',
              state: 'ready',
              outcome: 'in_progress',
              liveness: 'live',
              agent: 'codex',
              workspace: 'ws-home-task'
            }
          ],
          worktrees: [
            { worktreeId: 'ws-design', bot: '1002 随便聊聊', botHome: false, displayName: 'bots-swarm-v4', agents: [] },
            { worktreeId: 'ws-home-task', bot: '1002 随便聊聊', botHome: false, displayName: 'home-worker', agents: [] }
          ],
          agents: [],
          inbox: [],
          botChats: {
            '1002 随便聊聊': [
              { id: 'chat-closed', title: 'Old Closed', home: false, closed: true, lastActivityAt: now - 100 },
              { id: 'chat-older', title: '较早聊天', home: false, closed: false, lastActivityAt: now - 5000 },
              { id: 'chat-home', title: 'Home', home: true, closed: false, lastActivityAt: now - 9000 },
              { id: 'chat-design', title: 'Plugin Design', home: false, closed: false, lastActivityAt: now - 1000 }
            ]
          },
          botItems: {
            '1002 随便聊聊': [
              {
                uid: 'it-17',
                number: 17,
                title: 'v4 升级',
                status: 'needs-you',
                chat: { id: 'chat-design' },
                links: [{ kind: 'dispatch', ref: 'ctx_item_linked', title: 'bots-swarm-v4' }]
              }
            ]
          }
        }
      ],
      liveAgentPatches: [],
      hookSubagents: []
    })

    assert.ok(mascotIds.length > 0)
    const bot = snap.bots[0]
    // Closed chat excluded; Home pinned first; remaining sorted by lastActivityAt desc
    assert.deepEqual(
      bot.chats.map((c) => c.id),
      ['chat-home', 'chat-design', 'chat-older']
    )
    assert.equal(bot.chats.find((c) => c.id === 'chat-design')?.needsYouCount, 1)
    assert.equal(bot.chats.find((c) => c.id === 'chat-home')?.needsYouCount, 0)

    const wDesign = bot.workers.find((w) => w.dispatchId === 'ctx_item_linked')!
    const wHome = bot.workers.find((w) => w.dispatchId === 'ctx_orphan_chat')!
    assert.equal(wDesign.chatId, 'chat-design')
    assert.equal(wHome.chatId, 'chat-home')
  })
})
