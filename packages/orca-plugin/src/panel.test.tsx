import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import type { BootstrapStateDto, OptimizationRunDto } from './protocol'

const LONG_POTETO_PROMPT = [
  '先查看现有界面和组件代码，用两句话复述右侧面板的内容层级与改版目标；若无法判断「其他内容」指什么，先问我再改。',
  '只改右侧面板。按从上到下的顺序组织：可选的优化提示词列表 → 当前选中提示词的正文 → 其余辅助信息与操作。',
  '用留白、字号和字重建立层级，减少重复边框、底色和容器嵌套。选中态清楚但不抢正文焦点，优先复用项目现有组件与设计令牌。',
  '长路径校验：https://api.openai-hk.com/v1/chat/completions?super_long_query_parameter=1234567890abcdefghijklmnopqrstuvwxyz_verify_wrap_no_overflow',
  '交付同一视口下的改前/改后截图，并验证切换选项后正文同步更新、长正文不横向溢出。'
].join('\n')

function makeMockBootstrap(history: OptimizationRunDto[] = []): BootstrapStateDto {
  return {
    expertsDir: 'D:/mock/experts',
    experts: [
      {
        id: 'poteto',
        displayName: '破局许愿派 · 土豆姐',
        expertName: 'Lauren Tan (土豆姐)',
        handle: '@poteto',
        roleBackground: 'React Compiler 核心作者',
        tagline: '把模糊大白话变成带实证验收的精悍指令',
        styleTags: ['短小精悍', '根因重构'],
        whenToUse: ['修 Bug 总是打补丁时'],
        addonModule: 'reframe_vocabulary',
        addonTitle: '专业术语升维对照（/reframe）',
        principleCount: 8,
        version: '1.0.0'
      },
      {
        id: 'lijigang',
        displayName: '极简思辨派 · 李继刚',
        expertName: '李继刚',
        handle: '@lijigang',
        roleBackground: 'Lisp 伪代码提示词作者',
        tagline: '结构化逻辑流激发本质洞察',
        styleTags: ['Lisp 伪代码', '本质洞察'],
        whenToUse: ['深度拆解问题背后的真问题时'],
        addonModule: 'lisp_blueprint',
        addonTitle: '经典 Lisp 伪代码精炼版',
        principleCount: 7,
        version: '1.0.0'
      }
    ],
    diagnostics: [],
    config: {
      baseUrl: 'https://api.openai-hk.com/v1',
      model: 'gpt-6.2-sol',
      targetModel: 'Claude Code',
      expertsDir: '',
      hasApiKey: true,
      apiKeySource: 'secrets',
      secretsSupported: true,
      configured: true
    },
    modelCatalog: {
      models: [
        { id: 'gpt-6.2-sol', label: 'gpt-6.2-sol（推荐主力 · 平台可用）', source: 'remote' },
        { id: 'claude-sonnet-5-6', label: 'claude-sonnet-5-6（推荐 · 平台可用）', source: 'remote' }
      ],
      remoteCount: 2,
      fetchedAt: Date.now()
    },
    workspace: {
      workspaceId: 'ws-1',
      displayName: 'prompt-optimizer',
      branch: 'main',
      path: 'D:/mock/repo',
      targets: [
        {
          id: 'terminal:term-1',
          kind: 'terminal',
          terminalId: 'term-1',
          label: 'claude · Main [终端 · waiting]',
          agent: 'claude',
          state: 'waiting'
        }
      ]
    },
    history
  }
}

function makeMockRun(expertId: 'poteto' | 'lijigang'): OptimizationRunDto {
  const boot = makeMockBootstrap()
  const expert = boot.experts.find((e) => e.id === expertId)!
  return {
    runId: `run-${expertId}`,
    createdAt: Date.now(),
    userInput: '帮我优化一下闪退',
    targetModel: 'Claude Code',
    expert,
    output:
      expertId === 'poteto'
        ? {
            expert_id: 'poteto',
            diagnosis: { task_type: '代码排错', flaws_detected: ['未定位根因', '无实证验收'] },
            optimized_prompt: LONG_POTETO_PROMPT,
            modifications: [
              {
                principle_id: 'POTETO-05',
                principle_title: '修 Bug 禁止打补丁，必须根因彻底重理',
                change_summary: '增加全仓库同类隐患扫描要求',
                why: '防止临时代码污染仓库范式',
                source_ref: 'Lauren Tan (@poteto)'
              }
            ],
            clarification_questions: ['崩溃堆栈是什么？'],
            next_step_prompt: '请故意复现一次同类错误验证防线。',
            expert_addon: {
              module_type: 'reframe_vocabulary',
              data: [
                {
                  plain_phrase: '闪退',
                  pro_term: '未捕获异常 / 内存溢出崩溃',
                  why_it_unlocks_better_ai: '触发全链路异常与生命周期排查'
                }
              ]
            }
          }
        : {
            expert_id: 'lijigang',
            diagnosis: { task_type: '代码排错', flaws_detected: ['停留在表层故障'] },
            optimized_prompt: '先追问闪退背后的架构真问题，再按四步逻辑流定位根因。',
            modifications: [
              {
                principle_id: 'LIJIGANG-06',
                principle_title: '追问「问题背后的真问题」',
                change_summary: '加入元问题审视步骤',
                why: '跳出局部止痛',
                source_ref: '李继刚 (@lijigang)'
              }
            ],
            clarification_questions: [],
            next_step_prompt: '用一句话指出最底层设计缺陷。',
            expert_addon: {
              module_type: 'lisp_blueprint',
              data: {
                lisp_prompt: '(defun 排错 () (list 剥离表象 定位根因))',
                usage_tip: '适合发给 Claude 模型'
              }
            }
          },
    model: 'gpt-6.2-sol',
    latencyMs: 320,
    retried: false,
    contextSummary: ['Git Diff (120 B)'],
    maskedSecretsCount: 0
  }
}

test('optimizes prompt, keeps auxiliary details collapsible, and sends without auto-enter by default', async () => {
  const sentCalls: Array<{ targetId: string; kind: string; terminalId?: string; text: string; enter: boolean }> = []
  let activeModel = 'gpt-6.2-sol'
  const host = mockHost({
    requests: {
      'optimizer.bootstrap': () => makeMockBootstrap(),
      'optimizer.setModel': ({ model }) => {
        activeModel = model
        return { ...makeMockBootstrap().config, model }
      },
      'optimizer.run': ({ expertId }) => makeMockRun(expertId as 'poteto' | 'lijigang'),
      'optimizer.sendToAgent': (input) => {
        sentCalls.push(input)
        return { accepted: true, kind: input.kind, targetId: input.targetId, enter: input.enter }
      }
    }
  })

  const view = await mount(panel, { host })
  assert.ok(view.find({ text: /破局许愿派/ }))
  assert.ok(view.find({ text: /极简思辨派/ }))

  await view.select({ label: '当前执行模型' }, 'claude-sonnet-5-6')
  assert.equal(activeModel, 'claude-sonnet-5-6')

  await view.type({ label: '输入原始需求或草稿提示词' }, '帮我优化一下闪退')
  await view.press({ text: /用「Lauren Tan/ })

  const codeView = view.find({ type: 'CodeView', label: '当前选中提示词正文' })
  assert.ok(codeView, 'expected main prompt body CodeView')
  assert.equal(codeView.props.wrap, true, 'long prompt body must wrap to prevent horizontal overflow')
  assert.equal(codeView.props.maxHeight, 'none', 'long prompt body must allow complete reading')

  await view.press({ text: '填入 Agent 输入框' })
  assert.equal(sentCalls.length, 1)
  assert.equal(sentCalls[0]?.enter, false)
  assert.equal(sentCalls[0]?.terminalId, 'term-1')

  await view.toggle({ label: /专家法则溯源/ })
  assert.ok(view.find({ text: /POTETO-05/ }))

  await view.toggle({ label: /专业术语升维对照/ })
  assert.ok(view.find({ text: /reframe_vocabulary/ }))

  // Input box remains directly visible for submitting a second new requirement (no hidden collapsible)
  assert.ok(view.find({ label: '输入原始需求或草稿提示词' }))
  assert.equal(view.find({ label: '修改需求 / 重新生成' }), null)
  await view.press({ text: '清空' })
  assert.equal(view.valueOf({ label: '输入原始需求或草稿提示词' }), '')
  await view.type({ label: '输入原始需求或草稿提示词' }, '第二个全新需求')
  assert.equal(view.valueOf({ label: '输入原始需求或草稿提示词' }), '第二个全新需求')

  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('switching expert in top list synchronously updates displayed prompt body without overflow', async () => {
  const potetoRun = makeMockRun('poteto')
  const lijigangRun = makeMockRun('lijigang')
  const boot = makeMockBootstrap([potetoRun, lijigangRun])
  boot.experts = [boot.experts[1]!, boot.experts[0]!]

  const host = mockHost({
    requests: {
      'optimizer.bootstrap': () => boot
    }
  })

  const view = await mount(panel, { host })

  const initialBody = view.find({ type: 'CodeView', label: '当前选中提示词正文' })
  assert.ok(initialBody)
  assert.equal(initialBody.props.code, lijigangRun.output.optimized_prompt)
  assert.equal(initialBody.props.wrap, true)

  await view.press({ label: /破局许愿派 · 土豆姐/ })
  const potetoBody = view.find({ type: 'CodeView', label: '当前选中提示词正文' })
  assert.ok(potetoBody)
  assert.equal(potetoBody.props.code, LONG_POTETO_PROMPT)
  assert.equal(potetoBody.props.wrap, true)
  assert.equal(potetoBody.props.maxHeight, 'none')
  assert.equal(view.persisted.plugin.selectedExpertId, 'poteto')

  await view.press({ label: /极简思辨派 · 李继刚/ })
  const backToLijigang = view.find({ type: 'CodeView', label: '当前选中提示词正文' })
  assert.ok(backToLijigang)
  assert.equal(backToLijigang.props.code, lijigangRun.output.optimized_prompt)
  assert.equal(view.persisted.plugin.selectedExpertId, 'lijigang')

  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('requires two-step confirmation before sending directly to native Orca chat session', async () => {
  const sentCalls: Array<{ targetId: string; kind: string; sessionId?: string; text: string }> = []
  const potetoRun = makeMockRun('poteto')
  const boot = makeMockBootstrap([potetoRun])
  boot.workspace.targets = [
    {
      id: 'chat:sess-123',
      kind: 'chat',
      sessionId: 'sess-123',
      label: 'antigravity · 当前对话 [对话]',
      agent: 'antigravity',
      state: 'waiting'
    }
  ]

  const host = mockHost({
    requests: {
      'optimizer.bootstrap': () => boot,
      'optimizer.sendToAgent': (input) => {
        sentCalls.push(input)
        return { accepted: true, kind: input.kind, targetId: input.targetId, enter: true }
      }
    }
  })

  const view = await mount(panel, { host })
  assert.ok(view.find({ text: '发送到当前对话' }))

  // First click enters confirmation state without sending
  await view.press({ text: '发送到当前对话' })
  assert.equal(sentCalls.length, 0)
  assert.ok(view.find({ text: '确认发送到对话' }))
  assert.ok(view.find({ text: '取消' }))

  // Cancel returns to initial state without sending
  await view.press({ text: '取消' })
  assert.equal(sentCalls.length, 0)
  assert.ok(view.find({ text: '发送到当前对话' }))

  // Two-step confirm sends to chat session
  await view.press({ text: '发送到当前对话' })
  await view.press({ text: '确认发送到对话' })
  assert.equal(sentCalls.length, 1)
  assert.equal(sentCalls[0]?.kind, 'chat')
  assert.equal(sentCalls[0]?.sessionId, 'sess-123')
  assert.equal(sentCalls[0]?.text, LONG_POTETO_PROMPT)

  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})
