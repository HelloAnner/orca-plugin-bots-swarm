// Opt-in Demo bundle showcasing a realistic 12-Bot multi-host swarm (1001 / 1002 / 1003)
// so the user can see how effortlessly dozens of tiny Orca avatar tokens scale on one canvas.

export function buildDemoBundle() {
  const now = Date.now()
  const makeIdleBot = (id, name, host, env, avatar, specialty, minsAgo, opts = {}) => ({
    key: `bot:${env}:${id}`,
    id,
    name,
    host,
    environment: env,
    isLocal: env === 'local',
    agent: opts.agent || 'antigravity',
    paused: Boolean(opts.paused),
    avatar,
    avatarKey: avatar,
    avatarDataUri: null,
    specialty,
    soulPreview: `# ${name}\n\n${specialty}`,
    worktreeId: `folder:${id}`,
    path: null,
    domain: host,
    glow: opts.glow || 'idle',
    statusKind: opts.statusKind || 'idle',
    statusLabel: opts.statusLabel || '空闲',
    activeChatCount: opts.activeChatCount || 0,
    totalChatCount: opts.totalChatCount || 2,
    needsYouCount: opts.needsYouCount || 0,
    waitingCount: opts.waitingCount || 0,
    openItemCount: opts.openItemCount || 0,
    activeWorkerCount: (opts.workers || []).filter((w) => w.isActive).length,
    settledWorkerCount: opts.settledWorkerCount || 0,
    subagentCount: (opts.workers || []).reduce((acc, w) => acc + (w.subagents || []).length, 0),
    lastActivityAt: now - minsAgo * 60 * 1000,
    latestSnippet: opts.latestSnippet || specialty,
    chats: opts.chats || [
      {
        id: `demo-chat-${id}`,
        title: 'Home',
        home: true,
        closed: false,
        lastActivityAt: now - minsAgo * 60 * 1000,
        lastAsked: `查看 ${name} 当前状态`,
        lastSaid: opts.latestSnippet || specialty,
        state: opts.statusKind === 'working' ? 'working' : 'done',
        needsYouCount: opts.needsYouCount || 0
      }
    ],
    items: opts.items || [],
    workers: opts.workers || [],
    directSubagents: []
  })

  const bots = [
    makeIdleBot('bt', 'breakthrough', '1001', 'local', 'mascot:A1', '个人战略与长期突破参谋', 12, {
      totalChatCount: 4,
      settledWorkerCount: 1,
      latestSnippet: '已梳理本周三项关键目标。'
    }),
    makeIdleBot('wufan-dev', '新悟帆开发', '1002', '1002', 'mascot:L2', 'fx-agent 核心运行时架构设计与代码实现', 0.4, {
      glow: 'needs-you',
      statusKind: 'needs-you',
      statusLabel: '待确认 1',
      activeChatCount: 1,
      needsYouCount: 1,
      openItemCount: 2,
      settledWorkerCount: 3,
      latestSnippet: 'node-local skills 目录适配完成，等待确认合并策略。',
      chats: [
        {
          id: 'demo-chat-dev-1',
          title: 'Home',
          home: true,
          closed: false,
          lastActivityAt: now - 24 * 1000,
          lastAsked: '为 node-local 适配默认 skills 目录并送审',
          lastSaid: '已完成适配与 64 条单测，并提交给新悟帆 reviewer 双盲复审。',
          state: 'working',
          needsYouCount: 1
        },
        {
          id: 'demo-chat-dev-2',
          title: 'Runtime Skill 目录设计',
          home: false,
          closed: false,
          lastActivityAt: now - 180 * 1000,
          lastAsked: '对比隔离目录策略',
          lastSaid: '建议使用 <rootDir>/skills 同级管理。',
          state: 'done',
          needsYouCount: 0
        }
      ],
      items: [
        {
          uid: 'demo-item-11',
          number: 11,
          title: 'node-local 默认本地 Skill 目录合并策略',
          status: 'needs-you',
          doneMeans: '确认合并分支与推送时机',
          commentText: '独立双盲复审已通过（0 P0 / 0 P1），64 条单元测试与构建检查全绿。',
          questionText: '当前改动位于 feat/runtime-skill-integration，下一步希望如何推进？',
          questionOptions: [
            { label: '立即合入 dev 并推送远端 (Recommended)', value: '立即合入 dev 并推送远端', recommended: true },
            { label: '先提 Draft PR 待明天人工终审', value: '先提 Draft PR 待明天人工终审', recommended: false },
            { label: '暂留本地分支，继续补集成测试', value: '暂留本地分支，继续补集成测试', recommended: false }
          ],
          waitText: null,
          updatedAt: now - 20 * 1000,
          chatId: 'demo-chat-dev-1',
          assigneeName: '新悟帆开发',
          dispatchRefs: ['ctx_demo_dev_1']
        }
      ],
      workers: [
        {
          id: 'worker:1002:ctx_demo_dev_1',
          botKey: 'bot:1002:wufan-dev',
          chatId: 'demo-chat-dev-2',
          host: '1002',
          environment: '1002',
          dispatchId: 'ctx_demo_dev_1',
          taskId: 'task_demo_1',
          runId: 'run_demo_dev',
          runObjective: '为 node-local 适配默认 <rootDir>/skills 目录并补齐回归测试',
          title: 'skills-adapter',
          agent: 'antigravity',
          model: 'gemini-4-neon',
          branch: 'feat/runtime-skill-integration',
          workspaceId: 'ws:demo-fx',
          workspacePath: '/workspaces/fx-agent/fx-agent-skill-design',
          terminalId: 'term_demo_1',
          paneKey: null,
          orcaSessionId: 'demo-sess-w1',
          parentPaneKey: null,
          state: 'working',
          liveness: 'live',
          isActive: true,
          note: 'Running conformance tests',
          lastSummary: 'NodeLocalBundle updated with 14 passing tests.',
          updatedAt: now - 10 * 1000,
          subagents: [
            {
              id: 'sub:demo:1',
              parentWorkerId: 'worker:1002:ctx_demo_dev_1',
              parentBotKey: 'bot:1002:wufan-dev',
              parentSessionId: 'demo-sess-w1',
              role: 'Contract Verifier',
              typeName: 'research',
              model: 'gemini-4-neon',
              status: 'working',
              source: 'agy-transcript',
              host: '1002',
              startedAt: now - 40 * 1000,
              updatedAt: now - 8 * 1000,
              promptExcerpt: '验证 SkillPathGuard 边界安全行为',
              recentTool: 'invoke_subagent',
              conversationId: 'conv-demo-1'
            }
          ]
        }
      ]
    }),
    makeIdleBot('wufan-rev', '新悟帆 reviewer', '1002', '1002', 'mascot:E1', '双盲对抗独立代码审查专家', 0.1, {
      glow: 'conversing',
      statusKind: 'working',
      statusLabel: '运行中 · 2',
      activeChatCount: 1,
      settledWorkerCount: 2,
      latestSnippet: '正在并行运行 2 个对抗审计 Worker…',
      workers: [
        {
          id: 'worker:1002:ctx_demo_rev_1',
          botKey: 'bot:1002:wufan-rev',
          chatId: 'demo-chat-wufan-rev',
          host: '1002',
          environment: '1002',
          dispatchId: 'ctx_demo_rev_1',
          taskId: 'task_rev_1',
          runId: 'run_demo_rev',
          runObjective: '独立对抗复审：合规性与边界安全',
          title: 'auditor-1',
          agent: 'antigravity',
          model: 'gemini-4-neon',
          branch: 'feat/runtime-skill-integration',
          workspaceId: 'ws:demo-fx',
          workspacePath: '/workspaces/fx-agent/fx-agent-skill-design',
          terminalId: 'term_demo_rev1',
          paneKey: null,
          orcaSessionId: 'demo-sess-r1',
          parentPaneKey: null,
          state: 'working',
          liveness: 'live',
          isActive: true,
          note: 'Auditing path boundaries',
          lastSummary: null,
          updatedAt: now - 4 * 1000,
          subagents: [
            {
              id: 'sub:demo:3',
              parentWorkerId: 'worker:1002:ctx_demo_rev_1',
              parentBotKey: 'bot:1002:wufan-rev',
              parentSessionId: 'demo-sess-r1',
              role: 'Security Probe',
              typeName: 'research',
              model: 'gemini-4-neon',
              status: 'working',
              source: 'agy-transcript',
              host: '1002',
              startedAt: now - 20 * 1000,
              updatedAt: now - 4 * 1000,
              promptExcerpt: '审计根目录逃逸防护实现',
              recentTool: 'invoke_subagent',
              conversationId: 'conv-demo-3'
            }
          ]
        },
        {
          id: 'worker:1002:ctx_demo_rev_2',
          botKey: 'bot:1002:wufan-rev',
          chatId: 'demo-chat-wufan-rev',
          host: '1002',
          environment: '1002',
          dispatchId: 'ctx_demo_rev_2',
          taskId: 'task_rev_2',
          runId: 'run_demo_rev',
          runObjective: '反过度设计与 API 精简审查',
          title: 'auditor-2',
          agent: 'codex',
          model: 'gpt-6.2-astra',
          branch: 'feat/runtime-skill-integration',
          workspaceId: 'ws:demo-fx',
          workspacePath: '/workspaces/fx-agent/fx-agent-skill-design',
          terminalId: 'term_demo_rev2',
          paneKey: null,
          orcaSessionId: 'demo-sess-r2',
          parentPaneKey: null,
          state: 'working',
          liveness: 'live',
          isActive: true,
          note: 'Auditing API bloat',
          lastSummary: null,
          updatedAt: now - 6 * 1000,
          subagents: []
        }
      ]
    }),
    makeIdleBot('multi-agent', '多智能体设计', '1002', '1002', 'mascot:K2', '多智能体系统架构调研与 PDF 沉淀', 0.2, {
      glow: 'conversing',
      statusKind: 'working',
      statusLabel: '对话中',
      activeChatCount: 1,
      workers: [
        {
          id: 'worker:1002:ctx_demo_swarm',
          botKey: 'bot:1002:multi-agent',
          chatId: 'demo-chat-multi-agent',
          host: '1002',
          environment: '1002',
          dispatchId: 'ctx_demo_swarm',
          taskId: 'task_demo_swarm',
          runId: 'run_demo_swarm',
          runObjective: '构建 orca-plugin-bots-swarm 插件',
          title: 'bots-swarm',
          agent: 'antigravity',
          model: 'gemini-4-neon',
          branch: 'Anner/bots-swarm-builder',
          workspaceId: 'ws:demo-swarm',
          workspacePath: '/workspaces/orca-plugin-bots-swarm/bots-swarm-builder',
          terminalId: 'term_demo_swarm',
          paneKey: null,
          orcaSessionId: 'demo-sess-swarm',
          parentPaneKey: null,
          state: 'working',
          liveness: 'live',
          isActive: true,
          note: 'Polishing Orca-native avatar tokens',
          lastSummary: null,
          updatedAt: now - 2 * 1000,
          subagents: []
        }
      ]
    }),
    makeIdleBot('moot', 'Moot', '1002', '1002', 'mascot:N1', 'Moot 协作画布研发与分支跟踪', 26, {
      settledWorkerCount: 2
    }),
    makeIdleBot('next-pos', 'next position', '1002', '1002', 'mascot:O1', 'FDE 机会筛选与简历持续打磨', 55),
    makeIdleBot('insight', 'fanruan insight', '1002', '1002', 'mascot:B2', '组织演变与个人职业路径洞察', 90),
    makeIdleBot('chat-1002', '1002 随便聊聊', '1002', '1002', 'mascot:C1', '日常多模态数据分析与临时调度', 18, {
      totalChatCount: 6,
      chats: [
        { id: 'demo-chat-1002-home', title: 'Home', home: true, closed: false, lastActivityAt: now - 600_000, lastAsked: null, lastSaid: null, state: 'idle', needsYouCount: 0 },
        { id: 'demo-chat-1002-design', title: 'Orca Bot Visualization Plugin Design', home: false, closed: false, lastActivityAt: now - 20_000, lastAsked: 'v4 交互升级', lastSaid: '已启动开发 Worker', state: 'working', needsYouCount: 0 },
        { id: 'demo-chat-1002-echo', title: '解释 Echo 和 Delta 含义', home: false, closed: false, lastActivityAt: now - 1_200_000, lastAsked: null, lastSaid: null, state: 'done', needsYouCount: 0 },
        { id: 'demo-chat-1002-self', title: '探讨成为更好的自己上瘾', home: false, closed: false, lastActivityAt: now - 2_400_000, lastAsked: null, lastSaid: null, state: 'done', needsYouCount: 0 },
        { id: 'demo-chat-1002-old', title: '周报数据底稿整理', home: false, closed: false, lastActivityAt: now - 5_400_000, lastAsked: null, lastSaid: null, state: 'done', needsYouCount: 0 },
        { id: 'demo-chat-1002-archive', title: 'Q4 指标口径核对', home: false, closed: false, lastActivityAt: now - 8_400_000, lastAsked: null, lastSaid: null, state: 'done', needsYouCount: 0 }
      ]
    }),
    makeIdleBot('fy', 'FY', '1002', '1002', 'mascot:D2', '个人专项辅助（已暂停）', 240, {
      paused: true,
      glow: 'paused',
      statusKind: 'paused',
      statusLabel: '已暂停'
    }),
    makeIdleBot('blog', 'blog', '1003', '1003', 'mascot:F1', '技术博客选题整理与发布', 38, {
      glow: 'waiting',
      statusKind: 'waiting',
      statusLabel: '等待外部 1',
      waitingCount: 1,
      openItemCount: 1
    }),
    makeIdleBot('motion', 'motion', '1003', '1003', 'mascot:G2', '自媒体选题策划与视频剪辑输出', 110),
    makeIdleBot('social', 'personal social', '1003', '1003', 'mascot:H1', '个人生活与社会关系备忘助手', 190)
  ]

  const collabEdges = [
    {
      id: 'live:bot:1002:wufan-dev->bot:1002:wufan-rev',
      source: 'bot:1002:wufan-dev',
      target: 'bot:1002:wufan-rev',
      relation: 'review',
      label: '独立双盲复审',
      active: true,
      callPhase: 'calling',
      unhandledCount: 1,
      messageCount: 3,
      latestAt: now - 12 * 1000,
      messages: [
        {
          id: 'msg_demo_1',
          type: 'question',
          from: 'orca_session_id:demo-chat-dev-1',
          to: 'bot:新悟帆 reviewer',
          fromLabel: '新悟帆开发',
          toLabel: '新悟帆 reviewer',
          subject: '独立审查：node-local 默认本地 Skill 目录适配',
          bodyPreview: '请对 fx-agent 当前隔离 worktree 中新增改动做完全独立的代码审查。',
          handled: false,
          timestamp: now - 12 * 1000,
          dispatchId: 'ctx_demo_rev_1',
          taskId: 'task_rev_1'
        }
      ]
    },
    {
      id: 'live:bot:1002:multi-agent->bot:1003:blog',
      source: 'bot:1002:multi-agent',
      target: 'bot:1003:blog',
      relation: 'handoff',
      label: '调研终稿同步',
      active: true,
      callPhase: 'replied',
      unhandledCount: 0,
      messageCount: 1,
      latestAt: now - 140 * 1000,
      messages: [
        {
          id: 'msg_demo_2',
          type: 'handoff',
          from: 'orca_session_id:demo-chat-multi-agent',
          to: 'bot:blog',
          fromLabel: '多智能体设计',
          toLabel: 'blog',
          subject: '多智能体架构分析终稿同步',
          bodyPreview: '核心对比数据已归档，可直接提炼为公开博客文章。',
          handled: true,
          timestamp: now - 140 * 1000,
          dispatchId: null,
          taskId: null
        }
      ]
    }
  ]

  const layout = {
    version: 1,
    updatedAt: now,
    // Leave positions empty so demo automatically uses the strict grid + auto-zone engine!
    positions: {},
    manualEdges: [
      {
        id: 'manual:demo-1',
        source: 'bot:1002:wufan-dev',
        target: 'bot:1002:wufan-rev',
        relation: 'review',
        label: '独立代码复审',
        description: '当「新悟帆开发」完成代码实现并通过单测后，自动调用「新悟帆 reviewer」做独立双盲复审并返回 P0/P1/P2 结论。',
        style: 'orthogonal',
        animated: false,
        createdAt: now - 3600 * 1000,
        synced: true,
        syncedAt: now - 1800 * 1000,
        syncStatus: 'synced',
        lastSyncSummary: '已向 新悟帆开发 与 新悟帆 reviewer 双方发送建联通知'
      },
      {
        id: 'manual:demo-2',
        source: 'bot:local:bt',
        target: 'bot:1002:wufan-dev',
        relation: 'dispatch',
        label: '目标拆解派发',
        description: '当主人明确里程碑优先级后，由 breakthrough 派发研发任务至「新悟帆开发」落地实现。',
        style: 'orthogonal',
        animated: false,
        createdAt: now - 7200 * 1000,
        synced: true,
        syncedAt: now - 5400 * 1000,
        syncStatus: 'synced',
        lastSyncSummary: '已向 breakthrough 与 新悟帆开发 双方发送建联通知'
      },
      {
        id: 'manual:demo-3',
        source: 'bot:1002:multi-agent',
        target: 'bot:1003:blog',
        relation: 'handoff',
        label: '调研沉淀 → 博客',
        description: '当「多智能体设计」完成深度调研并归档后，交接给「blog」提炼为对外技术博客。',
        style: 'orthogonal',
        animated: false,
        createdAt: now - 5400 * 1000,
        synced: true,
        syncedAt: now - 2400 * 1000,
        syncStatus: 'synced',
        lastSyncSummary: '已向 多智能体设计 与 blog 双方发送建联通知'
      },
      {
        id: 'manual:demo-4',
        source: 'bot:1003:blog',
        target: 'bot:1003:motion',
        relation: 'handoff',
        label: '长文转视频选题',
        description: '精选博客文章后，同步给「motion」制作短视频脚本与剪辑成片。',
        style: 'orthogonal',
        animated: false,
        createdAt: now - 4200 * 1000,
        synced: true,
        syncedAt: now - 2000 * 1000,
        syncStatus: 'synced',
        lastSyncSummary: '已向 blog 与 motion 双方发送建联通知'
      }
    ],
    groups: [],
    nodeDomains: {},
    nodeColors: {},
    nodeAvatars: {},
    expandedHistoryBots: [],
    expandedChatsBots: [],
    hiddenChatIds: []
  }

  const demoChatHistories = {
    'demo-chat-dev-1': {
      ok: true,
      chatId: 'demo-chat-dev-1',
      agent: 'antigravity',
      turnState: 'done',
      entries: [
        {
          kind: 'message',
          role: 'user',
          text: '请为 `node-local` 适配默认的 `<rootDir>/skills/` 目录，并找 reviewer 做一轮独立代码复审。'
        },
        { kind: 'tool', name: 'orca orchestration worker-start', state: 'completed' },
        { kind: 'tool', name: 'orca orchestration send --to "bot:新悟帆 reviewer"', state: 'completed' },
        {
          kind: 'message',
          role: 'assistant',
          text: '已完成 `node-local` 默认 `<rootDir>/skills/` 目录适配，主要改动包括：\n\n### 核心改动\n- **`NodeLocalBundle.ts`**：初始化 `skills/` 目录并与 `runs/`、`artifacts/` 同级管理\n- **`SkillPathGuard.ts`**：补齐符号链接与越界路径校验\n- **单元测试**：新增 14 条边界与回归用例，全部通过（64/64）\n\n已发送给 **新悟帆 reviewer** 做双盲复审，当前等待你拍板下一步合并策略。'
        }
      ]
    }
  }

  return {
    snapshot: {
      generatedAt: now,
      localHost: '1001',
      environments: [
        { name: '1001', id: 'local', isLocal: true, reachable: true, botCount: 1, activeWorkerCount: 0 },
        { name: '1002', id: 'env-1002', isLocal: false, reachable: true, botCount: 8, activeWorkerCount: 4 },
        { name: '1003', id: 'env-1003', isLocal: false, reachable: true, botCount: 3, activeWorkerCount: 0 }
      ],
      bots,
      orphanWorkers: [],
      collabEdges,
      metrics: {
        totalBots: bots.length,
        conversingBots: 2,
        needsYouBots: 1,
        activeWorkers: 4,
        totalWorkers: 4,
        activeSubagents: 2,
        totalSubagents: 2,
        activeCollabEdges: 2,
        totalEnvironments: 3
      },
      warnings: []
    },
    layout,
    demoChatHistories
  }
}
