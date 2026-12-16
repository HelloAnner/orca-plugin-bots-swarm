import { assert, describe, test } from 'orca/testing'
import { formatElapsedDuration, formatInline, renderMarkdown, splitSystemNoise } from './markdown.js'

describe('markdown renderer & system noise folding', () => {
  test('escapes raw HTML / XSS payloads and neutralizes javascript: links', () => {
    const html = renderMarkdown(
      'Hello <script>alert(1)</script> and [click me](javascript:alert(2)) and <img src=x onerror=alert(3)>'
    )
    assert.ok(!html.includes('<script>'))
    assert.ok(!html.includes('<img'))
    assert.ok(!html.includes('href="javascript:'))
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
    assert.ok(html.includes('&lt;img src=x onerror=alert(3)&gt;'))
    assert.ok(html.includes('click me'))
  })

  test('renders headings, horizontal rules, merged blockquotes, nested lists, and task checkboxes', () => {
    const md = [
      '# 一级标题',
      '## 二级标题',
      '### 三级标题',
      '#### 四级标题',
      '',
      '---',
      '',
      '> 第一行引用',
      '> 第二行 **加粗** 引用',
      '',
      '- [x] 已完成任务',
      '- [ ] 待处理任务',
      '  - 嵌套子项 `code_id`',
      '1. 有序一',
      '2. 有序二'
    ].join('\n')

    const html = renderMarkdown(md)
    assert.ok(html.includes('<h1 class="orca-md-h1">一级标题</h1>'))
    assert.ok(html.includes('<h2 class="orca-md-h2">二级标题</h2>'))
    assert.ok(html.includes('<h3 class="orca-md-h3">三级标题</h3>'))
    assert.ok(html.includes('<h4 class="orca-md-h4">四级标题</h4>'))
    assert.ok(html.includes('<hr class="orca-md-hr" />'))
    assert.ok(html.includes('<blockquote class="orca-md-quote">'))
    assert.ok(html.includes('<strong>加粗</strong>'))
    assert.ok(html.includes('orca-md-checkbox is-checked'))
    assert.ok(html.includes('<ol class="orca-md-list">'))
    assert.ok(html.includes('<code>code_id</code>'))
  })

  test('renders GFM tables with alignment and fenced code blocks with language & copy button', () => {
    const md = [
      '| 模块 | 状态 | 耗时 |',
      '| :--- | :---: | ---: |',
      '| layout.js | **通过** | `12ms` |',
      '| markdown.js | 已就绪 | `3ms` |',
      '',
      '```ts',
      'const x = a < b && c > d',
      '```'
    ].join('\n')

    const html = renderMarkdown(md)
    assert.ok(html.includes('<div class="orca-md-table-wrap"><table class="orca-md-table">'))
    assert.ok(html.includes('text-align:center'))
    assert.ok(html.includes('text-align:right'))
    assert.ok(html.includes('<td style="text-align:center"><strong>通过</strong></td>'))
    assert.ok(html.includes('<span class="orca-md-code-lang">ts</span>'))
    assert.ok(html.includes('data-copy-code="1"'))
    assert.ok(html.includes('const x = a &lt; b &amp;&amp; c &gt; d'))
  })

  test('formats inline emphasis, preserves snake_case, and renders external links & file:// chips', () => {
    const out = formatInline(
      'Check **bold**, *italic*, ~~old~~, snake_case_var, [Docs](https://example.com), and [layout.js](file:///repo/editor/layout.js)'
    )
    assert.ok(out.includes('<strong>bold</strong>'))
    assert.ok(out.includes('<em>italic</em>'))
    assert.ok(out.includes('<del>old</del>'))
    assert.ok(out.includes('snake_case_var'))
    assert.ok(out.includes('<a class="orca-md-link" href="https://example.com"'))
    assert.ok(out.includes('<span class="orca-md-file-chip" title="/repo/editor/layout.js">layout.js</span>'))
  })

  test('splitSystemNoise folds Orca worker dispatch preambles and [Agent mail] headers', () => {
    const workerPrompt = [
      'You are working inside Orca, a multi-agent IDE. You are a dispatched worker.',
      'Your coordinator\'s Orca session ID is: orca_session_id:abc',
      '=== CLI COMMANDS ===',
      'orca orchestration send ...',
      '=== TASK ===',
      '# 真正任务标题\n请完成碰撞避让优化。'
    ].join('\n')

    const split1 = splitSystemNoise(workerPrompt)
    assert.ok(split1.noiseLabel?.includes('Worker'))
    assert.ok(split1.noiseText?.includes('orca orchestration send'))
    assert.ok(split1.mainText.startsWith('# 真正任务标题'))

    const mailMsg = '[Agent mail from coordinator · task_1 · reply via orca orchestration reply]\n\n请开始执行 v5。'
    const split2 = splitSystemNoise(mailMsg)
    assert.ok(split2.noiseLabel?.includes('Agent Mail'))
    assert.equal(split2.mainText, '请开始执行 v5。')

    const truncMail = '──── From: coordinator ────\n请先合并 origin/main。\n\n[Agent mail. Status never wakes: put where your work stands on your item...\n... (truncated)'
    const split3 = splitSystemNoise(truncMail)
    assert.ok(split3.noiseLabel?.includes('Agent Mail'))
    assert.ok(!split3.mainText.includes('Status never wakes'))
  })

  test('renders inline images, local image paths, [附件图片], and [Image #N] pills while neutralizing unsafe image URLs', () => {
    const md = [
      '![架构图](https://example.com/arch.png)',
      '',
      '![实机截图](file:///tmp/v5-auto-layout.png)',
      '',
      '[附件图片: /Users/anner/.orca/chat-scratch/swarm-uploads/123-demo.webp]',
      '',
      '/tmp/bare-shot.jpg',
      '',
      '宿主附带：[image] 与 [Image #2]',
      '',
      '![bad](javascript:alert(1)) 和 ![bad2](data:image/svg+xml;base64,PHN2Zz4=)'
    ].join('\n')

    const html = renderMarkdown(md)
    assert.ok(html.includes('src="https://example.com/arch.png"'))
    assert.ok(html.includes('data-lightbox-src="https://example.com/arch.png"'))
    assert.ok(html.includes('data-local-img-path="/tmp/v5-auto-layout.png"'))
    assert.ok(html.includes('data-local-img-path="/Users/anner/.orca/chat-scratch/swarm-uploads/123-demo.webp"'))
    assert.ok(html.includes('data-local-img-path="/tmp/bare-shot.jpg"'))
    assert.ok(html.includes('<span class="orca-md-img-pill">🖼 图片附件</span>'))
    assert.ok(html.includes('<span class="orca-md-img-pill">🖼 图片 #2</span>'))
    assert.ok(!html.includes('javascript:'))
    assert.ok(!html.includes('data:image/svg+xml'))
  })

  test('renders synchronously from resolveLocalImage cache without placeholder flash', () => {
    const fakePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
    const md = '[附件图片: /tmp/cached-shot.png]\n\n![对比图](file:///tmp/uncached.png)'
    const html = renderMarkdown(md, {
      resolveLocalImage: (p: string) => (p === '/tmp/cached-shot.png' ? fakePng : null)
    })
    assert.ok(html.includes(`<img class="orca-md-img" src="${fakePng}"`))
    assert.ok(!html.includes('data-local-img-path="/tmp/cached-shot.png"'))
    assert.ok(html.includes('data-local-img-path="/tmp/uncached.png"'))
  })

  test('renders ::orca-visual directives, item:N chips, and conversation: chips without exposing raw braces or brackets', () => {
    const md = [
      '已闭环 [Bots Swarm v6：删去冗余 Home](item:20) 与 [动态区域](item:21)，详见 [历史讨论](conversation:d2b8b60e-d28a)。',
      '',
      '::orca-visual{file="v6-review-gallery.html" title="Bots Swarm v6 实机验收总览"}',
      '',
      '行内预览 ::orca-visual{file="chart.html" title="性能对比图"} 完成。'
    ].join('\n')

    const html = renderMarkdown(md)
    assert.ok(!html.includes('::orca-visual{'))
    assert.ok(!html.includes('(item:20)'))
    assert.ok(!html.includes('(conversation:'))
    assert.ok(html.includes('class="orca-md-item-chip"'))
    assert.ok(html.includes('#20'))
    assert.ok(html.includes('#21'))
    assert.ok(html.includes('class="orca-md-conv-chip"'))
    assert.ok(html.includes('class="orca-md-visual-chip"'))
    assert.ok(html.includes('Bots Swarm v6 实机验收总览'))
    assert.ok(html.includes('性能对比图'))
  })

  test('formatElapsedDuration formats seconds, minutes, and hours identically to Orca', () => {
    assert.equal(formatElapsedDuration(0), '0s')
    assert.equal(formatElapsedDuration(8400), '8s')
    assert.equal(formatElapsedDuration((14 * 60 + 11) * 1000), '14m 11s')
    assert.equal(formatElapsedDuration((65 * 60 + 4) * 1000), '1h 05m')
  })
})
