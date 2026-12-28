import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  extractJsonObjectString,
  fetchAvailableModels,
  LlmRequestError,
  OpenAiCompatibleClient,
  OutputValidationError,
  PromptOptimizerEngine,
  resolveChatCompletionsUrl,
  resolveModelsUrl,
  type LlmCompletionRequest,
  type LlmProvider
} from '../src/index.js'

const REPO_EXPERTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../experts'
)

function validPotetoOutput() {
  return {
    expert_id: 'poteto',
    diagnosis: {
      task_type: '代码排错',
      flaws_detected: ['仅描述表层现象未定位根因', '缺少实证验收标准']
    },
    optimized_prompt: '不要打补丁修复闪退。请定位根因并扫描全仓库同类隐患，修复后附上测试日志与复现验证。',
    modifications: [
      {
        principle_id: 'POTETO-05',
        principle_title: '修 Bug 禁止打补丁，必须根因彻底重理',
        change_summary: '加入禁止局部补丁、要求全仓库排查同类根因的约束',
        why: '避免临时代码被后续 Agent 当作仓库范式复制',
        source_ref: 'Lauren Tan (@poteto) X 工程原则分享'
      }
    ],
    clarification_questions: ['闪退发生时的平台、复现路径和崩溃堆栈是什么？'],
    next_step_prompt: '请故意构造一次同类异常输入，证明新增防线能够稳定拦截而非静默失败。',
    expert_addon: {
      module_type: 'reframe_vocabulary',
      data: [
        {
          plain_phrase: '闪退',
          pro_term: '未捕获异常 / 生命周期空指针或内存溢出崩溃',
          why_it_unlocks_better_ai: '触发 AI 排查异常边界、资源生命周期与全链路崩溃治理'
        }
      ]
    }
  }
}

function validLijigangOutput() {
  return {
    expert_id: 'lijigang',
    diagnosis: {
      task_type: '代码排错',
      flaws_detected: ['停留在表层故障描述', '缺少剥离现象直击本质的推理路径']
    },
    optimized_prompt: '先别急着修表面闪退。请按「还原触发链 → 剥离表象找核心矛盾 → 定位根因 → 给出可验证修复」四步拆解。',
    modifications: [
      {
        principle_id: 'LIJIGANG-06',
        principle_title: '追问「问题背后的真问题」',
        change_summary: '引导模型先识别闪退背后的系统性架构漏洞而非症状本身',
        why: '避免顺着狭窄现象局部止痛',
        source_ref: '李继刚 (@lijigang) X 推文（2026-10-05 Prompt 思考框架）'
      }
    ],
    clarification_questions: [],
    next_step_prompt: '用一句话总结这次闪退暴露出的最底层设计缺陷。',
    expert_addon: {
      module_type: 'lisp_blueprint',
      data: {
        lisp_prompt: '(defun 故障解剖师 () (list 剥离表象 直击根因))',
        usage_tip: '适合发给 Claude 系列模型进行结构化排错'
      }
    }
  }
}

describe('URL validation and JSON extraction', () => {
  it('normalizes OpenAI-compatible endpoints and blocks insecure public http', () => {
    expect(resolveChatCompletionsUrl('https://api.openai.com/v1').href).toBe(
      'https://api.openai.com/v1/chat/completions'
    )
    expect(resolveChatCompletionsUrl('http://127.0.0.1:11434/v1').href).toBe(
      'http://127.0.0.1:11434/v1/chat/completions'
    )
    expect(resolveChatCompletionsUrl('https://openrouter.ai/api/v1/chat/completions').href).toBe(
      'https://openrouter.ai/api/v1/chat/completions'
    )
    expect(resolveChatCompletionsUrl('https://api.openai-hk.com/v1/chat/completions').href).toBe(
      'https://api.openai-hk.com/v1/chat/completions'
    )
    expect(resolveModelsUrl('https://api.openai-hk.com/v1/chat/completions').href).toBe(
      'https://api.openai-hk.com/v1/models'
    )
    expect(resolveModelsUrl('https://api.openai-hk.com/v1').href).toBe(
      'https://api.openai-hk.com/v1/models'
    )
    expect(() => resolveChatCompletionsUrl('http://api.example.com/v1')).toThrowError(LlmRequestError)
    expect(() => resolveChatCompletionsUrl('https://user:pass@api.openai.com/v1')).toThrowError(
      LlmRequestError
    )
  })

  it('extracts JSON from markdown fences or surrounding text', () => {
    const fenced = '```json\n{"a": 1, "b": {"c": "}"}}\n```'
    expect(JSON.parse(extractJsonObjectString(fenced))).toEqual({ a: 1, b: { c: '}' } })
  })

  it('fetches available models from OpenAI-compatible /v1/models endpoint', async () => {
    const models = await fetchAvailableModels(
      { baseUrl: 'https://api.openai-hk.com/v1/chat/completions', apiKey: 'hk-test-key' },
      async (input, init) => {
        expect(String(input)).toBe('https://api.openai-hk.com/v1/models')
        const headers = init?.headers as Record<string, string>
        expect(headers.authorization).toBe('Bearer hk-test-key')
        return new Response(
          JSON.stringify({
            data: [
              { id: 'gpt-6.2-sol', owned_by: 'openai' },
              { id: 'claude-sonnet-5-6', owned_by: 'anthropic' },
              { id: 'gpt-6.2-sol', owned_by: 'openai' }
            ]
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
    )

    expect(models).toEqual([
      { id: 'claude-sonnet-5-6', ownedBy: 'anthropic' },
      { id: 'gpt-6.2-sol', ownedBy: 'openai' }
    ])
  })

  it('falls back to max_completion_tokens when provider rejects max_tokens', async () => {
    let calls = 0
    const client = new OpenAiCompatibleClient(
      { baseUrl: 'https://api.openai-hk.com/v1', apiKey: 'hk-test', model: 'gpt-6.2-sol' },
      async (_url, init) => {
        calls += 1
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>
        if (calls === 1) {
          expect(body.max_tokens).toBe(512)
          return new Response(
            JSON.stringify({ error: { message: 'Unsupported parameter: use max_completion_tokens' } }),
            { status: 400, headers: { 'content-type': 'application/json' } }
          )
        }
        expect(body.max_completion_tokens).toBe(512)
        expect(body.max_tokens).toBeUndefined()
        return new Response(
          JSON.stringify({
            model: 'gpt-6.2-sol',
            choices: [{ message: { content: '{"ok":true}' } }]
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
    )

    const res = await client.complete({
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 0.4,
      maxTokens: 512
    })
    expect(calls).toBe(2)
    expect(res.model).toBe('gpt-6.2-sol')
  })
})

describe('PromptOptimizerEngine', () => {
  it('rejects fabricated principle_id and succeeds after corrective retry', async () => {
    const engine = await PromptOptimizerEngine.fromDirectory(REPO_EXPERTS_DIR)
    let calls = 0
    const provider: LlmProvider = {
      async complete(req: LlmCompletionRequest) {
        calls += 1
        if (calls === 1) {
          const fabricated = validPotetoOutput()
          fabricated.modifications[0]!.principle_id = 'POTETO-99'
          return { content: JSON.stringify(fabricated), model: 'mock-model' }
        }
        expect(req.messages.at(-1)?.content).toContain('POTETO-99')
        return { content: JSON.stringify(validPotetoOutput()), model: 'mock-model' }
      }
    }

    const result = await engine.optimize(
      { expertId: 'poteto', userInput: '帮我优化一下闪退' },
      { provider }
    )
    expect(calls).toBe(2)
    expect(result.retried).toBe(true)
    expect(result.output.expert_id).toBe('poteto')
    expect(result.output.modifications[0]?.principle_id).toBe('POTETO-05')
  })

  it('throws OutputValidationError when cross-expert addon or principle_id fails repeatedly', async () => {
    const engine = await PromptOptimizerEngine.fromDirectory(REPO_EXPERTS_DIR)
    const badProvider: LlmProvider = {
      async complete() {
        const wrong = validPotetoOutput()
        wrong.expert_addon.module_type = 'lisp_blueprint'
        return { content: JSON.stringify(wrong), model: 'mock-model' }
      }
    }

    await expect(
      engine.optimize({ expertId: 'poteto', userInput: '帮我优化一下闪退' }, { provider: badProvider })
    ).rejects.toThrowError(OutputValidationError)
  })

  it('compares multiple experts independently on the same input', async () => {
    const engine = await PromptOptimizerEngine.fromDirectory(REPO_EXPERTS_DIR)
    const provider: LlmProvider = {
      async complete(req: LlmCompletionRequest) {
        const sys = req.messages[0]!.content
        if (sys.includes('POTETO-01')) {
          return { content: JSON.stringify(validPotetoOutput()), model: 'mock-model' }
        }
        return { content: JSON.stringify(validLijigangOutput()), model: 'mock-model' }
      }
    }

    const results = await engine.compare(
      ['poteto', 'lijigang'],
      { userInput: '帮我优化一下闪退' },
      { provider }
    )

    expect(results).toHaveLength(2)
    expect(results[0]?.ok).toBe(true)
    expect(results[0]?.result?.output.expert_addon.module_type).toBe('reframe_vocabulary')
    expect(results[1]?.ok).toBe(true)
    expect(results[1]?.result?.output.expert_addon.module_type).toBe('lisp_blueprint')
  })
})
