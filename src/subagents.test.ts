import * as fsp from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, describe, test } from 'orca/testing'
import {
  extractOrcaSessionIdFromPaneKey,
  extractPaneSessionSignature,
  loadOrcaMascotCatalog,
  parseAgyTranscriptContent,
  parseClaudeSubagentMeta,
  parseCodexRolloutHeadTail,
  resolveMascotDataUri,
  toSessionHashSignature
} from './subagents.ts'

describe('subagent & mascot asset parsers', () => {
  test('paneKey UUID matches agy-sessions 32-hex folder signature deterministically', () => {
    const paneKey =
      'structured-agent-session-e66bda87-1ba8-458e-828a-cbc8334b2237:bc044f5f-384f-4c46-a562-3e647df3e7e3'
    const agyFolder = 'bc044f5f384fcc4625623e647df3e7e3'

    assert.equal(extractOrcaSessionIdFromPaneKey(paneKey), 'e66bda87-1ba8-458e-828a-cbc8334b2237')
    assert.equal(extractPaneSessionSignature(paneKey), toSessionHashSignature(agyFolder))
    assert.equal(extractPaneSessionSignature(paneKey), 'bc044f5f384f:3e647df3e7e3')
  })

  test('parseAgyTranscriptContent parses invoke_subagent JSON-quoted args and conversationId', () => {
    const now = Date.parse('2026-12-16T07:00:00Z')
    const sample = [
      JSON.stringify({
        created_at: '2026-12-16T06:59:30Z',
        tool_calls: [
          {
            name: 'invoke_subagent',
            args: {
              Role: '"Independent Code Auditor"',
              TypeName: '"research"',
              Model: '"gemini-4-neon"',
              Prompt: '"Audit security boundaries across packages/runtime"'
            }
          }
        ]
      }),
      JSON.stringify({
        created_at: '2026-12-16T06:59:31Z',
        response: '{"conversationId":"11223344-aaaa-4bbb-8ccc-ddeeff001122"}'
      })
    ].join('\n')

    const records = parseAgyTranscriptContent(sample, 'bc044f5f384fcc4625623e647df3e7e3', '1002', now - 10_000, now)
    assert.equal(records.length, 1)
    assert.equal(records[0].role, 'Independent Code Auditor')
    assert.equal(records[0].typeName, 'research')
    assert.equal(records[0].model, 'gemini-4-neon')
    assert.equal(records[0].status, 'working')
    assert.equal(records[0].conversationId, '11223344-aaaa-4bbb-8ccc-ddeeff001122')
    assert.equal(records[0].sessionHashSignature, 'bc044f5f384f:3e647df3e7e3')
  })

  test('parseClaudeSubagentMeta & parseCodexRolloutHeadTail extract parent links cleanly', () => {
    const now = 1_800_000_000_000
    const claudeRec = parseClaudeSubagentMeta(
      JSON.stringify({
        agentType: 'Explore',
        description: 'Trace plugin API bindings',
        parentSessionId: 'sess-claude-1',
        model: 'claude-sonnet-4-6'
      }),
      JSON.stringify({ tool: 'Grep', cwd: '/repo/demo' }),
      '/tmp/agent-abc.meta.json',
      '1001',
      now - 20_000,
      now
    )
    assert.ok(claudeRec)
    assert.equal(claudeRec!.role, 'Trace plugin API bindings')
    assert.equal(claudeRec!.parentSessionId, 'sess-claude-1')
    assert.equal(claudeRec!.status, 'working')

    const codexRec = parseCodexRolloutHeadTail(
      JSON.stringify({
        type: 'session_meta',
        payload: {
          id: 'thread-child-9',
          parent_thread_id: 'thread-parent-1',
          agent_role: 'Test Writer',
          model: 'gpt-6.2-astra',
          cwd: '/repo/demo'
        }
      }),
      JSON.stringify({ payload: { name: 'shell', message: 'Running unit tests' } }),
      '/tmp/rollout-2026-thread-child-9.jsonl',
      '1001',
      now - 500_000,
      now
    )
    assert.ok(codexRec)
    assert.equal(codexRec!.role, 'Test Writer')
    assert.equal(codexRec!.parentSessionId, 'thread-parent-1')
    assert.equal(codexRec!.status, 'done')
  })

  test('loadOrcaMascotCatalog reads main portrait assets and excludes -cut-/-rim- variants', async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bots-swarm-mascots-'))
    try {
      await fsp.writeFile(path.join(tmpDir, 'K2-CFNyEEGS.webp'), 'WEBP_K2_MAIN', 'utf8')
      await fsp.writeFile(path.join(tmpDir, 'K2-rim-CUiTjscZ.webp'), 'WEBP_K2_RIM', 'utf8')
      await fsp.writeFile(path.join(tmpDir, 'A1-cut-CvGk81fy.webp'), 'WEBP_A1_CUT', 'utf8')
      await fsp.writeFile(path.join(tmpDir, 'O1-BGtgsd1a.svg'), '<svg/>', 'utf8')

      const cat = await loadOrcaMascotCatalog(tmpDir)
      assert.deepEqual(cat.ids, ['K2', 'O1'])
      const k2Uri = resolveMascotDataUri('mascot:K2', cat)
      assert.ok(k2Uri?.startsWith('data:image/webp;base64,'))
      const o1Uri = resolveMascotDataUri('mascot:O1', cat)
      assert.ok(o1Uri?.startsWith('data:image/svg+xml;base64,'))
      assert.equal(resolveMascotDataUri('mascot:A1', cat), null)
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true })
    }
  })
})
