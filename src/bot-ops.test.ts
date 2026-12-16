import { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import * as fsp from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, describe, test } from 'orca/testing'
import {
  answerNeedsYouItem,
  buildBilateralEdgeMessages,
  buildRemoteAttachmentWriterScript,
  buildRemoteImageReaderScript,
  computeLiveToolStats,
  createBotChat,
  createBotViaOfficialCli,
  deleteBotChat,
  deliverBilateralEdgeHandshake,
  getPrewarmedAgentsSnapshot,
  getPrewarmedReposSnapshot,
  listAgentsAndModels,
  listOrcaRepos,
  parseTimestampMs,
  prewarmCreateBotCaches,
  parseWorkerReadTranscript,
  readAgentChatHistory,
  readBotSoulAndMemory,
  readLocalImage,
  readLocalImageChunk,
  readWorkerChatHistory,
  resetAllOpsCaches,
  resetComputerUseCache,
  resetImageChunkCache,
  saveBotSoulOrMemory,
  sendWorkerMessage,
  stopActiveSession,
  triggerNativeOrcaUi,
  updateBotModelConfig,
  uploadChatAttachment,
  type OrcaCliRunner
} from './bot-ops.ts'

describe('bot-ops: bilateral handshake, bot CRUD, chat, and computer-use fallback', () => {
  test('buildBilateralEdgeMessages builds cross-host --on commands for caller & callee', () => {
    const preview = buildBilateralEdgeMessages({
      edgeId: 'manual:1',
      source: { key: 'bot:local:1', name: 'breakthrough', host: '1001', environment: 'local', isLocal: true },
      target: { key: 'bot:1002:2', name: '新悟帆开发', host: '1002', environment: '1002', isLocal: false },
      relation: 'dispatch',
      label: '战略需求派发',
      description: '当主人确定新里程碑目标后，派发给新悟帆开发拆解实现。'
    })

    assert.equal(preview.caller.onServer, null)
    assert.equal(preview.callee.onServer, '1002')
    assert.ok(preview.caller.cliArgs.includes('--to'))
    assert.ok(preview.caller.cliArgs.includes('bot:breakthrough'))
    assert.ok(preview.callee.cliArgs.includes('--on'))
    assert.ok(preview.callee.cliArgs.includes('1002'))
    assert.ok(preview.callee.cliArgs.includes('bot:新悟帆开发'))
    assert.ok(preview.caller.body.includes('--on 1002 --to "bot:新悟帆开发"'))
    assert.ok(preview.caller.body.includes('MEMORY.md'))
    assert.ok(preview.callee.body.includes('orca orchestration reply'))
  })

  test('deliverBilateralEdgeHandshake handles full success and partial failure', async () => {
    const calls: string[][] = []
    const okRunner: OrcaCliRunner = async (args) => {
      calls.push([...args])
      return { ok: true, data: {} as never }
    }

    const input = {
      edgeId: 'manual:2',
      source: { key: 'bot:1002:1', name: '新悟帆开发', host: '1002', environment: '1002', isLocal: false },
      target: { key: 'bot:1002:2', name: '新悟帆 reviewer', host: '1002', environment: '1002', isLocal: false },
      relation: 'review' as const,
      label: '独立代码复审',
      description: '代码改动完成后提交复审'
    }

    const resOk = await deliverBilateralEdgeHandshake(input, okRunner)
    assert.equal(resOk.ok, true)
    assert.equal(resOk.partial, false)
    assert.equal(calls.length, 2)

    let count = 0
    const partialRunner: OrcaCliRunner = async () => {
      count++
      if (count === 1) return { ok: true, data: {} as never }
      return { ok: false, error: 'host unreachable' }
    }
    const resPartial = await deliverBilateralEdgeHandshake(input, partialRunner)
    assert.equal(resPartial.ok, false)
    assert.equal(resPartial.partial, true)
    assert.equal(resPartial.caller.ok, true)
    assert.equal(resPartial.callee.ok, false)
  })

  test('updateBotModelConfig invokes exact orca bot set flags and validates inputs', async () => {
    const recorded: string[][] = []
    const runner: OrcaCliRunner = async (args) => {
      recorded.push([...args])
      return { ok: true, data: {} as never }
    }

    const res = await updateBotModelConfig(
      { botName: '新悟帆开发', environment: '1002', model: 'gemini-4-neon', effort: 'xhigh' },
      runner
    )
    assert.equal(res.ok, true)
    assert.deepEqual(recorded[0], [
      'bot',
      'set',
      '--bot',
      '新悟帆开发',
      '--environment',
      '1002',
      '--model',
      'gemini-4-neon',
      '--effort',
      'xhigh'
    ])

    const invalid = await updateBotModelConfig({ botName: 'x', environment: 'bad env!' }, runner)
    assert.equal(invalid.ok, false)
  })

  test('triggerNativeOrcaUi uses native computer click when permitted and degrades cleanly when absent', async () => {
    resetComputerUseCache()
    const unavailableRunner: OrcaCliRunner = async () => ({
      ok: false,
      error: 'unsupported_capability'
    })
    const fallbackRes = await triggerNativeOrcaUi({ action: 'create-bot' }, unavailableRunner)
    assert.equal(fallbackRes.usedNative, false)
    assert.equal(fallbackRes.fallbackRecommended, true)

    resetComputerUseCache()
    const clickedCalls: string[][] = []
    const nativeRunner: OrcaCliRunner = async (args) => {
      if (args[1] === 'capabilities') return { ok: true, data: { provider: 'orca-computer-use-macos' } as never }
      if (args[1] === 'list-windows') return { ok: true, data: { windows: [{ id: 1 }] } as never }
      if (args[1] === 'get-app-state') {
        return { ok: true, data: { tree: '[42] button "New Bot"' } as never }
      }
      if (args[1] === 'click') {
        clickedCalls.push([...args])
        return { ok: true, data: { ok: true } as never }
      }
      return { ok: false, error: 'unexpected' }
    }
    const nativeRes = await triggerNativeOrcaUi({ action: 'create-bot' }, nativeRunner)
    assert.equal(nativeRes.ok, true)
    assert.equal(nativeRes.usedNative, true)
    assert.ok(clickedCalls[0].includes('42'))
  })

  test('createBotViaOfficialCli falls back transparently to active bot handoff offer', async () => {
    const recorded: string[][] = []
    const runner: OrcaCliRunner = async (args) => {
      recorded.push([...args])
      if (args[0] === 'bot' && args[1] === 'create') {
        return { ok: false, error: 'must be run from a bot chat' }
      }
      return { ok: true, data: {} as never }
    }

    const res = await createBotViaOfficialCli(
      {
        name: 'Release Bot',
        purpose: 'Automate release checks',
        targetEnvironment: '1002',
        agent: 'antigravity',
        model: 'gemini-4-neon',
        effort: 'high',
        hostBotName: '新悟帆开发',
        hostBotEnvironment: '1002'
      },
      runner
    )
    assert.equal(res.ok, true)
    assert.equal(res.channel, 'bot-handoff-offer')
    assert.equal(recorded.length, 2)
    assert.ok(recorded[1].includes('--on'))
    assert.ok(recorded[1].includes('1002'))
    assert.ok(recorded[1].includes('bot:新悟帆开发'))
  })

  test('readAgentChatHistory & answerNeedsYouItem invoke official orca agent read/send', async () => {
    const recorded: string[][] = []
    const runner: OrcaCliRunner = async (args) => {
      recorded.push([...args])
      if (args[1] === 'read') {
        return {
          ok: true,
          data: {
            orcaSessionId: 'chat-1',
            agent: 'antigravity',
            state: 'working',
            entries: [
              { kind: 'message', role: 'user', text: 'hi' },
              { kind: 'tool', name: 'execute', state: 'completed' },
              { kind: 'message', role: 'assistant', text: 'hello' }
            ]
          } as never
        }
      }
      return { ok: true, data: { requestId: 'req-9' } as never }
    }

    const hist = await readAgentChatHistory({ chatId: 'chat-1', environment: '1002', limit: 25 }, runner)
    assert.equal(hist.ok, true)
    assert.equal(hist.turnState, 'working')
    assert.equal(hist.entries.length, 3)

    const ans = await answerNeedsYouItem(
      { chatId: 'chat-1', environment: '1002', itemNumber: 11, answer: '立即合入 dev' },
      runner
    )
    assert.equal(ans.ok, true)
    assert.equal(ans.requestId, 'req-9')
    assert.ok(recorded.some((c) => c[0] === 'agent' && c[1] === 'show' && c[2] === 'chat-1'))
    assert.deepEqual(
      recorded.find((c) => c[0] === 'agent' && c[1] === 'send'),
      ['agent', 'send', 'chat-1', '[确认 Item #11] 立即合入 dev', '--environment', '1002']
    )
  })

  test('readBotSoulAndMemory & saveBotSoulOrMemory enforce strict ~/.orca/bots path containment', async () => {
    const tmpBotsRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'bots-swarm-root-'))
    const myBotDir = path.join(tmpBotsRoot, 'alpha')
    await fsp.mkdir(myBotDir, { recursive: true })
    await fsp.writeFile(path.join(myBotDir, 'SOUL.md'), '# Alpha\nInitial', 'utf8')

    try {
      const readRes = await readBotSoulAndMemory({ botPath: myBotDir, isLocal: true }, tmpBotsRoot)
      assert.equal(readRes.ok, true)
      assert.equal(readRes.editable, true)
      assert.ok(readRes.soulContent.includes('Initial'))

      const saveRes = await saveBotSoulOrMemory(
        { botPath: myBotDir, isLocal: true, file: 'MEMORY.md', content: '- remembered' },
        tmpBotsRoot
      )
      assert.equal(saveRes.ok, true)

      // Path traversal attempt outside botsRoot must be rejected!
      const escaped = await saveBotSoulOrMemory(
        { botPath: path.join(tmpBotsRoot, '..', 'outside'), isLocal: true, file: 'SOUL.md', content: 'hack' },
        tmpBotsRoot
      )
      assert.equal(escaped.ok, false)
    } finally {
      await fsp.rm(tmpBotsRoot, { recursive: true, force: true })
    }
  })

  test('createBotChat invokes --chat new and resolves new chatId via fallback bot chats lookup', async () => {
    const calls: string[][] = []
    const runner: OrcaCliRunner = async (args) => {
      calls.push([...args])
      if (args[0] === 'orchestration' && args[1] === 'send') {
        return { ok: true, data: { sent: true } as never }
      }
      if (args[0] === 'bot' && args[1] === 'chats') {
        return {
          ok: true,
          data: {
            chats: [
              { id: 'c-home', title: 'Home', home: true, closed: false, lastActivityAt: 100 },
              { id: 'c-new-42', title: '架构评审', home: false, closed: false, lastActivityAt: 999 }
            ]
          } as never
        }
      }
      return { ok: false, error: 'unexpected' }
    }

    const res = await createBotChat(
      { botName: '新悟帆开发', environment: '1002', subject: '架构评审', body: '请评审最新 PR' },
      runner
    )
    assert.equal(res.ok, true)
    assert.equal(res.chatId, 'c-new-42')
    assert.deepEqual(calls[0], [
      'orchestration',
      'send',
      '--on',
      '1002',
      '--to',
      'bot:新悟帆开发',
      '--chat',
      'new',
      '--type',
      'handoff',
      '--subject',
      '架构评审',
      '--body',
      '请评审最新 PR'
    ])
  })

  test('deleteBotChat never fakes deletion without desktop permission and uses native click when permitted', async () => {
    resetAllOpsCaches()
    const noPermRunner: OrcaCliRunner = async () => ({ ok: false, error: 'no permission' })
    const degraded = await deleteBotChat(
      { botName: 'Alpha', chatId: 'chat-2', chatTitle: '临时讨论', environment: 'local' },
      noPermRunner
    )
    assert.equal(degraded.ok, false)
    assert.equal(degraded.deleted, false)
    assert.equal(degraded.fallbackRecommended, true)

    resetAllOpsCaches()
    const clicked: string[][] = []
    const permRunner: OrcaCliRunner = async (args) => {
      if (args[1] === 'capabilities') return { ok: true, data: { provider: 'macos' } as never }
      if (args[1] === 'list-windows') return { ok: true, data: { windows: [{}] } as never }
      if (args[1] === 'get-app-state') return { ok: true, data: { tree: '[77] menuitem "Delete chat"' } as never }
      if (args[1] === 'click') {
        clicked.push([...args])
        return { ok: true, data: {} as never }
      }
      return { ok: true, data: {} as never }
    }
    const deleted = await deleteBotChat(
      { botName: 'Alpha', chatId: 'chat-2', chatTitle: '临时讨论', environment: 'local' },
      permRunner
    )
    assert.equal(deleted.ok, true)
    assert.equal(deleted.deleted, true)
    assert.equal(deleted.usedNative, true)
    assert.ok(clicked[0].includes('77'))
  })

  test('listOrcaRepos, listAgentsAndModels, and prewarmCreateBotCaches serve 5-minute TTL memory cache without duplicate CLI calls', async () => {
    resetAllOpsCaches()
    let cliCalls = 0
    const runner: OrcaCliRunner = async (args) => {
      cliCalls++
      if (args[0] === 'computer') return { ok: false, error: 'headless' }
      if (args[0] === 'agent' && args[1] === 'installed') {
        return { ok: true, data: { agents: [{ id: 'antigravity', name: 'Antigravity', default: true }] } as never }
      }
      if (args[0] === 'agent' && args[1] === 'models') {
        return { ok: true, data: { models: [{ id: 'gemini-4-neon', label: 'Gemini 4 Neon', isDefault: true }] } as never }
      }
      if (args[0] === 'repo' && args[1] === 'list') {
        return {
          ok: true,
          data: {
            repos: [{ id: 'r1', path: '/Users/anner/Moot', displayName: 'Moot', kind: 'git' }]
          } as never
        }
      }
      return { ok: false, error: 'unexpected' }
    }

    await prewarmCreateBotCaches(['local'], runner)
    const callsAfterPrewarm = cliCalls
    assert.ok(callsAfterPrewarm >= 4)

    // Subsequent reads must hit memory cache with ZERO extra CLI calls!
    const agents = await listAgentsAndModels({ environment: 'local' }, runner)
    const repos = await listOrcaRepos({ environment: 'local' }, runner)
    assert.equal(cliCalls, callsAfterPrewarm)
    assert.equal(agents.agents[0].id, 'antigravity')
    assert.equal(repos.repos[0].displayName, 'Moot')
    assert.equal(getPrewarmedAgentsSnapshot().local.selectedAgent, 'antigravity')
    assert.equal(getPrewarmedReposSnapshot().local[0].path, '/Users/anner/Moot')
    resetAllOpsCaches()
  })

  test('createBotViaOfficialCli attaches --worktree locally and embeds project notes on remote offers', async () => {
    const calls: string[][] = []
    const runner: OrcaCliRunner = async (args) => {
      calls.push([...args])
      return { ok: true, data: {} as never }
    }

    await createBotViaOfficialCli(
      {
        name: 'Local Reviewer',
        purpose: '审查本地代码',
        targetEnvironment: 'local',
        template: 'pr-review',
        worktrees: [{ path: '/Users/anner/Moot', displayName: 'Moot' }]
      },
      runner
    )
    assert.ok(calls[0].includes('--template'))
    assert.ok(calls[0].includes('pr-review'))
    assert.ok(calls[0].includes('--worktree'))
    assert.ok(calls[0].includes('path:/Users/anner/Moot'))
    assert.ok(!calls[0].includes('--agent'))

    await createBotViaOfficialCli(
      {
        name: 'Remote Reviewer',
        purpose: '审查远端代码',
        targetEnvironment: '1002',
        worktrees: [{ path: '/Users/anner/fx-agent', displayName: 'fx-agent' }]
      },
      runner
    )
    assert.ok(calls[1].includes('--on'))
    assert.ok(!calls[1].includes('--worktree'))
    const purposeIdx = calls[1].indexOf('--purpose')
    assert.ok(calls[1][purposeIdx + 1].includes('关联项目：fx-agent'))
  })

  test('parseWorkerReadTranscript normalizes transcript messages, tool-calls, tool-results, reasoning, and ANSI terminal output', () => {
    const parsed = parseWorkerReadTranscript({
      source: 'transcript',
      transcript: {
        messages: [
          {
            role: 'user',
            timestamp: 1700000001000,
            blocks: [{ type: 'text', text: '请排查布局碰撞问题' }]
          },
          {
            role: 'system',
            timestamp: 1700000001500,
            blocks: [{ type: 'text', text: 'orca · reply-boundary' }]
          },
          {
            role: 'reasoning',
            timestamp: 1700000002000,
            blocks: [{ type: 'text', text: '先检查 layout.js 中的包围盒计算。' }]
          },
          {
            role: 'assistant',
            timestamp: 1700000003000,
            blocks: [
              { type: 'tool-call', callId: 'c1', name: 'read_file', input: { Path: '/repo/editor/layout.js' }, state: 'running' },
              { type: 'tool-result', callId: 'c1', isError: false, output: 'ok' },
              { type: 'tool-call', callId: 'c2', name: 'run_command', input: { CommandLine: 'npm test' }, exitCode: 1 },
              { type: 'text', text: '已定位到碰撞边界并修复。' }
            ]
          }
        ]
      }
    })

    assert.equal(parsed.source, 'transcript')
    assert.equal(parsed.entries.length, 5)
    assert.equal(parsed.entries[0].kind, 'message')
    assert.equal(parsed.entries[0].role, 'user')
    assert.equal(parsed.entries[1].kind, 'reasoning')
    assert.equal(parsed.entries[2].kind, 'tool')
    assert.equal(parsed.entries[2].name, 'read_file')
    assert.equal(parsed.entries[2].state, 'completed')
    assert.ok(parsed.entries[2].detail?.includes('layout.js'))
    assert.equal(parsed.entries[3].kind, 'tool')
    assert.equal(parsed.entries[3].isError, true)
    assert.equal(parsed.entries[4].kind, 'message')
    assert.equal(parsed.entries[4].role, 'assistant')

    const termParsed = parseWorkerReadTranscript({
      source: 'terminal',
      text: '\u001b[32mPASS\u001b[0m all 18 tests'
    })
    assert.equal(termParsed.source, 'terminal')
    assert.equal(termParsed.entries.length, 1)
    assert.ok(termParsed.entries[0].text?.includes('PASS all 18 tests'))
    assert.ok(!termParsed.entries[0].text?.includes('\u001b'))
  })

  test('readWorkerChatHistory resolves worker-read, falls back to agent read / metadata, and computes replyMode accurately', async () => {
    const calls: string[][] = []
    const liveRunner: OrcaCliRunner = async (args) => {
      calls.push([...args])
      if (args[0] === 'orchestration' && args[1] === 'worker-read') {
        return {
          ok: true,
          data: {
            source: 'transcript',
            provider: 'antigravity',
            status: { worker: 'working', liveness: 'live' },
            archived: false,
            transcript: {
              messages: [
                { role: 'user', blocks: [{ type: 'text', text: '优化自由拖动' }] },
                { role: 'assistant', blocks: [{ type: 'text', text: '正在更新 `layout.js`。' }] }
              ]
            }
          } as never
        }
      }
      return { ok: false, error: 'unexpected' }
    }

    const liveRes = await readWorkerChatHistory(
      { dispatchId: 'ctx_live_1', environment: '1002', isActive: true },
      liveRunner
    )
    assert.equal(liveRes.ok, true)
    assert.equal(liveRes.source, 'transcript')
    assert.equal(liveRes.canReply, true)
    assert.equal(liveRes.replyMode, 'dispatch')
    assert.equal(liveRes.turnState, 'working')
    assert.deepEqual(calls[0], ['orchestration', 'worker-read', '--dispatch', 'ctx_live_1', '--limit', '60', '--environment', '1002'])

    // Released worker must be read-only
    const releasedRunner: OrcaCliRunner = async () => ({
      ok: true,
      data: {
        source: 'transcript',
        provider: 'antigravity',
        archived: true,
        status: { worker: 'succeeded', terminal: 'released', liveness: 'exited' },
        projection: { resource: { releaseState: 'released' } },
        transcript: {
          messages: [{ role: 'assistant', blocks: [{ type: 'text', text: '已完成全部验收。' }] }]
        }
      } as never
    })
    const releasedRes = await readWorkerChatHistory(
      { dispatchId: 'ctx_done_1', orcaSessionId: 'sess-1', isActive: false },
      releasedRunner
    )
    assert.equal(releasedRes.canReply, false)
    assert.equal(releasedRes.replyMode, 'readonly')
    assert.equal(releasedRes.turnState, 'done')

    // Fallback to orca agent read when no dispatchId exists
    const agentFallbackRunner: OrcaCliRunner = async (args) => {
      if (args[0] === 'agent' && args[1] === 'read') {
        return {
          ok: true,
          data: {
            orcaSessionId: 'sess-only',
            agent: 'codex',
            state: 'done',
            entries: [{ kind: 'message', role: 'assistant', text: 'Agent read recovered!' }]
          } as never
        }
      }
      return { ok: false, error: 'unexpected' }
    }
    const agentRes = await readWorkerChatHistory(
      { orcaSessionId: 'sess-only', isActive: true },
      agentFallbackRunner
    )
    assert.equal(agentRes.source, 'agent-read')
    assert.equal(agentRes.entries[0].text, 'Agent read recovered!')
    assert.equal(agentRes.replyMode, 'agent')

    // Metadata synthesis fallback when CLI fails
    const failRunner: OrcaCliRunner = async () => ({ ok: false, error: 'not found' })
    const synthRes = await readWorkerChatHistory(
      {
        dispatchId: 'ctx_missing',
        runObjective: '重构自动布局算法',
        lastSummary: '已完成瀑布流与避让。',
        state: 'done',
        isActive: false
      },
      failRunner
    )
    assert.equal(synthRes.ok, true)
    assert.equal(synthRes.source, 'fallback')
    assert.equal(synthRes.entries.length, 2)
    assert.equal(synthRes.entries[0].role, 'user')
    assert.equal(synthRes.entries[1].role, 'assistant')
  })

  test('sendWorkerMessage routes active dispatches via orchestration send and session-only workers via agent send', async () => {
    const calls: string[][] = []
    const runner: OrcaCliRunner = async (args) => {
      calls.push([...args])
      return { ok: true, data: { messageId: 'msg-1', requestId: 'req-1' } as never }
    }

    const r1 = await sendWorkerMessage(
      { dispatchId: 'ctx_77', environment: '1002', text: '补充一下表格单测', isActive: true },
      runner
    )
    assert.equal(r1.ok, true)
    assert.ok(calls[0].includes('orchestration'))
    assert.ok(calls[0].includes('dispatch:ctx_77'))
    assert.ok(calls[0].includes('--environment'))

    const r2 = await sendWorkerMessage(
      { orcaSessionId: 'sess-88', environment: 'local', text: '继续执行验证', isActive: true },
      runner
    )
    assert.equal(r2.ok, true)
    assert.deepEqual(calls[1], ['agent', 'send', 'sess-88', '继续执行验证'])
  })

  test('readLocalImage enforces image allowlist, blocks path traversal, reads local PNG, and delegates remote host reads', async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bots-swarm-img-'))
    const pngPath = path.join(tmpDir, 'sample.png')
    const txtPath = path.join(tmpDir, 'secret.txt')
    const pngBytes = Buffer.from(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    await fsp.writeFile(pngPath, pngBytes)
    await fsp.writeFile(txtPath, 'nope', 'utf8')

    try {
      const okLocal = await readLocalImage({ path: `file://${pngPath}`, environment: 'local' })
      assert.equal(okLocal.ok, true)
      assert.equal(okLocal.mime, 'image/png')
      assert.equal(okLocal.dataUrl, `data:image/png;base64,${pngBytes.toString('base64')}`)

      const badExt = await readLocalImage({ path: txtPath, environment: 'local' })
      assert.equal(badExt.ok, false)

      const traversal = await readLocalImage({ path: '/tmp/../etc/passwd.png', environment: 'local' })
      assert.equal(traversal.ok, false)

      let remoteCalledEnv = ''
      const okRemote = await readLocalImage(
        { path: '/tmp/remote-shot.webp', environment: '1002' },
        async (env, absPath) => {
          remoteCalledEnv = `${env}:${absPath}`
          return { ok: true, data: Buffer.from('WEBP') }
        }
      )
      assert.equal(okRemote.ok, true)
      assert.equal(okRemote.mime, 'image/webp')
      assert.equal(remoteCalledEnv, '1002:/tmp/remote-shot.webp')
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true })
    }
  })

  test('uploadChatAttachment validates extension & size, sanitizes filename, and supports local & remote uploads', async () => {
    const tmpUploadDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bots-swarm-up-'))
    const payload = Buffer.from('hello-png-bytes').toString('base64')

    try {
      const localRes = await uploadChatAttachment(
        { environment: 'local', fileName: '../../weird shot (1).png', dataBase64: `data:image/png;base64,${payload}` },
        { localUploadsDir: tmpUploadDir }
      )
      assert.equal(localRes.ok, true)
      assert.equal(localRes.isImage, true)
      assert.ok(localRes.path?.startsWith(tmpUploadDir))
      assert.ok(localRes.fileName?.endsWith('.png'))
      assert.ok(!localRes.fileName?.includes('..'))
      const written = await fsp.readFile(localRes.path!)
      assert.equal(Buffer.from(written).toString('utf8'), 'hello-png-bytes')

      const badExt = await uploadChatAttachment(
        { environment: 'local', fileName: 'exploit.sh', dataBase64: payload },
        { localUploadsDir: tmpUploadDir }
      )
      assert.equal(badExt.ok, false)

      const remoteRes = await uploadChatAttachment(
        { environment: '1002', fileName: 'report.pdf', dataBase64: payload },
        {
          remoteWriter: async (env, stampedName, data) => ({
            ok: true,
            path: `/Users/anner/.orca/chat-scratch/swarm-uploads/${env}-${stampedName}-${data.length}`
          })
        }
      )
      assert.equal(remoteRes.ok, true)
      assert.equal(remoteRes.isImage, false)
      assert.ok(remoteRes.path?.includes('1002-'))
    } finally {
      await fsp.rm(tmpUploadDir, { recursive: true, force: true })
    }
  })

  test('python3 stdin remote writer & reader scripts round-trip binary PNG payloads without shell parsing issues', async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bots-swarm-py-'))
    const sampleBytes = new Uint8Array(12_288)
    // Valid PNG header + deterministic binary content
    sampleBytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
    for (let i = 8; i < sampleBytes.length; i++) sampleBytes[i] = (i * 31) & 0xff

    const runPyStdin = (script: string): Promise<{ code: number | null; stdout: string; stderr: string }> =>
      new Promise((resolve, reject) => {
        const child = spawn('/usr/bin/python3', ['-'], { stdio: ['pipe', 'pipe', 'pipe'] })
        let stdout = ''
        let stderr = ''
        child.stdout.on('data', (c) => {
          stdout += typeof c === 'string' ? c : Buffer.from(c).toString('utf8')
        })
        child.stderr.on('data', (c) => {
          stderr += typeof c === 'string' ? c : Buffer.from(c).toString('utf8')
        })
        child.on('error', reject)
        child.on('close', (code) => resolve({ code, stdout, stderr }))
        child.stdin.write(script)
        child.stdin.end()
      })

    try {
      const writeScript = buildRemoteAttachmentWriterScript('170000-shot_(1)_测试.png', sampleBytes, tmpDir)
      const wRes = await runPyStdin(writeScript)
      assert.equal(wRes.code, 0, `Expected writer exit 0, got ${wRes.code}: ${wRes.stderr}`)
      const writtenPath = wRes.stdout.trim()
      assert.ok(writtenPath.startsWith(tmpDir))

      const readScript = buildRemoteImageReaderScript(writtenPath, 5 * 1024 * 1024)
      const rRes = await runPyStdin(readScript)
      assert.equal(rRes.code, 0, `Expected reader exit 0, got ${rRes.code}: ${rRes.stderr}`)
      const decoded = Buffer.from(rRes.stdout.trim(), 'base64')
      assert.equal(decoded.length, sampleBytes.length)
      assert.equal(decoded[0], 0x89)
      assert.equal(decoded[100], sampleBytes[100])

      // Missing file returns exit 2
      const missRes = await runPyStdin(buildRemoteImageReaderScript(path.join(tmpDir, 'nope.png'), 1024))
      assert.equal(missRes.code, 2)

      // Oversized file returns exit 3
      const bigRes = await runPyStdin(buildRemoteImageReaderScript(writtenPath, 1024))
      assert.equal(bigRes.code, 3)
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true })
    }
  })

  test('readWorkerChatHistory aggregates worker-show telemetry (startedAtMs, model/effort, read/command counts, thinking) and stopActiveSession', async () => {
    assert.equal(parseTimestampMs('2026-12-16 08:45:57'), Date.parse('2026-12-16T08:45:57Z'))

    const runner: OrcaCliRunner = async (args) => {
      if (args[1] === 'worker-show') {
        return {
          ok: true,
          data: {
            dispatch: { id: 'ctx_t1', status: 'dispatched', dispatchedAt: '2026-12-16 08:45:57', completedAt: null },
            worker: {
              state: 'working',
              startOptions: {
                agent: 'antigravity',
                launch: { effective: { agent: 'antigravity', model: 'gemini-4-neon', effort: 'xhigh' } }
              }
            }
          } as never
        }
      }
      if (args[1] === 'worker-read') {
        return {
          ok: true,
          data: {
            source: 'transcript',
            provider: 'antigravity',
            status: { worker: 'working', liveness: 'live' },
            transcript: {
              messages: [
                { role: 'user', blocks: [{ type: 'text', text: '优化实时状态' }] },
                {
                  role: 'assistant',
                  blocks: [
                    { type: 'tool-call', name: 'read_file', input: { Path: '/repo/src/bot-ops.ts' }, state: 'completed' },
                    { type: 'tool-call', name: 'grep_search', input: { query: 'worker-show' }, state: 'completed' },
                    { type: 'tool-call', name: 'edit_file', input: { Path: '/repo/editor/canvas.js' }, state: 'completed' },
                    { type: 'tool-call', name: 'run_command', input: { CommandLine: 'orca plugin test . --json' }, state: 'running' }
                  ]
                }
              ]
            }
          } as never
        }
      }
      return { ok: true, data: {} as never }
    }

    const res = await readWorkerChatHistory({ dispatchId: 'ctx_t1', environment: '1002', isActive: true }, runner)
    assert.equal(res.startedAtMs, Date.parse('2026-12-16T08:45:57Z'))
    assert.equal(res.effectiveModel, 'gemini-4-neon')
    assert.equal(res.effectiveEffort, 'xhigh')
    assert.equal(res.outcome, 'in_progress')
    assert.equal(res.liveStats?.readCount, 2)
    assert.equal(res.liveStats?.commandCount, 1)
    assert.equal(res.liveStats?.editCount, 1)
    assert.equal(res.liveStats?.runningTool, 'run_command')
    assert.equal(res.liveStats?.latestCommandPreview, 'orca plugin test . --json')
    assert.equal(res.liveStats?.isThinking, true)

    const idleStats = computeLiveToolStats([{ kind: 'message', role: 'assistant', text: 'done' }], false)
    assert.equal(idleStats.isThinking, false)

    const stopCalls: string[][] = []
    const stopRunner: OrcaCliRunner = async (args) => {
      stopCalls.push([...args])
      return { ok: true, data: {} as never }
    }
    const stopW = await stopActiveSession({ kind: 'worker', dispatchId: 'ctx_t1', environment: '1002' }, stopRunner)
    assert.equal(stopW.ok, true)
    assert.deepEqual(stopCalls[0], ['orchestration', 'worker-stop', '--dispatch', 'ctx_t1', '--environment', '1002'])

    const stopC = await stopActiveSession({ kind: 'chat', chatId: 'chat-9', environment: 'local' }, stopRunner)
    assert.equal(stopC.ok, true)
    assert.ok(stopCalls[1].includes('--now'))
  })

  test('uploadChatAttachment reassembles multi-chunk (>600 KB PNG) uploads byte-for-byte on local and remote 1002 and cleans staging dir', async () => {
    const tmpUploadDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bots-swarm-chunk-up-'))
    const tmpChunksDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bots-swarm-chunk-stage-'))
    const rawPng = new Uint8Array(640 * 1024) // 640 KB real binary payload -> ~874 KB base64 (> 256 KiB IPC limit)
    rawPng.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
    for (let i = 8; i < rawPng.length; i++) rawPng[i] = (i * 17 + 13) & 0xff
    const fullB64 = Buffer.from(rawPng).toString('base64')
    const chunkLen = 96 * 1024
    const totalChunks = Math.ceil(fullB64.length / chunkLen)
    assert.ok(totalChunks >= 9)

    try {
      // 1. Local chunked upload
      let finalLocal: Awaited<ReturnType<typeof uploadChatAttachment>> | null = null
      for (let i = 0; i < totalChunks; i++) {
        const slice = fullB64.slice(i * chunkLen, (i + 1) * chunkLen)
        const res = await uploadChatAttachment(
          {
            environment: 'local',
            fileName: 'big-screenshot.png',
            mimeType: 'image/png',
            dataBase64: slice,
            uploadId: 'up_test_local_640k',
            chunkIndex: i,
            totalChunks
          },
          { localUploadsDir: tmpUploadDir, chunksBaseDir: tmpChunksDir }
        )
        assert.equal(res.ok, true)
        if (i < totalChunks - 1) {
          assert.equal(res.accepted, true)
          assert.equal(res.path, undefined)
        } else {
          finalLocal = res
        }
      }
      assert.ok(finalLocal?.path)
      assert.equal(finalLocal?.sizeBytes, rawPng.length)
      const diskBytes = await fsp.readFile(finalLocal!.path!)
      assert.equal(diskBytes.length, rawPng.length)
      assert.equal(diskBytes[0], 0x89)
      assert.equal(diskBytes[123456], rawPng[123456])
      assert.equal(diskBytes[rawPng.length - 1], rawPng[rawPng.length - 1])

      // Verify temp staging dir was cleaned up
      const leftover = await fsp.readdir(tmpChunksDir)
      assert.equal(leftover.length, 0)

      // 2. Remote 1002 chunked upload
      let remoteWrittenLen = 0
      let remoteFirstByte = 0
      let finalRemote: Awaited<ReturnType<typeof uploadChatAttachment>> | null = null
      for (let i = 0; i < totalChunks; i++) {
        const slice = fullB64.slice(i * chunkLen, (i + 1) * chunkLen)
        const res = await uploadChatAttachment(
          {
            environment: '1002',
            fileName: 'remote-big.png',
            mimeType: 'image/png',
            dataBase64: slice,
            uploadId: 'up_test_1002_640k',
            chunkIndex: i,
            totalChunks
          },
          {
            chunksBaseDir: tmpChunksDir,
            remoteWriter: async (env, stampedName, data) => {
              remoteWrittenLen = data.length
              remoteFirstByte = data[0]
              return { ok: true, path: `/remote/${env}/${stampedName}` }
            }
          }
        )
        assert.equal(res.ok, true)
        if (i === totalChunks - 1) finalRemote = res
      }
      assert.equal(remoteWrittenLen, rawPng.length)
      assert.equal(remoteFirstByte, 0x89)
      assert.ok(finalRemote?.path?.startsWith('/remote/1002/'))

      // 3. Large image chunked read (readLocalImage + readLocalImageChunk) reassembles byte-for-byte
      resetImageChunkCache()
      const firstRead = await readLocalImage({ path: finalLocal!.path!, environment: 'local' })
      assert.equal(firstRead.ok, true)
      assert.equal(firstRead.chunked, true)
      assert.ok((firstRead.totalChunks ?? 0) >= 5)
      assert.ok((firstRead.chunkDataBase64?.length ?? 0) <= 160 * 1024)
      const assembledChunks = [firstRead.chunkDataBase64!]
      for (let c = 1; c < firstRead.totalChunks!; c++) {
        const nextChunk = await readLocalImageChunk({ path: finalLocal!.path!, environment: 'local', chunkIndex: c })
        assert.equal(nextChunk.ok, true)
        assert.ok((nextChunk.chunkDataBase64?.length ?? 0) <= 160 * 1024)
        assembledChunks.push(nextChunk.chunkDataBase64!)
      }
      const decodedRead = Buffer.from(assembledChunks.join(''), 'base64')
      assert.equal(decodedRead.length, rawPng.length)
      assert.equal(decodedRead[500000], rawPng[500000])
    } finally {
      resetImageChunkCache()
      await fsp.rm(tmpUploadDir, { recursive: true, force: true })
      await fsp.rm(tmpChunksDir, { recursive: true, force: true })
    }
  })

  test('createBotChat launches chosen side-chat agent via orca agent launch and gracefully falls back on refusal', async () => {
    const calls: string[][] = []
    const launchRunner: OrcaCliRunner = async (args) => {
      calls.push([...args])
      if (args[0] === 'agent' && args[1] === 'launch') {
        return { ok: true, data: { orcaSessionId: 'side-codex-1' } as never }
      }
      return { ok: false, error: 'unexpected' }
    }

    const sideRes = await createBotChat(
      {
        botName: 'breakthrough',
        environment: '1002',
        subject: '',
        body: '用 Codex 检查一下并发逻辑',
        agent: 'codex',
        botAgent: 'antigravity',
        worktreeId: 'folder:bt-home'
      },
      launchRunner
    )
    assert.equal(sideRes.ok, true)
    assert.equal(sideRes.chatId, 'side-codex-1')
    assert.equal(sideRes.launchedAsSideChat, true)
    assert.deepEqual(calls[0], [
      'agent',
      'launch',
      '--agent',
      'codex',
      '--worktree',
      'folder:bt-home',
      '--surface',
      'chat',
      '--prompt',
      '用 Codex 检查一下并发逻辑',
      '--environment',
      '1002'
    ])

    // Fallback to orchestration send --chat new when agent launch fails
    const fbCalls: string[][] = []
    const fallbackRunner: OrcaCliRunner = async (args) => {
      fbCalls.push([...args])
      if (args[0] === 'agent' && args[1] === 'launch') {
        return { ok: false, error: 'chat surface unsupported' }
      }
      if (args[0] === 'orchestration' && args[1] === 'send') {
        return { ok: true, data: { chatId: 'fallback-chat-9' } as never }
      }
      return { ok: false, error: 'unexpected' }
    }
    const fbRes = await createBotChat(
      {
        botName: 'breakthrough',
        environment: 'local',
        subject: '',
        body: '回退测试',
        agent: 'grok',
        botAgent: 'antigravity',
        worktreeId: 'folder:bt-home'
      },
      fallbackRunner
    )
    assert.equal(fbRes.ok, true)
    assert.equal(fbRes.chatId, 'fallback-chat-9')
    assert.ok(fbRes.fallbackNotice?.includes('grok'))
    assert.equal(fbCalls[0][0], 'agent')
    assert.equal(fbCalls[1][0], 'orchestration')
  })
})
