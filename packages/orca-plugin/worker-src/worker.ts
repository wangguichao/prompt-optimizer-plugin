import { access } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { OrcaWorkerApi } from 'orca/worker'
import {
  fetchAvailableModels,
  PromptOptimizerEngine,
  resolveChatCompletionsUrl,
  scanExpertsDirectory,
  toExpertSummary,
  type ExpertSummary,
  type FetchLike,
  type LlmProvider,
  type RemoteModelInfo
} from '@prompt-optimizer/core'
import type {
  AgentTargetDto,
  BootstrapStateDto,
  ConfigSaveInputDto,
  ConfigSnapshotDto,
  ContextSelectionDto,
  ExpertCardDto,
  ExpertDiagnosticDto,
  ListModelsInputDto,
  ModelCatalogDto,
  ModelOptionDto,
  OptimizationRunDto,
  OptimizeRunInputDto,
  SendToAgentInputDto,
  WorkspaceSnapshotDto
} from '../src/protocol.js'
import { createSystemClipboard, type ClipboardAdapter } from './clipboard.js'
import { collectWorktreeContext } from './context-collector.js'
import { createOrcaChatBridge, type OrcaChatBridge } from './orca-chat-bridge.js'

const SECRET_API_KEY = 'openai_api_key'
const STORAGE_HISTORY_KEY = 'optimizer.history.v1'
const STORAGE_MODELS_CACHE_KEY = 'optimizer.modelsCache.v1'
const MAX_HISTORY_ITEMS = 12
const DEFAULT_BASE_URL = 'https://api.openai.com/v1'
const DEFAULT_MODEL = 'gpt-6.2-sol'

const CURATED_PRESET_MODELS: readonly { readonly id: string; readonly note: string }[] = [
  { id: 'gpt-6.2-sol', note: '推荐主力 · 稳健平衡' },
  { id: 'claude-sonnet-5-6', note: '推荐 · 中文与 Lisp 强' },
  { id: 'gpt-6.3-astra', note: '旗舰推理' },
  { id: 'gpt-6.1-terra', note: '轻量快速' },
  { id: 'claude-opus-5-6', note: '深度工程旗舰' },
  { id: 'gemini-neon', note: '长上下文高速' },
  { id: 'gemini-3.8-flash', note: '极速高性价比' },
  { id: 'deepseek-flash', note: 'DeepSeek-V4.1 性价比' },
  { id: 'kimi-k3.1-pro-highspeed', note: '中文质感强' },
  { id: 'kimi-k3.2-flash', note: '中文高速' },
  { id: 'qwen4-max', note: '混合思考旗舰' }
]

interface CachedModelsStore {
  host: string
  fetchedAt: number
  models: RemoteModelInfo[]
}

export interface WorkerRuntimeOptions {
  readonly clipboard?: ClipboardAdapter
  readonly chatBridge?: OrcaChatBridge
  readonly env?: NodeJS.ProcessEnv
  readonly fetchImpl?: FetchLike
  readonly providerOverride?: LlmProvider
  readonly defaultExpertsDir?: string
}

function toExpertCardDto(summary: ExpertSummary): ExpertCardDto {
  return {
    id: summary.id,
    displayName: summary.displayName,
    expertName: summary.expertName,
    handle: summary.handle,
    roleBackground: summary.roleBackground,
    tagline: summary.tagline,
    styleTags: [...summary.styleTags],
    whenToUse: [...summary.whenToUse],
    addonModule: summary.addonModule,
    addonTitle: summary.addonTitle,
    principleCount: summary.principleCount,
    version: summary.version
  }
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath)
    return true
  } catch {
    return false
  }
}

async function resolveDefaultExpertsDir(explicitOverride?: string): Promise<string> {
  if (explicitOverride?.trim()) {
    return path.resolve(explicitOverride.trim())
  }
  const currentFileDir = path.dirname(fileURLToPath(import.meta.url))
  const candidates = [
    path.resolve(currentFileDir, '../../../experts'),
    path.resolve(currentFileDir, '../experts'),
    path.resolve(process.cwd(), 'experts')
  ]
  for (const candidate of candidates) {
    if (await pathExists(path.join(candidate, '_base_contract.md'))) {
      return candidate
    }
  }
  return candidates[1]!
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function makeHostError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string }
  err.code = code
  return err
}

export function createOptimizerWorker(orca: OrcaWorkerApi, options: WorkerRuntimeOptions = {}) {
  const clipboard = options.clipboard ?? createSystemClipboard()
  const chatBridge = options.chatBridge ?? createOrcaChatBridge()
  const env = options.env ?? process.env
  const disposables: Array<{ dispose(): void }> = []
  let activeRunController: AbortController | null = null
  let disposed = false

  async function readConfigWithSecret(): Promise<{
    snapshot: ConfigSnapshotDto
    apiKey: string
  }> {
    let rawSettings: Record<string, unknown> = {}
    try {
      rawSettings = (await orca.settings.get()) as Record<string, unknown>
    } catch {
      rawSettings = {}
    }

    const baseUrl =
      asString(rawSettings.baseUrl) || asString(env.OPENAI_BASE_URL) || DEFAULT_BASE_URL
    const model = asString(rawSettings.model) || asString(env.OPENAI_MODEL) || DEFAULT_MODEL
    const targetModel = asString(rawSettings.targetModel) || 'Claude Code'
    const expertsDir = asString(rawSettings.expertsDir)

    let secretsSupported = false
    try {
      const protection = await orca.host.call('secrets.protection', {})
      secretsSupported = protection.status === 'os-keyring'
    } catch {
      secretsSupported = false
    }

    let secretKey = ''
    try {
      secretKey = (await orca.secrets.get(SECRET_API_KEY))?.trim() ?? ''
    } catch {
      secretKey = ''
    }

    const envKey = asString(env.OPENAI_API_KEY)
    const apiKey = secretKey || envKey
    const apiKeySource: ConfigSnapshotDto['apiKeySource'] = secretKey
      ? 'secrets'
      : envKey
        ? 'env'
        : 'none'

    let endpointValid = false
    if (baseUrl && model) {
      try {
        resolveChatCompletionsUrl(baseUrl)
        endpointValid = true
      } catch {
        endpointValid = false
      }
    }

    return {
      apiKey,
      snapshot: {
        baseUrl,
        model,
        targetModel,
        expertsDir,
        hasApiKey: apiKey.length > 0,
        apiKeySource,
        secretsSupported,
        configured: endpointValid
      }
    }
  }

  async function loadExpertsState(): Promise<{
    expertsDir: string
    experts: ExpertCardDto[]
    diagnostics: ExpertDiagnosticDto[]
    engine: PromptOptimizerEngine | null
  }> {
    const { snapshot } = await readConfigWithSecret()
    const expertsDir = await resolveDefaultExpertsDir(
      snapshot.expertsDir || options.defaultExpertsDir
    )
    const scan = await scanExpertsDirectory(expertsDir)
    const experts = [...scan.experts.values()].map((pkg) => toExpertCardDto(toExpertSummary(pkg)))
    const diagnostics: ExpertDiagnosticDto[] = scan.issues.map((issue) => ({
      filePath: issue.filePath,
      fieldPath: issue.fieldPath,
      message: issue.message
    }))

    const engine =
      scan.baseContract !== null && scan.experts.size > 0
        ? new PromptOptimizerEngine({
            expertsDir: scan.expertsDir,
            baseContract: scan.baseContract,
            experts: scan.experts
          })
        : null

    return { expertsDir: scan.expertsDir, experts, diagnostics, engine }
  }

  async function readWorkspaceSnapshot(): Promise<WorkspaceSnapshotDto> {
    let focused: {
      workspaceId?: string
      branch: string
      displayName: string
      terminals: { id: string; title?: string }[]
    } | null = null

    try {
      focused = await orca.host.call('workspace.readContext', {})
    } catch {
      focused = null
    }

    let workspacePath: string | null = null
    if (focused?.workspaceId && orca.host.has('workspace.list')) {
      try {
        const listRes = await orca.host.call('workspace.list', { includeStatus: false })
        const matched = listRes.workspaces.find((ws) => ws.id === focused?.workspaceId)
        if (matched?.path) {
          workspacePath = matched.path
        }
      } catch {
        workspacePath = null
      }
    }

    const targets: AgentTargetDto[] = []
    const seenIds = new Set<string>()

    try {
      const chats = await chatBridge.listActiveChats(workspacePath)
      for (const chat of chats) {
        const targetId = `chat:${chat.sessionId}`
        if (seenIds.has(targetId)) continue
        seenIds.add(targetId)
        const shortTitle = chat.title.length > 26 ? `${chat.title.slice(0, 26)}…` : chat.title
        targets.push({
          id: targetId,
          kind: 'chat',
          sessionId: chat.sessionId,
          label: `${chat.agent} · ${shortTitle} [对话]`,
          agent: chat.agent,
          state: chat.state
        })
      }
    } catch {
      // Ignore chat discovery failures when daemon is unreachable
    }

    if (orca.host.has('agents.list')) {
      try {
        const agentsRes = await orca.host.call(
          'agents.list',
          focused?.workspaceId ? { workspaceId: focused.workspaceId } : undefined
        )
        for (const agent of agentsRes.agents) {
          if (!agent.terminalId) continue
          const targetId = `terminal:${agent.terminalId}`
          if (seenIds.has(targetId)) continue
          seenIds.add(targetId)
          const agentName = agent.agent || 'Agent'
          const titlePart = agent.title ? ` · ${agent.title}` : ''
          targets.push({
            id: targetId,
            kind: 'terminal',
            terminalId: agent.terminalId,
            label: `${agentName}${titlePart} [终端 · ${agent.state}]`,
            agent: agent.agent,
            state: agent.state
          })
        }
      } catch {
        // Ignore if agent:read is unavailable in minimal test host
      }
    }

    if (focused) {
      for (const term of focused.terminals) {
        const targetId = `terminal:${term.id}`
        if (seenIds.has(targetId)) continue
        seenIds.add(targetId)
        targets.push({
          id: targetId,
          kind: 'terminal',
          terminalId: term.id,
          label: term.title ? `Terminal · ${term.title} [终端]` : `Terminal · ${term.id.slice(0, 8)} [终端]`,
          agent: null,
          state: 'terminal'
        })
      }
    }

    return {
      workspaceId: focused?.workspaceId ?? null,
      displayName: focused?.displayName ?? null,
      branch: focused?.branch ?? null,
      path: workspacePath,
      targets
    }
  }

  async function readHistory(): Promise<OptimizationRunDto[]> {
    try {
      const stored = await orca.storage.get(STORAGE_HISTORY_KEY)
      if (Array.isArray(stored)) {
        return stored.filter((item): item is OptimizationRunDto => isRecord(item)) as OptimizationRunDto[]
      }
      return []
    } catch {
      return []
    }
  }

  async function saveHistory(runs: readonly OptimizationRunDto[]): Promise<void> {
    const trimmed = runs.slice(0, MAX_HISTORY_ITEMS)
    try {
      await orca.storage.set(STORAGE_HISTORY_KEY, trimmed as unknown as never)
    } catch (error) {
      orca.log(`Failed to persist history: ${String(error)}`)
    }
  }

  function buildModelCatalog(
    remoteModels: readonly RemoteModelInfo[],
    fetchedAt: number | null,
    currentModel: string,
    warning?: string
  ): ModelCatalogDto {
    const presetMap = new Map(CURATED_PRESET_MODELS.map((p) => [p.id, p.note]))
    const remoteMap = new Map(remoteModels.map((m) => [m.id, m]))
    const optionsList: ModelOptionDto[] = []
    const added = new Set<string>()

    const pushModel = (
      id: string,
      source: 'remote' | 'preset',
      ownedBy?: string
    ): void => {
      if (!id || added.has(id)) return
      added.add(id)
      const presetNote = presetMap.get(id)
      const suffix =
        source === 'remote'
          ? presetNote
            ? `（${presetNote} · 平台可用）`
            : ownedBy
              ? `（平台 · ${ownedBy}）`
              : '（平台可用）'
          : presetNote
            ? `（${presetNote}）`
            : '（当前配置）'
      optionsList.push({
        id,
        label: `${id} ${suffix}`,
        source,
        ...(ownedBy ? { ownedBy } : {})
      })
    }

    if (currentModel) {
      const remoteHit = remoteMap.get(currentModel)
      pushModel(currentModel, remoteHit ? 'remote' : 'preset', remoteHit?.ownedBy)
    }

    for (const preset of CURATED_PRESET_MODELS) {
      const remoteHit = remoteMap.get(preset.id)
      pushModel(preset.id, remoteHit ? 'remote' : 'preset', remoteHit?.ownedBy)
    }

    for (const remote of remoteModels) {
      pushModel(remote.id, 'remote', remote.ownedBy)
    }

    return {
      models: optionsList,
      remoteCount: remoteModels.length,
      fetchedAt,
      ...(warning ? { warning } : {})
    }
  }

  async function readCachedModels(baseUrl: string): Promise<CachedModelsStore | null> {
    let host = ''
    try {
      host = resolveChatCompletionsUrl(baseUrl).host
    } catch {
      return null
    }
    try {
      const stored = await orca.storage.get(STORAGE_MODELS_CACHE_KEY)
      if (
        isRecord(stored) &&
        stored.host === host &&
        typeof stored.fetchedAt === 'number' &&
        Array.isArray(stored.models)
      ) {
        const models: RemoteModelInfo[] = []
        for (const item of stored.models) {
          if (isRecord(item) && typeof item.id === 'string' && item.id.trim()) {
            const ownedBy =
              typeof item.ownedBy === 'string' && item.ownedBy.trim()
                ? item.ownedBy.trim()
                : undefined
            models.push({ id: item.id.trim(), ...(ownedBy ? { ownedBy } : {}) })
          }
        }
        return { host, fetchedAt: stored.fetchedAt, models }
      }
      return null
    } catch {
      return null
    }
  }

  async function saveCachedModels(baseUrl: string, models: readonly RemoteModelInfo[]): Promise<number> {
    const fetchedAt = Date.now()
    try {
      const host = resolveChatCompletionsUrl(baseUrl).host
      const payload: CachedModelsStore = {
        host,
        fetchedAt,
        models: models.slice(0, 500)
      }
      await orca.storage.set(STORAGE_MODELS_CACHE_KEY, payload as unknown as never)
    } catch (error) {
      orca.log(`Failed to persist model cache: ${String(error)}`)
    }
    return fetchedAt
  }

  async function handleListModels(
    input: ListModelsInputDto = {},
    signal?: AbortSignal
  ): Promise<ModelCatalogDto> {
    const { snapshot, apiKey: storedKey } = await readConfigWithSecret()
    const baseUrl = input.baseUrl?.trim() || snapshot.baseUrl
    const apiKey = input.apiKey?.trim() || storedKey

    if (!baseUrl) {
      return buildModelCatalog([], null, snapshot.model, '请先填写 Base URL。')
    }

    if (!input.forceRefresh) {
      const cached = await readCachedModels(baseUrl)
      if (cached && cached.models.length > 0) {
        return buildModelCatalog(cached.models, cached.fetchedAt, snapshot.model)
      }
    }

    try {
      const remoteModels = await fetchAvailableModels(
        {
          baseUrl,
          ...(apiKey ? { apiKey } : {}),
          timeoutMs: 15_000,
          ...(signal ? { signal } : {})
        },
        options.fetchImpl
      )
      const fetchedAt = await saveCachedModels(baseUrl, remoteModels)
      return buildModelCatalog(remoteModels, fetchedAt, snapshot.model)
    } catch (error) {
      const cached = await readCachedModels(baseUrl)
      const warning = error instanceof Error ? error.message : String(error)
      return buildModelCatalog(
        cached?.models ?? [],
        cached?.fetchedAt ?? null,
        snapshot.model,
        `拉取平台模型列表失败（已保留推荐预设）：${warning}`
      )
    }
  }

  async function handleSetModel(input: { model: string }): Promise<ConfigSnapshotDto> {
    const model = input.model.trim()
    if (!model) {
      throw makeHostError('invalid_params', '模型名称不能为空。')
    }
    await orca.settings.set('model', model)
    const { snapshot } = await readConfigWithSecret()
    return snapshot
  }

  async function handleBootstrap(): Promise<BootstrapStateDto> {
    const [expertsState, { snapshot: config }, workspace, history] = await Promise.all([
      loadExpertsState(),
      readConfigWithSecret(),
      readWorkspaceSnapshot(),
      readHistory()
    ])
    const cached = config.baseUrl ? await readCachedModels(config.baseUrl) : null
    const modelCatalog = buildModelCatalog(
      cached?.models ?? [],
      cached?.fetchedAt ?? null,
      config.model
    )
    return {
      expertsDir: expertsState.expertsDir,
      experts: expertsState.experts,
      diagnostics: expertsState.diagnostics,
      config,
      modelCatalog,
      workspace,
      history
    }
  }

  async function handleReloadExperts() {
    const state = await loadExpertsState()
    const payload = {
      expertsDir: state.expertsDir,
      experts: state.experts,
      diagnostics: state.diagnostics
    }
    orca.panels.post('optimizer.expertsUpdated', payload)
    return payload
  }

  async function handleSaveConfig(input: ConfigSaveInputDto): Promise<ConfigSnapshotDto> {
    const baseUrl = input.baseUrl.trim()
    if (baseUrl) {
      try {
        resolveChatCompletionsUrl(baseUrl)
      } catch (error) {
        throw makeHostError(
          'invalid_params',
          error instanceof Error ? error.message : 'Invalid Base URL'
        )
      }
    }

    await orca.settings.set('baseUrl', baseUrl)
    await orca.settings.set('model', input.model.trim())
    await orca.settings.set('targetModel', input.targetModel.trim())
    await orca.settings.set('expertsDir', input.expertsDir.trim())

    if (input.clearApiKey) {
      await orca.secrets.delete(SECRET_API_KEY)
    } else if (typeof input.apiKey === 'string' && input.apiKey.trim().length > 0) {
      await orca.secrets.set(SECRET_API_KEY, input.apiKey.trim())
    }

    const { snapshot } = await readConfigWithSecret()
    if (input.expertsDir.trim()) {
      void handleReloadExperts()
    }
    return snapshot
  }

  async function handlePreviewContext(selection: ContextSelectionDto) {
    const workspace = await readWorkspaceSnapshot()
    const collected = await collectWorktreeContext({
      workspacePath: workspace.path,
      selection,
      clipboard
    })
    return collected.preview
  }

  async function handleRunOptimize(
    input: OptimizeRunInputDto,
    signal?: AbortSignal
  ): Promise<OptimizationRunDto> {
    const userInput = input.userInput.trim()
    if (!userInput) {
      throw makeHostError('invalid_params', '请输入需要优化的大白话需求或草稿提示词。')
    }

    const [expertsState, { snapshot: config, apiKey }, workspace] = await Promise.all([
      loadExpertsState(),
      readConfigWithSecret(),
      readWorkspaceSnapshot()
    ])

    if (!expertsState.engine) {
      throw makeHostError(
        'unavailable',
        `未能加载任何有效专家思想包（目录：${expertsState.expertsDir}）。请检查 experts/ 文件格式。`
      )
    }

    if (!options.providerOverride && !config.configured) {
      throw makeHostError(
        'invalid_params',
        '尚未完成模型接口配置：请先在面板「接口配置」中填写合法的 Base URL 与 Model。'
      )
    }

    const collected = await collectWorktreeContext({
      workspacePath: workspace.path,
      selection: input.contextSelection,
      clipboard,
      ...(input.additionalNotes?.trim() ? { additionalNotes: input.additionalNotes.trim() } : {})
    })

    activeRunController?.abort()
    const controller = new AbortController()
    activeRunController = controller
    const onCallerAbort = () => controller.abort()
    signal?.addEventListener('abort', onCallerAbort, { once: true })

    try {
      const targetModel = input.targetModel?.trim() || config.targetModel || undefined
      const runResult = await expertsState.engine.optimize(
        {
          expertId: input.expertId,
          userInput,
          ...(targetModel ? { targetModel } : {}),
          ...(Object.keys(collected.attachment).length > 0 ? { context: collected.attachment } : {})
        },
        options.providerOverride
          ? { provider: options.providerOverride, signal: controller.signal }
          : {
              llmConfig: {
                baseUrl: config.baseUrl,
                model: config.model,
                ...(apiKey ? { apiKey } : {}),
                timeoutMs: 60_000,
                maxRetries: 1
              },
              signal: controller.signal
            }
      )

      const dto: OptimizationRunDto = {
        runId: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        createdAt: Date.now(),
        userInput,
        targetModel: targetModel ?? '',
        expert: toExpertCardDto(runResult.expert),
        output: {
          expert_id: runResult.output.expert_id,
          diagnosis: {
            task_type: runResult.output.diagnosis.task_type,
            flaws_detected: [...runResult.output.diagnosis.flaws_detected]
          },
          optimized_prompt: runResult.output.optimized_prompt,
          modifications: runResult.output.modifications.map((m) => ({ ...m })),
          clarification_questions: [...runResult.output.clarification_questions],
          next_step_prompt: runResult.output.next_step_prompt,
          expert_addon: {
            module_type: runResult.output.expert_addon.module_type,
            data: runResult.output.expert_addon.data
          }
        },
        model: runResult.model,
        latencyMs: runResult.latencyMs,
        retried: runResult.retried,
        contextSummary: collected.summary,
        maskedSecretsCount: collected.maskedSecretsCount
      }

      if (!disposed) {
        const prev = await readHistory()
        await saveHistory([dto, ...prev])
      }
      return dto
    } catch (error) {
      if (error instanceof Error && 'code' in error && typeof error.code === 'string') {
        const hostCodes = new Set(['invalid_params', 'unavailable', 'timeout', 'cancelled'])
        if (hostCodes.has(error.code)) {
          throw error
        }
      }
      throw makeHostError(
        'action_failed',
        error instanceof Error ? error.message : String(error)
      )
    } finally {
      signal?.removeEventListener('abort', onCallerAbort)
      if (activeRunController === controller) {
        activeRunController = null
      }
    }
  }

  async function handleCopyText(input: { text: string }) {
    try {
      await clipboard.writeText(input.text)
      return { ok: true }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      }
    }
  }

  async function handleSendToAgent(input: SendToAgentInputDto) {
    if (!input.targetId.trim() || !input.text.trim()) {
      throw makeHostError('invalid_params', '缺少目标会话或要发送的提示词内容。')
    }

    if (input.kind === 'chat') {
      const sessionId = input.sessionId?.trim() || input.targetId.replace(/^chat:/, '')
      if (!sessionId) {
        throw makeHostError('invalid_params', '缺少目标 Chat 会话 ID。')
      }
      try {
        const res = await chatBridge.sendChatMessage(sessionId, input.text)
        return {
          accepted: res.accepted,
          kind: 'chat' as const,
          targetId: input.targetId,
          enter: true
        }
      } catch (error) {
        throw makeHostError(
          'action_failed',
          error instanceof Error ? error.message : String(error)
        )
      }
    }

    const terminalId = input.terminalId?.trim() || input.targetId.replace(/^terminal:/, '')
    if (!terminalId) {
      throw makeHostError('invalid_params', '缺少目标终端 ID。')
    }
    const result = await orca.host.call('terminal.sendText', {
      terminalId,
      text: input.text,
      enter: input.enter
    })
    return {
      accepted: result.accepted,
      kind: 'terminal' as const,
      targetId: input.targetId,
      enter: input.enter
    }
  }

  function activate(): void {
    disposables.push(orca.panels.handle('optimizer.bootstrap', () => handleBootstrap()))
    disposables.push(orca.panels.handle('optimizer.reloadExperts', () => handleReloadExperts()))
    disposables.push(orca.panels.handle('optimizer.refreshWorkspace', () => readWorkspaceSnapshot()))
    disposables.push(orca.panels.handle('optimizer.saveConfig', (input) => handleSaveConfig(input)))
    disposables.push(
      orca.panels.handle('optimizer.listModels', (input, ctx) => handleListModels(input, ctx.signal))
    )
    disposables.push(orca.panels.handle('optimizer.setModel', (input) => handleSetModel(input)))
    disposables.push(
      orca.panels.handle('optimizer.previewContext', (input) => handlePreviewContext(input))
    )
    disposables.push(
      orca.panels.handle('optimizer.run', (input, ctx) => handleRunOptimize(input, ctx.signal))
    )
    disposables.push(orca.panels.handle('optimizer.copyText', (input) => handleCopyText(input)))
    disposables.push(
      orca.panels.handle('optimizer.sendToAgent', (input) => handleSendToAgent(input))
    )
    disposables.push(
      orca.panels.handle('optimizer.clearHistory', async () => {
        await saveHistory([])
        return { ok: true as const }
      })
    )

    try {
      disposables.push(
        orca.commands.register('expert-prompt-optimizer.open', async () => {
          if (orca.host.has('commands.run')) {
            try {
              await orca.host.call('commands.run', { action: 'sidebar.right.toggle' })
            } catch {
              // Ignore if sidebar toggle is unavailable
            }
          }
          const ws = await readWorkspaceSnapshot()
          orca.panels.post('optimizer.workspaceUpdated', ws)
          return 'Prompt Optimizer panel ready.'
        })
      )
      disposables.push(
        orca.commands.register('expert-prompt-optimizer.reloadExperts', async () => {
          const state = await handleReloadExperts()
          return `已重新加载 ${state.experts.length} 个专家包（诊断问题 ${state.diagnostics.length} 条）。`
        })
      )
      disposables.push(
        orca.commands.register('expert-prompt-optimizer.loadClipboard', async () => {
          const text = (await clipboard.readText()).trim()
          if (!text) {
            return '剪贴板为空，未导入内容。'
          }
          orca.panels.post('optimizer.clipboardLoaded', { text })
          return `已将剪贴板内容（${text.length} 字）载入 Prompt Optimizer 面板。`
        })
      )
    } catch (error) {
      orca.log(`Command registration warning: ${String(error)}`)
    }
  }

  function deactivate(): void {
    disposed = true
    activeRunController?.abort()
    activeRunController = null
    for (const d of disposables.splice(0)) {
      try {
        d.dispose()
      } catch {
        // ignore dispose errors
      }
    }
  }

  return { activate, deactivate }
}

let activeRuntime: ReturnType<typeof createOptimizerWorker> | null = null

export default function activate(orca: OrcaWorkerApi): void {
  activeRuntime?.deactivate()
  activeRuntime = createOptimizerWorker(orca)
  activeRuntime.activate()
}

export function deactivate(): void {
  activeRuntime?.deactivate()
  activeRuntime = null
}
