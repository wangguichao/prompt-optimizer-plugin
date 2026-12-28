import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PromptOptimizerEngine } from '../packages/core/src/index.js'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const expertsDir = path.join(rootDir, 'experts')

async function loadDotEnvFile(filePath: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {}
  try {
    const content = await readFile(filePath, 'utf8')
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim()
      if (!line || line.startsWith('#')) continue
      const eq = line.indexOf('=')
      if (eq === -1) continue
      const key = line.slice(0, eq).trim()
      let val = line.slice(eq + 1).trim()
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1)
      }
      if (key) result[key] = val
    }
  } catch {
    // optional file
  }
  return result
}

const dotEnvLocal = await loadDotEnvFile(path.join(rootDir, '.env.local'))
const dotEnv = await loadDotEnvFile(path.join(rootDir, '.env'))

const baseUrl =
  process.env.OPENAI_BASE_URL?.trim() || dotEnvLocal.OPENAI_BASE_URL || dotEnv.OPENAI_BASE_URL || ''
const apiKey =
  process.env.OPENAI_API_KEY?.trim() || dotEnvLocal.OPENAI_API_KEY || dotEnv.OPENAI_API_KEY || ''
const model =
  process.env.OPENAI_MODEL?.trim() || dotEnvLocal.OPENAI_MODEL || dotEnv.OPENAI_MODEL || ''

if (!baseUrl || !model) {
  console.error(
    [
      '缺少真实模型接口配置，无法执行端到端双专家实测。',
      '请在仓库根目录创建 .env.local（或设置环境变量）：',
      '  OPENAI_BASE_URL=https://你的OpenAI兼容地址/v1',
      '  OPENAI_API_KEY=你的Key（本地Ollama可留空）',
      '  OPENAI_MODEL=你的模型名',
      '配置完成后重新执行：pnpm verify:live'
    ].join('\n')
  )
  process.exit(1)
}

const testInput = process.argv[2]?.trim() || '帮我优化一下闪退'
const engine = await PromptOptimizerEngine.fromDirectory(expertsDir)
const expertIds = engine.listExperts().map((e) => e.id)

console.log(`测试输入: 「${testInput}」`)
console.log(`模型接口: ${new URL(baseUrl).host} | Model: ${model}`)
console.log(`对比专家: ${expertIds.join(' vs ')}\n`)

const entries = await engine.compare(
  expertIds,
  {
    userInput: testInput,
    targetModel: 'Claude Code'
  },
  {
    llmConfig: {
      baseUrl,
      model,
      ...(apiKey ? { apiKey } : {}),
      timeoutMs: 60_000,
      maxRetries: 1
    }
  }
)

let hasFailure = false
for (const entry of entries) {
  console.log('============================================================')
  if (!entry.ok || !entry.result) {
    hasFailure = true
    console.log(`专家 [${entry.expertId}] 失败: ${entry.error}`)
    continue
  }
  const { expert, output, latencyMs, retried, model: resolvedModel } = entry.result
  console.log(`专家: ${expert.displayName} (${expert.handle}) | 模型: ${resolvedModel} | 耗时: ${latencyMs}ms${retried ? ' | 经 Schema 纠偏重试' : ''}`)
  console.log(`诊断任务类型: ${output.diagnosis.task_type}`)
  console.log(`识别缺陷: ${output.diagnosis.flaws_detected.join('；')}`)
  console.log('\n--- 优化后提示词 ---')
  console.log(output.optimized_prompt)
  console.log('\n--- 法则溯源 ---')
  for (const mod of output.modifications) {
    console.log(`• [${mod.principle_id}] ${mod.principle_title}`)
    console.log(`  改动: ${mod.change_summary}`)
    console.log(`  理由: ${mod.why}`)
    console.log(`  出处: ${mod.source_ref}`)
  }
  if (output.clarification_questions.length > 0) {
    console.log('\n--- 澄清反问 ---')
    output.clarification_questions.forEach((q, i) => console.log(`${i + 1}. ${q}`))
  }
  console.log(`\n--- 下一轮指令 ---\n${output.next_step_prompt}`)
  console.log(`\n--- 专属附加模块 (${output.expert_addon.module_type}) ---`)
  console.log(JSON.stringify(output.expert_addon.data, null, 2))
}

if (hasFailure) {
  process.exit(1)
}
