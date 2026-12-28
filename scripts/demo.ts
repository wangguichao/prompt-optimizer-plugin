import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  PromptOptimizerEngine,
  type LlmCompletionRequest,
  type LlmProvider
} from '../packages/core/src/index.js'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const expertsDir = path.join(rootDir, 'experts')
const sampleInput = process.argv[2]?.trim() || '帮我优化一下闪退'

const demoProvider: LlmProvider = {
  async complete(request: LlmCompletionRequest) {
    const systemPrompt = request.messages[0]?.content ?? ''

    if (systemPrompt.includes('POTETO-01')) {
      return {
        model: 'demo-offline-provider',
        content: JSON.stringify({
          expert_id: 'poteto',
          diagnosis: {
            task_type: '代码排错与稳定性治理',
            flaws_detected: [
              '仅描述表层现象未要求复现与定位根因',
              '缺少禁止局部打补丁的架构约束',
              '缺少可验证的实证验收标准'
            ]
          },
          optimized_prompt: [
            '先读取崩溃日志与相关代码，用两句话复述本次未捕获异常/生命周期崩溃的触发路径；若怀疑问题不在表层代码，先指出前提再动手。',
            '先稳定复现闪退，禁止用空判或 try-catch 掩盖报错。定位根本原因并扫描全仓库同类空指针、异步竞态与资源泄漏隐患，一次性从根因治理。',
            '优先做减法：移除冗余状态与脆弱兜底逻辑，将防错规则编码进严格类型或自动化测试。',
            '验收标准：交付复现前后的测试通过日志，并故意构造一次同类异常输入证明防线有效；若有未运行的检查必须如实注明。'
          ].join('\n'),
          modifications: [
            {
              principle_id: 'POTETO-05',
              principle_title: '修 Bug 禁止打补丁，必须根因彻底重理',
              change_summary: '明确要求先复现、禁止 try-catch 掩盖报错，并扫描全仓库同类隐患。',
              why: '避免临时凑合代码被后续 Agent 复制为全仓范式。',
              source_ref: 'Lauren Tan (@poteto) pstack principle-fix-root-causes & bug-fix playbook'
            },
            {
              principle_id: 'POTETO-08',
              principle_title: '拒绝口头保证，要求真实运行产物的实证验收',
              change_summary: '加入复现前后日志与故意触发同类错误验证防线有效的 Done Check。',
              why: '杜绝模型仅凭编译通过或口头汇报宣称修复完成。',
              source_ref: 'Lauren Tan (@poteto) pstack principle-prove-it-works'
            },
            {
              principle_id: 'POTETO-09',
              principle_title: '先质疑前提，绝不盲从用户方案',
              change_summary: '授权模型在发现根因位于更底层设计时先指出前提问题再动手。',
              why: '避免顺着狭窄症状描述做局部止痛。',
              source_ref:
                'Lauren Tan (@poteto) pstack principle-attack-the-premise & principle-redesign-from-first-principles'
            }
          ],
          clarification_questions: ['崩溃发生在哪个运行环境（浏览器/桌面/移动端），能否贴出堆栈或复现步骤？'],
          next_step_prompt: '列出全仓库所有同类生命周期/空值隐患点，并证明每个点都已有类型或单测覆盖。',
          expert_addon: {
            module_type: 'reframe_vocabulary',
            data: [
              {
                plain_phrase: '闪退',
                pro_term: '未捕获异常 / 生命周期空指针与异步竞态崩溃',
                why_it_unlocks_better_ai: '触发 AI 沿异常边界、并发时序与资源释放链路排查根因。'
              },
              {
                plain_phrase: '优化一下',
                pro_term: '根因治理 + 确定性回归防线',
                why_it_unlocks_better_ai: '避免 AI 只做表面补丁，促使其建立可持续防错机制。'
              }
            ]
          }
        })
      }
    }

    return {
      model: 'demo-offline-provider',
      content: JSON.stringify({
        expert_id: 'lijigang',
        diagnosis: {
          task_type: '故障解剖与根因推理',
          flaws_detected: [
            '停留在表层故障现象未追问真问题',
            '缺少从表象剥离到本质的思维流水线'
          ]
        },
        optimized_prompt: [
          '你是一名冷峻克制的系统故障解剖师，拒绝头痛医头的表面修补。',
          '收到崩溃现象后，按四步推演：1) 还原崩溃现场与触发链；2) 追问「闪退背后隐藏的系统性真问题」；3) 剥离偶发噪音，提炼唯一核心矛盾；4) 给出极简、可验证的根治方案。',
          '表达要求：去套话、去公文腔，每一条结论必须对应代码事实或崩溃证据。',
          '初始化完成后，不要自我介绍，直接请我贴出报错堆栈或复现路径。'
        ].join('\n'),
        modifications: [
          {
            principle_id: 'LIJIGANG-03',
            principle_title: '设计「直击本质」的极简思维链',
            change_summary: '将泛泛的「优化闪退」改写为四步线性推理漏斗。',
            why: '倒逼模型跳过浅层猜测，按递进路径锁定本质矛盾。',
            source_ref: '李继刚 (@lijigang) 认知工作流与核心处理函数设计'
          },
          {
            principle_id: 'LIJIGANG-06',
            principle_title: '追问「问题背后的真问题」',
            change_summary: '显式要求在修补前先审视闪退暴露的系统性真问题。',
            why: '防止被表层症状带偏，反复陷入打地鼠式修复。',
            source_ref: '李继刚 (@lijigang) X 推文（2026-10-05 Prompt 思考框架）'
          },
          {
            principle_id: 'LIJIGANG-07',
            principle_title: '极简启动契约（Start Hook）',
            change_summary: '约定初始化后禁止长篇自我介绍，直接收集崩溃现场。',
            why: '减少无效废话，立刻进入高信噪比排错对话。',
            source_ref: '李继刚 (@lijigang) Prompt `(start)` 启动入口规范'
          }
        ],
        clarification_questions: [],
        next_step_prompt: '用一句话概括：这次闪退暴露了当前架构里哪一个最隐蔽的设计债务？',
        expert_addon: {
          module_type: 'lisp_blueprint',
          data: {
            lisp_prompt: [
              ';; 故障解剖工作流（李继刚式 Lisp 伪代码）',
              '(defun 故障解剖师 ()',
              '  \'(风格 . (冷峻 直击本质 拒绝表面修补)))',
              '(defun 解剖闪退 (现象)',
              '  (let* ((现场 (还原触发链 现象))',
              '         (真问题 (追问系统性矛盾 现场))',
              '         (方案 (极简根治与验证 真问题)))',
              '    (输出 现场 真问题 方案)))',
              '(defun start () (print "请贴出崩溃堆栈或复现路径。"))'
            ].join('\n'),
            usage_tip: '适合直接发给对括号层级理解极佳的模型（如 Claude / GPT-6 / DeepSeek），作为可复用排错工作流。'
          }
        }
      })
    }
  }
}

const engine = await PromptOptimizerEngine.fromDirectory(expertsDir)
const experts = engine.listExperts()

console.log('=== Expert Prompt Optimizer · 零 Key 离线最小演示 ===')
console.log(`已校验加载专家目录: ${engine.expertsDir}`)
console.log(`发现专家流派 (${experts.length}): ${experts.map((e) => `${e.id} v${e.version} (${e.principleCount}条法则)`).join(' | ')}`)
console.log(`测试输入: 「${sampleInput}」\n`)

const results = await engine.compare(
  experts.map((e) => e.id),
  { userInput: sampleInput, targetModel: 'Claude Code' },
  { provider: demoProvider }
)

for (const entry of results) {
  console.log('------------------------------------------------------------')
  if (!entry.ok || !entry.result) {
    console.error(`[FAIL] ${entry.expertId}: ${entry.error}`)
    process.exitCode = 1
    continue
  }
  const { expert, output } = entry.result
  console.log(`流派: ${expert.displayName} (${expert.handle}) | 校验状态: Zod 严格契约通过`)
  console.log(`诊断: ${output.diagnosis.task_type} — ${output.diagnosis.flaws_detected.join(' / ')}`)
  console.log(`命中法则: ${output.modifications.map((m) => `${m.principle_id}(${m.principle_title})`).join('、')}`)
  console.log(`专属模块: ${output.expert_addon.module_type}`)
  console.log(`\n优化后提示词:\n${output.optimized_prompt}\n`)
}

console.log('提示: 若需接入你自己的真实大模型对比效果，请按 README 配置 .env.local 后运行 pnpm verify:live。')
