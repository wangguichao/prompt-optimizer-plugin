import type { ExpertPackage } from '../schemas/expert.schema.js'
import type { ContextAttachment, OptimizeRequest } from '../schemas/input.schema.js'

export interface ChatMessage {
  readonly role: 'system' | 'user' | 'assistant'
  readonly content: string
}

export interface ComposeMessagesInput {
  readonly baseContract: string
  readonly expert: ExpertPackage
  readonly request: OptimizeRequest
}

function formatContextBlock(context: ContextAttachment | undefined): string | null {
  if (!context) return null
  const sections: string[] = []

  if (context.directoryTree?.trim()) {
    sections.push(`<directory_tree>\n${context.directoryTree.trim()}\n</directory_tree>`)
  }
  if (context.gitDiff?.trim()) {
    sections.push(`<git_diff>\n${context.gitDiff.trim()}\n</git_diff>`)
  }
  if (context.clipboardText?.trim()) {
    sections.push(`<clipboard_error_or_snippet>\n${context.clipboardText.trim()}\n</clipboard_error_or_snippet>`)
  }
  if (context.additionalNotes?.trim()) {
    sections.push(`<additional_notes>\n${context.additionalNotes.trim()}\n</additional_notes>`)
  }

  return sections.length > 0 ? sections.join('\n\n') : null
}

export function composeOptimizationMessages(input: ComposeMessagesInput): readonly ChatMessage[] {
  const { baseContract, expert, request } = input
  const allowedPrincipleIds = expert.principlesFile.principles.map((p) => p.id)

  const systemContent = [
    baseContract.trim(),
    '---',
    '# 当前挂载的唯一专家思想包（Strict Single-Expert Binding）',
    `仅以 \`${expert.id}\`（${expert.profile.display_name}）为唯一思维底座，严禁混入任何其他专家风格。`,
    '',
    '## profile.yaml',
    '```json',
    JSON.stringify(expert.profile, null, 2),
    '```',
    '',
    '## persona_prompt.md',
    expert.personaPrompt.trim(),
    '',
    '## principles.json',
    '```json',
    JSON.stringify(expert.principlesFile, null, 2),
    '```',
    '',
    '## 强制校验不变量（输出会被程序严格校验）',
    `- \`expert_id\` 必须严格等于 \`"${expert.id}"\``,
    `- \`expert_addon.module_type\` 必须严格等于 \`"${expert.profile.addon_module}"\``,
    `- \`modifications[].principle_id\` 只能从以下白名单选取：${allowedPrincipleIds.join(', ')}`,
    '- `diagnosis.flaws_detected` 必须包含 1 到 3 条简明缺陷',
    '- 仅输出单个合法 JSON 对象，不要附加任何解释或 Markdown 围栏外文字'
  ].join('\n')

  const userParts: string[] = [`<user_input>\n${request.userInput.trim()}\n</user_input>`]

  if (request.targetModel?.trim()) {
    userParts.push(`<target_model>${request.targetModel.trim()}</target_model>`)
  }

  const formattedContext = formatContextBlock(request.context)
  if (formattedContext) {
    userParts.push(`<context>\n${formattedContext}\n</context>`)
  }

  return [
    { role: 'system', content: systemContent },
    { role: 'user', content: userParts.join('\n\n') }
  ]
}
