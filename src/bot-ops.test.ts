import * as fsp from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, describe, test } from 'orca/testing'
import {
  answerNeedsYouItem,
  buildBilateralEdgeMessages,
  createBotViaOfficialCli,
  deliverBilateralEdgeHandshake,
  readAgentChatHistory,
  readBotSoulAndMemory,
  resetComputerUseCache,
  saveBotSoulOrMemory,
  triggerNativeOrcaUi,
  updateBotModelConfig,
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
    assert.deepEqual(recorded[1], [
      'agent',
      'send',
      'chat-1',
      '[确认 Item #11] 立即合入 dev',
      '--environment',
      '1002'
    ])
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
})
