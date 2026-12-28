import { defineCheck } from 'orca/testing'

export default defineCheck({
  fresh: {},
  configured: {
    settings: {
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-6.2-sol',
      targetModel: 'Claude Code'
    }
  },
  withGeneratedResults: {
    settings: {
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-6.2-sol',
      targetModel: 'Claude Code'
    },
    storage: {
      'optimizer.history.v1': [
        {
          runId: 'check-poteto',
          createdAt: 1735390000000,
          userInput: '帮我优化一下闪退',
          targetModel: 'Claude Code',
          expert: {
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
          output: {
            expert_id: 'poteto',
            diagnosis: { task_type: '代码排错', flaws_detected: ['缺少根因定位要求'] },
            optimized_prompt: '禁止打补丁修复闪退。请定位根因并扫描全仓库同类隐患，给出测试与复现实证。',
            modifications: [
              {
                principle_id: 'POTETO-05',
                principle_title: '修 Bug 禁止打补丁，必须根因彻底重理',
                change_summary: '加入全仓库扫描要求',
                why: '防止临时代码被复制',
                source_ref: 'Lauren Tan (@poteto)'
              }
            ],
            clarification_questions: [],
            next_step_prompt: '请故意复现同类错误验证拦截有效。',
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
          },
          model: 'gpt-6.2-sol',
          latencyMs: 1200,
          retried: false,
          contextSummary: [],
          maskedSecretsCount: 0
        }
      ]
    }
  }
})
