import { assert, describe, test } from 'orca/testing'
import {
  cleanMessageEntry,
  formatWorkSummaryLabel,
  isDuplicateOrDraftAssistantText,
  normalizeTranscript
} from './transcript.js'

describe('transcript normalization engine (1:1 Orca turns)', () => {
  test('eliminates orphaned tool/reasoning bars between consecutive user messages and attaches them to the next assistant turn', () => {
    const entries = [
      { kind: 'message', role: 'user', text: '展示的乱七八糟的，对话效果重新设计啊' },
      { kind: 'tool', name: 'execute', state: 'completed' },
      { kind: 'message', role: 'user', text: '[Image #1]\n[image]' },
      { kind: 'tool', name: 'execute', state: 'completed' },
      { kind: 'message', role: 'user', text: '且还失败了' },
      { kind: 'tool', name: 'read_file', state: 'completed' },
      { kind: 'reasoning', text: '先检查上传分片逻辑。' },
      { kind: 'message', role: 'assistant', text: '已定位根因并启动 v7 重做。' }
    ]

    const turns = normalizeTranscript(entries)
    assert.equal(turns.length, 4)
    assert.equal(turns[0].kind, 'user')
    assert.equal(turns[1].kind, 'user')
    assert.equal(turns[2].kind, 'user')
    assert.equal(turns[3].kind, 'assistant-turn')

    // Zero orphaned tool bars between user bubbles; all 3 tools + 1 reasoning consolidated above the reply
    assert.equal(turns[3].workSteps.length, 4)
    assert.ok(turns[3].workSummary.includes('已调用 3 个工具'))
    assert.equal(turns[3].messages.length, 1)
    assert.equal(turns[3].messages[0].text, '已定位根因并启动 v7 重做。')
  })

  test('folds multi-stage process steps and intermediate worker narrations into one consolidated work summary', () => {
    const t0 = 1700000000000
    const entries = [
      { kind: 'message', role: 'user', text: '实现分片上传并在 1001 验收', timestamp: t0 },
      { kind: 'tool', name: 'read_file', state: 'completed', timestamp: t0 + 2000 },
      { kind: 'reasoning', text: 'Inspecting bot-ops.ts upload limits.', timestamp: t0 + 4000 },
      {
        kind: 'message',
        role: 'assistant',
        text: 'I have pushed the merged branch and the final test on 1001 is wrapping up now. I will inspect screenshots next.',
        timestamp: t0 + 10000
      },
      { kind: 'tool', name: 'execute', state: 'completed', timestamp: t0 + 15000 },
      { kind: 'tool', name: 'read_file', state: 'completed', timestamp: t0 + 18000 },
      {
        kind: 'message',
        role: 'assistant',
        text: 'Bots Swarm v7 已全部完成并通过 1001 实机验证与截图核验。',
        timestamp: t0 + 20000
      }
    ]

    const turns = normalizeTranscript(entries)
    assert.equal(turns.length, 2)
    assert.equal(turns[0].kind, 'user')
    assert.equal(turns[1].kind, 'assistant-turn')
    assert.equal(turns[1].messages.length, 1)
    assert.ok(turns[1].messages[0].text.includes('Bots Swarm v7 已全部完成'))
    // Intermediate narration was folded as a `note` inside workSteps alongside 3 tools + 1 reasoning
    assert.equal(turns[1].workSteps.filter((s: { kind: string }) => s.kind === 'note').length, 1)
    assert.equal(turns[1].workSteps.filter((s: { kind: string }) => s.kind === 'tool').length, 3)
    assert.ok(turns[1].workSummary.includes('工作了 18s'))
    assert.ok(turns[1].workSummary.includes('已调用 3 个工具'))
  })

  test('deduplicates adjacent draft and final assistant replies within the same turn', () => {
    const draft = '本次改动已完成核心重构：1. 分片上传解决 message too large；2. 新增原生智能体选择器；3. 优化深色模式配色。'
    const finalReply =
      '本次改动已完成核心重构：1. 分片上传解决 message too large；2. 新增原生智能体选择器；3. 优化深色模式配色。\n\n另外已在 1001 完成 600KB PNG 实机验收与 4 张真机截图核验。'

    assert.equal(isDuplicateOrDraftAssistantText(draft, finalReply), true)
    assert.equal(isDuplicateOrDraftAssistantText('完全不相关的一段独立总结', finalReply), false)

    const turns = normalizeTranscript([
      { kind: 'message', role: 'user', text: '汇报进度' },
      { kind: 'message', role: 'assistant', text: draft },
      { kind: 'message', role: 'assistant', text: finalReply }
    ])
    assert.equal(turns.length, 2)
    assert.equal(turns[1].kind, 'assistant-turn')
    assert.equal(turns[1].messages.length, 1)
    assert.equal(turns[1].messages[0].text, finalReply)
    assert.equal(turns[1].workSteps.length, 1)
    assert.equal(turns[1].workSteps[0].kind, 'note')
  })

  test('skips NO_REPLY sentinels, folds Agent Mail envelopes, strips protocol noise, and deduplicates [Image #N]/[image] placeholders', () => {
    const workerMail = [
      '──── From: STRUCTWORKER_ABC123 (worker_done) ────',
      'Subject: Item 21: Auto-expanding host zones shipped',
      'Removed intersecting-zone suppression and verified on 1001.',
      '[Payload: {"taskId":"t1","outcome":"succeeded"}]',
      '[To give this worker more work: orca orchestration send --to dispatch:ctx_1]',
      '────────────────────────────────────────────────────────────',
      '',
      '[Agent mail. Status never wakes: put where your work stands on your item...]'
    ].join('\n')

    const userWithImages =
      '[Image #1]  新建聊天不合理，  默认还是使用原生的， [Image #2]  然后选择一个后直接弹出聊天页面\n[image]\n[image]'

    const noisyUser = [
      '<CONTEXT_SUMMARY>Previous context summary text.</CONTEXT_SUMMARY>',
      '[Orca: session resumed on host 1002]',
      '请检查为什么上传失败',
      '[Payload: {"internal":true}]',
      '[Reply: orca orchestration reply --id msg_1]'
    ].join('\n')

    const turns = normalizeTranscript([
      { kind: 'message', role: 'assistant', text: 'NO_REPLY' },
      { kind: 'message', role: 'user', text: workerMail },
      { kind: 'message', role: 'user', text: userWithImages },
      { kind: 'message', role: 'user', text: noisyUser }
    ])

    // NO_REPLY skipped -> 3 items left: 1 system-event + 2 clean user messages
    assert.equal(turns.length, 3)

    assert.equal(turns[0].kind, 'system-event')
    assert.ok(turns[0].label.includes('Item 21: Auto-expanding host zones shipped'))
    assert.ok(turns[0].detailText.includes('Removed intersecting-zone suppression'))
    assert.ok(!turns[0].detailText.includes('[Payload:'))
    assert.ok(!turns[0].detailText.includes('Status never wakes'))

    assert.equal(turns[1].kind, 'user')
    assert.deepEqual(
      turns[1].attachments.map((a: { label: string }) => a.label),
      ['图片 #1', '图片 #2']
    )
    assert.ok(!turns[1].text.includes('[image]'))
    assert.ok(!turns[1].text.includes('[Image #1]'))
    assert.ok(turns[1].text.includes('新建聊天不合理'))

    assert.equal(turns[2].kind, 'user')
    assert.equal(turns[2].text, '请检查为什么上传失败')
    assert.ok(turns[2].systemMeta.length >= 2)

    const imgOnly = cleanMessageEntry('[Image #1]\n[image]', 'user')
    assert.equal(imgOnly.mainText, '')
    assert.equal(imgOnly.attachments.length, 1)
    assert.equal(imgOnly.attachments[0].label, '图片 #1')

    assert.equal(
      formatWorkSummaryLabel([{ kind: 'tool', name: 'read_file' }, { kind: 'tool', name: 'execute' }], 18500),
      '工作了 18s · 已调用 2 个工具'
    )
  })
})
