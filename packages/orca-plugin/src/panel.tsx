import {
  atom,
  Box,
  Button,
  Callout,
  Checkbox,
  CodeView,
  Collapsible,
  EmptyState,
  Field,
  Heading,
  IconButton,
  Input,
  KeyValue,
  List,
  ListItem,
  on,
  plugin,
  read,
  Row,
  Select,
  Separator,
  set,
  Spinner,
  Stack,
  Tab,
  Table,
  Tabs,
  Text,
  Textarea,
  type PanelContext
} from 'orca'
import { renderExpertAddon } from './addon-renderers'
import type {
  AgentTargetDto,
  BootstrapStateDto,
  ConfigSnapshotDto,
  ContextPreviewDto,
  ExpertCardDto,
  ExpertDiagnosticDto,
  ModelCatalogDto,
  OptimizationRunDto,
  WorkspaceSnapshotDto
} from './protocol'

const loadingAtom = atom<boolean>(true)
const runningAtom = atom<boolean>(false)
const comparingAtom = atom<boolean>(false)
const savingConfigAtom = atom<boolean>(false)
const loadingModelsAtom = atom<boolean>(false)

const expertsDirAtom = atom<string>('')
const expertsAtom = atom<ExpertCardDto[]>([])
const diagnosticsAtom = atom<ExpertDiagnosticDto[]>([])
const selectedExpertIdAtom = atom<string>('selectedExpertId', '', { persist: 'plugin' })
const compareExpertIdAtom = atom<string>('')

const activeTabAtom = atom<string>('optimize')
const userInputAtom = atom<string>('draftInput', '', { persist: 'workspace' })
const additionalNotesAtom = atom<string>('')

const includeTreeAtom = atom<boolean>('ctxTree', false, { persist: 'plugin' })
const includeGitDiffAtom = atom<boolean>('ctxGitDiff', false, { persist: 'plugin' })
const includeClipboardAtom = atom<boolean>('ctxClipboard', false, { persist: 'plugin' })
const maskSecretsAtom = atom<boolean>('ctxMaskSecrets', true, { persist: 'plugin' })
const contextPreviewAtom = atom<ContextPreviewDto | null>(null)

const configAtom = atom<ConfigSnapshotDto>({
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-6.2-sol',
  targetModel: 'Claude Code',
  expertsDir: '',
  hasApiKey: false,
  apiKeySource: 'none',
  secretsSupported: false,
  configured: false
})
const modelCatalogAtom = atom<ModelCatalogDto>({
  models: [{ id: 'gpt-6.2-sol', label: 'gpt-6.2-sol（推荐主力 · 稳健平衡）', source: 'preset' }],
  remoteCount: 0,
  fetchedAt: null
})
const modelFilterAtom = atom<string>('')
const cfgBaseUrlAtom = atom<string>('https://api.openai.com/v1')
const cfgModelAtom = atom<string>('gpt-6.2-sol')
const cfgTargetModelAtom = atom<string>('Claude Code')
const cfgExpertsDirAtom = atom<string>('')
const cfgApiKeyInputAtom = atom<string>('')

const workspaceAtom = atom<WorkspaceSnapshotDto>({
  workspaceId: null,
  displayName: null,
  branch: null,
  path: null,
  targets: []
})
const selectedTargetIdAtom = atom<string>('')
const pendingChatConfirmAtom = atom<string | null>(null)
const sendingToAgentAtom = atom<boolean>(false)

const runsByExpertAtom = atom<Record<string, OptimizationRunDto>>({})
const historyAtom = atom<OptimizationRunDto[]>([])

const statusBannerAtom = atom<{
  tone: 'neutral' | 'success' | 'warning' | 'danger'
  message: string
} | null>(null)

function syncConfigForm(cfg: ConfigSnapshotDto): void {
  set(configAtom, cfg)
  set(cfgBaseUrlAtom, cfg.baseUrl)
  set(cfgModelAtom, cfg.model)
  set(cfgTargetModelAtom, cfg.targetModel)
  set(cfgExpertsDirAtom, cfg.expertsDir)
}

function indexLatestRunsByExpert(runs: readonly OptimizationRunDto[]): Record<string, OptimizationRunDto> {
  const map: Record<string, OptimizationRunDto> = {}
  for (const run of runs) {
    if (!map[run.expert.id]) {
      map[run.expert.id] = run
    }
  }
  return map
}

function selectExpert(expertId: string): void {
  const experts = read(expertsAtom)
  const target = experts.find((e) => e.id === expertId)
  if (!target) return
  set(selectedExpertIdAtom, target.id)
  const nextOther = experts.find((e) => e.id !== target.id)?.id ?? ''
  set(compareExpertIdAtom, nextOther)
  set(pendingChatConfirmAtom, null)
  set(statusBannerAtom, null)
}

function syncExpertSelection(
  experts: readonly ExpertCardDto[],
  latestByExpert?: Readonly<Record<string, OptimizationRunDto>>
): void {
  const current = read(selectedExpertIdAtom)
  let validCurrent = experts.some((e) => e.id === current) ? current : ''
  if (!validCurrent && latestByExpert) {
    const firstWithRun = experts.find((e) => Boolean(latestByExpert[e.id]))
    validCurrent = firstWithRun?.id ?? ''
  }
  if (!validCurrent) {
    validCurrent = experts[0]?.id ?? ''
  }
  if (validCurrent !== current) {
    set(selectedExpertIdAtom, validCurrent)
  }
  const currentCompare = read(compareExpertIdAtom)
  const fallbackCompare = experts.find((e) => e.id !== validCurrent)?.id ?? ''
  if (
    !currentCompare ||
    currentCompare === validCurrent ||
    !experts.some((e) => e.id === currentCompare)
  ) {
    set(compareExpertIdAtom, fallbackCompare)
  }
}

function syncWorkspace(ws: WorkspaceSnapshotDto): void {
  set(workspaceAtom, ws)
  const currentTarget = read(selectedTargetIdAtom)
  if (!currentTarget || !ws.targets.some((t) => t.id === currentTarget)) {
    set(selectedTargetIdAtom, ws.targets[0]?.id ?? '')
    set(pendingChatConfirmAtom, null)
  }
}

function resolveSelectedTarget(ws: WorkspaceSnapshotDto): AgentTargetDto | null {
  const id = read(selectedTargetIdAtom)
  return ws.targets.find((t) => t.id === id) ?? ws.targets[0] ?? null
}

function applyBootstrap(data: BootstrapStateDto): void {
  const indexed = indexLatestRunsByExpert(data.history)
  set(expertsDirAtom, data.expertsDir)
  set(expertsAtom, data.experts)
  set(diagnosticsAtom, data.diagnostics)
  set(historyAtom, data.history)
  set(runsByExpertAtom, indexed)
  syncExpertSelection(data.experts, indexed)
  syncConfigForm(data.config)
  set(modelCatalogAtom, data.modelCatalog)
  syncWorkspace(data.workspace)
  set(loadingAtom, false)
}

function currentContextSelection() {
  return {
    includeTree: read(includeTreeAtom),
    includeGitDiff: read(includeGitDiffAtom),
    includeClipboard: read(includeClipboardAtom),
    maskSecrets: read(maskSecretsAtom)
  }
}

async function refreshBootstrap(): Promise<void> {
  try {
    const data = await plugin.request('optimizer.bootstrap')
    applyBootstrap(data)
  } catch (error) {
    set(loadingAtom, false)
    set(statusBannerAtom, {
      tone: 'danger',
      message: `初始化失败：${error instanceof Error ? error.message : String(error)}`
    })
  }
}

async function reloadExperts(): Promise<void> {
  try {
    const res = await plugin.request('optimizer.reloadExperts')
    set(expertsDirAtom, res.expertsDir)
    set(expertsAtom, res.experts)
    set(diagnosticsAtom, res.diagnostics)
    syncExpertSelection(res.experts, read(runsByExpertAtom))
    set(statusBannerAtom, {
      tone: res.diagnostics.length > 0 ? 'warning' : 'success',
      message: `已刷新 ${res.experts.length} 个专家思想包${res.diagnostics.length > 0 ? `（发现 ${res.diagnostics.length} 条校验异常）` : ''}。`
    })
  } catch (error) {
    set(statusBannerAtom, {
      tone: 'danger',
      message: `刷新专家包失败：${error instanceof Error ? error.message : String(error)}`
    })
  }
}

async function refreshWorkspace(): Promise<void> {
  try {
    const ws = await plugin.request('optimizer.refreshWorkspace')
    syncWorkspace(ws)
  } catch {
    // ignore transient host error
  }
}

async function previewContext(): Promise<void> {
  try {
    const preview = await plugin.request('optimizer.previewContext', currentContextSelection())
    set(contextPreviewAtom, preview)
    if (preview.secretCount > 0) {
      set(statusBannerAtom, {
        tone: 'warning',
        message: `上下文检测到 ${preview.secretCount} 处疑似凭据（${preview.secretKinds.join(' / ')}），${read(maskSecretsAtom) ? '发送前将自动脱敏' : '建议开启自动脱敏'}。`
      })
    }
  } catch (error) {
    set(statusBannerAtom, {
      tone: 'danger',
      message: `预检上下文失败：${error instanceof Error ? error.message : String(error)}`
    })
  }
}

async function runOptimization(
  expertIdOverride?: string,
  isCompare = false,
  inputOverride?: string
): Promise<void> {
  const expertId = expertIdOverride ?? read(selectedExpertIdAtom)
  const fallbackInput = read(runsByExpertAtom)[read(selectedExpertIdAtom)]?.userInput ?? ''
  const userInput = (inputOverride?.trim() || read(userInputAtom).trim() || fallbackInput.trim()).trim()
  if (!expertId) {
    set(statusBannerAtom, { tone: 'warning', message: '请先选择一位专家流派。' })
    return
  }
  if (!userInput) {
    set(statusBannerAtom, { tone: 'warning', message: '请先输入需要优化的大白话需求。' })
    return
  }

  set(statusBannerAtom, null)
  if (isCompare) {
    set(comparingAtom, true)
  } else {
    set(runningAtom, true)
  }

  try {
    const targetModelVal = read(cfgTargetModelAtom).trim()
    const additionalNotesVal = read(additionalNotesAtom).trim()
    const run = await plugin.request(
      'optimizer.run',
      {
        expertId,
        userInput,
        ...(targetModelVal ? { targetModel: targetModelVal } : {}),
        contextSelection: currentContextSelection(),
        ...(additionalNotesVal ? { additionalNotes: additionalNotesVal } : {})
      },
      { timeoutMs: 90_000 }
    )

    const prevMap = read(runsByExpertAtom)
    set(runsByExpertAtom, {
      ...prevMap,
      [run.expert.id]: run
    })
    if (isCompare) {
      set(activeTabAtom, 'compare')
    } else {
      set(selectedExpertIdAtom, run.expert.id)
    }

    const prevHistory = read(historyAtom)
    set(historyAtom, [run, ...prevHistory.filter((h) => h.runId !== run.runId)].slice(0, 12))

    set(statusBannerAtom, {
      tone: run.maskedSecretsCount > 0 ? 'warning' : 'success',
      message: `${run.expert.displayName} 生成完成（${run.latencyMs}ms${run.retried ? '，经 Schema 纠偏重试' : ''}${run.maskedSecretsCount > 0 ? `，已脱敏 ${run.maskedSecretsCount} 处凭据` : ''}）。`
    })
  } catch (error) {
    set(statusBannerAtom, {
      tone: 'danger',
      message: error instanceof Error ? error.message : String(error)
    })
  } finally {
    set(runningAtom, false)
    set(comparingAtom, false)
  }
}

async function copyText(text: string, label: string): Promise<void> {
  try {
    const res = await plugin.request('optimizer.copyText', { text })
    if (res.ok) {
      set(statusBannerAtom, { tone: 'success', message: `已复制「${label}」到剪贴板。` })
    } else {
      set(statusBannerAtom, { tone: 'warning', message: `复制失败：${res.error ?? '未知原因'}` })
    }
  } catch (error) {
    set(statusBannerAtom, {
      tone: 'danger',
      message: `复制失败：${error instanceof Error ? error.message : String(error)}`
    })
  }
}

async function sendToAgent(text: string, enter: boolean): Promise<void> {
  const target = resolveSelectedTarget(read(workspaceAtom))
  if (!target) {
    set(statusBannerAtom, {
      tone: 'warning',
      message: '当前 Worktree 未检测到活跃对话或终端，请先点击刷新或改用「一键复制」。'
    })
    return
  }

  set(sendingToAgentAtom, true)
  set(pendingChatConfirmAtom, null)
  try {
    const res = await plugin.request('optimizer.sendToAgent', {
      targetId: target.id,
      kind: target.kind,
      ...(target.terminalId ? { terminalId: target.terminalId } : {}),
      ...(target.sessionId ? { sessionId: target.sessionId } : {}),
      text,
      enter: target.kind === 'chat' ? true : enter
    })
    set(statusBannerAtom, {
      tone: res.accepted ? 'success' : 'warning',
      message: res.accepted
        ? res.kind === 'chat'
          ? `已发送至对话「${target.label}」。`
          : enter
            ? '已发送至目标 Agent 终端并触发执行。'
            : '已填入目标 Agent 输入框（未自动回车，可核对后发送）。'
        : '目标会话未接收该文本，请检查状态。'
    })
  } catch (error) {
    set(statusBannerAtom, {
      tone: 'danger',
      message: `发送失败：${error instanceof Error ? error.message : String(error)}`
    })
  } finally {
    set(sendingToAgentAtom, false)
  }
}

async function fetchModels(forceRefresh = true): Promise<void> {
  set(loadingModelsAtom, true)
  try {
    const baseUrl = read(cfgBaseUrlAtom).trim()
    const apiKey = read(cfgApiKeyInputAtom).trim()
    const catalog = await plugin.request('optimizer.listModels', {
      ...(baseUrl ? { baseUrl } : {}),
      ...(apiKey ? { apiKey } : {}),
      forceRefresh
    })
    set(modelCatalogAtom, catalog)
    if (catalog.warning) {
      set(statusBannerAtom, { tone: 'warning', message: catalog.warning })
    } else {
      set(statusBannerAtom, {
        tone: 'success',
        message: `已从平台拉取 ${catalog.remoteCount} 个可用模型，可在下拉框直接选择。`
      })
    }
  } catch (error) {
    set(statusBannerAtom, {
      tone: 'danger',
      message: `拉取模型列表失败：${error instanceof Error ? error.message : String(error)}`
    })
  } finally {
    set(loadingModelsAtom, false)
  }
}

async function quickSelectModel(model: string): Promise<void> {
  const trimmed = model.trim()
  if (!trimmed) return
  set(cfgModelAtom, trimmed)
  try {
    const saved = await plugin.request('optimizer.setModel', { model: trimmed })
    syncConfigForm(saved)
    set(statusBannerAtom, { tone: 'success', message: `已切换执行模型为：${saved.model}` })
  } catch (error) {
    set(statusBannerAtom, {
      tone: 'danger',
      message: `切换模型失败：${error instanceof Error ? error.message : String(error)}`
    })
  }
}

async function saveConfig(clearApiKey = false, refreshModelsAfter = false): Promise<void> {
  set(savingConfigAtom, true)
  try {
    const apiKeyInput = read(cfgApiKeyInputAtom).trim()
    const saved = await plugin.request('optimizer.saveConfig', {
      baseUrl: read(cfgBaseUrlAtom),
      model: read(cfgModelAtom),
      targetModel: read(cfgTargetModelAtom),
      expertsDir: read(cfgExpertsDirAtom),
      ...(!clearApiKey && apiKeyInput ? { apiKey: apiKeyInput } : {}),
      clearApiKey
    })
    syncConfigForm(saved)
    set(cfgApiKeyInputAtom, '')
    set(statusBannerAtom, {
      tone: 'success',
      message: clearApiKey
        ? '已清除加密存储的 API Key。'
        : saved.configured
          ? '模型接口配置已保存。'
          : '配置已保存，但 Base URL 或 Model 尚未填写完整。'
    })
    if (refreshModelsAfter && !clearApiKey && saved.baseUrl) {
      await fetchModels(true)
    }
  } catch (error) {
    set(statusBannerAtom, {
      tone: 'danger',
      message: `保存配置失败：${error instanceof Error ? error.message : String(error)}`
    })
  } finally {
    set(savingConfigAtom, false)
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('optimizer.expertsUpdated', (payload) => {
      set(expertsDirAtom, payload.expertsDir)
      set(expertsAtom, payload.experts)
      set(diagnosticsAtom, payload.diagnostics)
      syncExpertSelection(payload.experts, read(runsByExpertAtom))
    }),
    plugin.on('optimizer.workspaceUpdated', (ws) => {
      syncWorkspace(ws)
    }),
    plugin.on('optimizer.clipboardLoaded', (payload) => {
      set(userInputAtom, payload.text)
      set(activeTabAtom, 'optimize')
      set(statusBannerAtom, { tone: 'neutral', message: '已从剪贴板导入待优化文本。' })
    }),
    on('workspace.changed', () => {
      void refreshWorkspace()
    }),
    on('agent.status.changed', () => {
      void refreshWorkspace()
    })
  )

  void refreshBootstrap()
}

function renderComposerControls(options: {
  selectedExpert: ExpertCardDto | null
  otherExperts: readonly ExpertCardDto[]
  compareTargetId: string
  config: ConfigSnapshotDto
  modelOptions: readonly { value: string; label: string }[]
  running: boolean
  comparing: boolean
  loadingModels: boolean
}) {
  const {
    selectedExpert,
    otherExperts,
    compareTargetId,
    config,
    modelOptions,
    running,
    comparing,
    loadingModels
  } = options
  const compareExpert =
    otherExperts.find((e) => e.id === compareTargetId) ?? otherExperts[0] ?? null
  const draft = read(userInputAtom)

  return (
    <Stack gap="xs">
      <Row justify="between" align="center">
        <Text size="xs" weight="semibold" muted>
          输入新需求
        </Text>
        {draft.trim().length > 0 ? (
          <Button
            size="xs"
            variant="ghost"
            icon="close"
            onPress={() => {
              set(userInputAtom, '')
              set(statusBannerAtom, null)
            }}
          >
            清空
          </Button>
        ) : null}
      </Row>

      <Textarea
        label="输入原始需求或草稿提示词"
        labelHidden
        rows={3}
        value={draft}
        placeholder="随时输入新需求或草稿（Ctrl+Enter 快捷优化）…"
        onChange={(val) => set(userInputAtom, val)}
        onSubmit={() => runOptimization()}
      />

      <Row gap="xs" align="center">
        <Box grow>
          <Select
            label="当前执行模型"
            labelHidden
            value={config.model}
            options={modelOptions}
            onChange={(val) => {
              void quickSelectModel(val)
            }}
          />
        </Box>
        <IconButton
          icon="refresh"
          label="刷新平台可用模型列表"
          variant="ghost"
          size="sm"
          disabled={loadingModels}
          onPress={() => fetchModels(true)}
        />
      </Row>

      <Row gap="xs" wrap>
        <Button
          size="sm"
          variant="solid"
          tone="accent"
          icon="zap"
          disabled={running || comparing || !selectedExpert}
          onPress={() => runOptimization()}
        >
          {running
            ? '优化中…'
            : selectedExpert
              ? `用「${selectedExpert.expertName}」优化`
              : '开始优化'}
        </Button>

        {compareExpert ? (
          <Button
            size="sm"
            variant="ghost"
            icon="layers"
            disabled={running || comparing}
            onPress={() => runOptimization(compareExpert.id, true)}
          >
            {comparing ? '对比生成中…' : `同题对比「${compareExpert.expertName}」`}
          </Button>
        ) : null}
      </Row>
    </Stack>
  )
}

function renderAuxiliarySections(run: OptimizationRunDto, workspace: WorkspaceSnapshotDto) {
  const { output, expert } = run
  const selectedTarget = resolveSelectedTarget(workspace)

  return (
    <Stack gap="xs">
      <Collapsible title="诊断与下一轮指令">
        <Stack gap="sm">
          <Stack gap="xs">
            <Text size="xs" weight="semibold">
              原始输入缺陷
            </Text>
            {output.diagnosis.flaws_detected.map((flaw, i) => (
              <Text key={`flaw-${i}`} size="xs" muted>
                • {flaw}
              </Text>
            ))}
          </Stack>

          {output.clarification_questions.length > 0 ? (
            <Stack gap="xs">
              <Separator />
              <Text size="xs" weight="semibold">
                高价值澄清追问
              </Text>
              {output.clarification_questions.map((q, i) => (
                <Text key={`q-${i}`} size="xs" muted>
                  {i + 1}. {q}
                </Text>
              ))}
            </Stack>
          ) : null}

          <Separator />
          <Row justify="between" align="center">
            <Text size="xs" weight="semibold">
              下一轮追问 / 验收指令
            </Text>
            <Button
              size="xs"
              variant="ghost"
              icon="copy"
              onPress={() => copyText(output.next_step_prompt, '下一轮追问')}
            >
              复制
            </Button>
          </Row>
          <Text size="xs" muted>
            {output.next_step_prompt}
          </Text>
        </Stack>
      </Collapsible>

      <Collapsible title={`专家法则溯源（${output.modifications.length} 条）`}>
        <Stack gap="sm">
          {output.modifications.map((mod, idx) => (
            <Stack key={`${mod.principle_id}-${idx}`} gap="xs">
              {idx > 0 ? <Separator /> : null}
              <Text size="xs" weight="semibold">
                {mod.principle_id} · {mod.principle_title}
              </Text>
              <Text size="xs">{mod.change_summary}</Text>
              <Text size="xs" muted>
                理由：{mod.why}
              </Text>
              <Text size="xs" muted>
                出处：{mod.source_ref}
              </Text>
            </Stack>
          ))}
        </Stack>
      </Collapsible>

      <Collapsible title={expert.addonTitle}>
        {renderExpertAddon({
          title: expert.addonTitle,
          addon: output.expert_addon,
          onCopy: (text, label) => copyText(text, label),
          onSend:
            selectedTarget?.kind === 'terminal'
              ? (text) => sendToAgent(text, false)
              : undefined
        })}
      </Collapsible>
    </Stack>
  )
}

function renderPromptBodySection(options: {
  run: OptimizationRunDto
  workspace: WorkspaceSnapshotDto
  compareExpert: ExpertCardDto | null
  comparing: boolean
  running: boolean
}) {
  const { run, workspace, compareExpert, comparing, running } = options
  const { output, expert } = run
  const selectedTarget = resolveSelectedTarget(workspace)
  const pendingConfirm = read(pendingChatConfirmAtom)
  const sending = read(sendingToAgentAtom)
  const confirmKey = selectedTarget ? `${run.runId}:${selectedTarget.id}` : ''
  const isConfirmingChat =
    selectedTarget?.kind === 'chat' && Boolean(confirmKey) && pendingConfirm === confirmKey

  const metaParts = [
    expert.handle,
    output.diagnosis.task_type,
    run.model,
    `${run.latencyMs}ms`,
    ...run.contextSummary
  ]

  return (
    <Stack gap="sm">
      <Stack gap="xs">
        <Heading level={3}>{expert.displayName}</Heading>
        <Text size="xs" muted>
          {metaParts.join(' · ')}
        </Text>
      </Stack>

      <CodeView
        code={output.optimized_prompt}
        language="markdown"
        label="当前选中提示词正文"
        wrap
        maxHeight="none"
      />

      <Row gap="xs" wrap align="center">
        <Button
          size="sm"
          variant="solid"
          tone="accent"
          icon="copy"
          onPress={() => copyText(output.optimized_prompt, `${expert.expertName} 优化提示词`)}
        >
          一键复制
        </Button>

        {selectedTarget?.kind === 'chat' ? (
          isConfirmingChat ? (
            <>
              <Button
                size="sm"
                variant="solid"
                tone="warning"
                icon="play"
                disabled={sending}
                onPress={() => sendToAgent(output.optimized_prompt, true)}
              >
                {sending ? '发送中…' : '确认发送到对话'}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={sending}
                onPress={() => set(pendingChatConfirmAtom, null)}
              >
                取消
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="outline"
              icon="agent"
              disabled={sending}
              onPress={() => set(pendingChatConfirmAtom, confirmKey)}
            >
              发送到当前对话
            </Button>
          )
        ) : selectedTarget?.kind === 'terminal' ? (
          <>
            <Button
              size="sm"
              variant="outline"
              icon="terminal"
              disabled={sending}
              onPress={() => sendToAgent(output.optimized_prompt, false)}
            >
              填入 Agent 输入框
            </Button>
            <Button
              size="sm"
              variant="ghost"
              icon="play"
              disabled={sending}
              onPress={() => sendToAgent(output.optimized_prompt, true)}
            >
              发送并执行
            </Button>
          </>
        ) : (
          <Button size="sm" variant="outline" icon="agent" disabled>
            发送到当前对话
          </Button>
        )}

        {compareExpert ? (
          <Button
            size="sm"
            variant="ghost"
            icon="layers"
            disabled={comparing || running}
            onPress={() => runOptimization(compareExpert.id, true, run.userInput)}
          >
            {comparing ? '对比中…' : `对比「${compareExpert.expertName}」`}
          </Button>
        ) : null}
      </Row>

      {isConfirmingChat && selectedTarget ? (
        <Text size="xs" tone="warning">
          将直接提交至「{selectedTarget.label}」（Orca 原生对话暂不支持仅填草稿）。
        </Text>
      ) : selectedTarget ? (
        <Text size="xs" muted>
          投递目标：{selectedTarget.label}
        </Text>
      ) : (
        <Row gap="xs" align="center">
          <Text size="xs" muted>
            未检测到活跃对话或终端。
          </Text>
          <Button size="xs" variant="ghost" icon="refresh" onPress={() => refreshWorkspace()}>
            刷新
          </Button>
        </Row>
      )}
    </Stack>
  )
}

export default function Panel() {
  const loading = read(loadingAtom)
  const running = read(runningAtom)
  const comparing = read(comparingAtom)
  const experts = read(expertsAtom)
  const diagnostics = read(diagnosticsAtom)
  const selectedId = read(selectedExpertIdAtom)
  const compareTargetId = read(compareExpertIdAtom)
  const activeTab = read(activeTabAtom)
  const config = read(configAtom)
  const modelCatalog = read(modelCatalogAtom)
  const modelFilter = read(modelFilterAtom).trim().toLowerCase()
  const loadingModels = read(loadingModelsAtom)
  const workspace = read(workspaceAtom)
  const runsByExpert = read(runsByExpertAtom)
  const history = read(historyAtom)
  const banner = read(statusBannerAtom)
  const preview = read(contextPreviewAtom)
  const selectedTargetId = read(selectedTargetIdAtom)

  const selectedExpert = experts.find((e) => e.id === selectedId) ?? experts[0] ?? null
  const otherExperts = experts.filter((e) => e.id !== selectedExpert?.id)
  const compareExpert =
    otherExperts.find((e) => e.id === compareTargetId) ?? otherExperts[0] ?? null
  const activeRun = selectedExpert ? (runsByExpert[selectedExpert.id] ?? null) : null

  const filteredModels = modelFilter
    ? modelCatalog.models.filter(
        (m) =>
          m.id.toLowerCase().includes(modelFilter) || m.label.toLowerCase().includes(modelFilter)
      )
    : modelCatalog.models
  const selectModelOptions = filteredModels.slice(0, 120).map((m) => ({
    value: m.id,
    label: m.label
  }))
  const currentCfgModel = read(cfgModelAtom).trim()
  const ensuredSettingsModelOptions =
    currentCfgModel && !selectModelOptions.some((o) => o.value === currentCfgModel)
      ? [{ value: currentCfgModel, label: `${currentCfgModel}（当前输入）` }, ...selectModelOptions]
      : selectModelOptions
  const quickModelOptions = modelCatalog.models.slice(0, 60).map((m) => ({
    value: m.id,
    label: m.label
  }))
  const ensuredQuickModelOptions =
    config.model && !quickModelOptions.some((o) => o.value === config.model)
      ? [{ value: config.model, label: config.model }, ...quickModelOptions]
      : quickModelOptions
  const needsRemoteKey = !config.hasApiKey && /^https:\/\//i.test(config.baseUrl)
  const targetOptions = workspace.targets.map((t) => ({ value: t.id, label: t.label }))

  const activeContextCount =
    Number(read(includeTreeAtom)) +
    Number(read(includeGitDiffAtom)) +
    Number(read(includeClipboardAtom))

  if (loading) {
    return (
      <Stack gap="md" align="center">
        <Spinner label="正在扫描 experts/ 思想包与工作区上下文…" />
        <Text size="xs" muted>
          正在加载专家引擎…
        </Text>
      </Stack>
    )
  }

  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Stack gap="none">
          <Heading level={2}>Prompt Optimizer</Heading>
          <Text size="xs" muted>
            {config.configured ? config.model : '未配置模型'}
            {workspace.displayName
              ? ` · ${workspace.displayName}${workspace.branch ? ` @ ${workspace.branch}` : ''}`
              : ''}
          </Text>
        </Stack>
        <Row gap="xs">
          <IconButton
            icon="refresh"
            label="重新扫描 experts/ 目录"
            variant="ghost"
            size="sm"
            onPress={() => reloadExperts()}
          />
          <IconButton
            icon="settings"
            label="接口配置"
            variant={activeTab === 'settings' ? 'outline' : 'ghost'}
            size="sm"
            onPress={() => set(activeTabAtom, activeTab === 'settings' ? 'optimize' : 'settings')}
          />
        </Row>
      </Row>

      {banner ? (
        <Callout tone={banner.tone}>
          <Text size="xs">{banner.message}</Text>
        </Callout>
      ) : null}

      {needsRemoteKey && activeTab !== 'settings' ? (
        <Callout tone="warning" title="尚未填写 API Key">
          <Row justify="between" align="center" gap="sm" wrap>
            <Text size="xs">
              当前接口：{config.baseUrl}，填入 Key 后即可拉取并选择 {config.model || '可用模型'}。
            </Text>
            <Button
              size="xs"
              variant="solid"
              tone="accent"
              onPress={() => set(activeTabAtom, 'settings')}
            >
              去填 Key 选模型
            </Button>
          </Row>
        </Callout>
      ) : null}

      {diagnostics.length > 0 ? (
        <Callout tone="warning" title={`检测到 ${diagnostics.length} 条专家包校验异常`}>
          <Stack gap="xs">
            {diagnostics.slice(0, 4).map((d, idx) => (
              <Text key={`diag-${idx}`} size="xs">
                [{d.fieldPath}] {d.message}
              </Text>
            ))}
          </Stack>
        </Callout>
      ) : null}

      <Tabs label="工作模式" value={activeTab} onChange={(val) => set(activeTabAtom, val)}>
        <Tab value="optimize" label="单流派优化" icon="lightbulb">
          <Stack gap="md">
            {/* 1. 顶部：可选的优化提示词流派列表 */}
            {experts.length === 0 ? (
              <EmptyState
                icon="warning"
                title="未发现有效专家思想包"
                description={`当前扫描目录：${read(expertsDirAtom)}`}
              >
                <Button size="sm" onPress={() => reloadExperts()}>
                  重新扫描
                </Button>
              </EmptyState>
            ) : (
              <Stack gap="xs">
                <Text size="xs" weight="semibold" muted>
                  可选流派
                </Text>
                <List label="专家流派列表">
                  {experts.map((expert) => {
                    const active = expert.id === selectedExpert?.id
                    const cachedRun = runsByExpert[expert.id]
                    const subtitle = cachedRun
                      ? `已生成 · ${cachedRun.output.diagnosis.task_type}`
                      : expert.whenToUse[0] ?? expert.tagline
                    return (
                      <ListItem
                        key={expert.id}
                        title={expert.displayName}
                        description={subtitle}
                        icon={active ? 'check' : 'lightbulb'}
                        current={active}
                        onPress={() => selectExpert(expert.id)}
                      >
                        <Text size="xs" muted>
                          {cachedRun ? '查看正文' : expert.handle}
                        </Text>
                      </ListItem>
                    )
                  })}
                </List>
              </Stack>
            )}

            <Separator />

            {/* 2. 常驻新需求输入框：随时发起下一条需求，不藏在折叠里 */}
            {selectedExpert
              ? renderComposerControls({
                  selectedExpert,
                  otherExperts,
                  compareTargetId,
                  config,
                  modelOptions: ensuredQuickModelOptions,
                  running,
                  comparing,
                  loadingModels
                })
              : null}

            {/* 3. 当前选中提示词的正文（生成后直接展示在输入框下方，视觉干净无嵌套） */}
            {running ? (
              <Stack gap="sm">
                <Separator />
                <Row gap="sm" align="center">
                  <Spinner label="正在调用模型并校验专家 Schema…" />
                  <Text size="xs" muted>
                    正在按单一专家思想包推演并校验法则溯源…
                  </Text>
                </Row>
              </Stack>
            ) : activeRun ? (
              <Stack gap="sm">
                <Separator />
                {renderPromptBodySection({
                  run: activeRun,
                  workspace,
                  compareExpert,
                  comparing,
                  running
                })}
              </Stack>
            ) : null}

            <Separator />

            {/* 4. 下方：其余辅助信息与操作（默认折叠，按需展开，减少视觉噪音） */}
            <Stack gap="xs">
              {activeRun ? renderAuxiliarySections(activeRun, workspace) : null}

              <Collapsible
                title={`Worktree 上下文与目标对话/终端${activeContextCount > 0 ? `（已选 ${activeContextCount} 项）` : ''}`}
              >
                <Stack gap="sm">
                  <Row justify="between" align="center" wrap>
                    <Text size="xs" muted>
                      {workspace.displayName
                        ? `${workspace.displayName}${workspace.branch ? ` @ ${workspace.branch}` : ''}`
                        : '当前未聚焦本地工作区'}
                    </Text>
                    <Button
                      size="xs"
                      variant="ghost"
                      icon="search"
                      onPress={() => previewContext()}
                    >
                      预检上下文
                    </Button>
                  </Row>

                  <Row gap="sm" wrap>
                    <Checkbox
                      label="项目目录树"
                      checked={read(includeTreeAtom)}
                      onChange={(checked) => set(includeTreeAtom, checked)}
                    />
                    <Checkbox
                      label="Git Diff"
                      checked={read(includeGitDiffAtom)}
                      onChange={(checked) => set(includeGitDiffAtom, checked)}
                    />
                    <Checkbox
                      label="剪贴板报错"
                      checked={read(includeClipboardAtom)}
                      onChange={(checked) => set(includeClipboardAtom, checked)}
                    />
                    <Checkbox
                      label="凭据自动脱敏"
                      checked={read(maskSecretsAtom)}
                      onChange={(checked) => set(maskSecretsAtom, checked)}
                    />
                  </Row>

                  {preview ? (
                    <Text size="xs" muted>
                      预检：目录树 {preview.treeLines} 行 · Git Diff {preview.gitDiffBytes} B ·
                      剪贴板 {preview.clipboardBytes} B
                      {preview.secretCount > 0 ? ` · 检出 ${preview.secretCount} 处凭据` : ''}
                    </Text>
                  ) : null}

                  <Textarea
                    label="补充上下文说明"
                    rows={2}
                    value={read(additionalNotesAtom)}
                    placeholder="粘贴报错堆栈、目标受众或技术栈约束（可选）…"
                    onChange={(val) => set(additionalNotesAtom, val)}
                  />

                  <Separator />

                  <Stack gap="xs">
                    <Row justify="between" align="center">
                      <Text size="xs" weight="semibold">
                        目标 Agent 对话 / 终端
                      </Text>
                      <IconButton
                        icon="refresh"
                        label="刷新目标会话列表"
                        variant="ghost"
                        size="sm"
                        onPress={() => refreshWorkspace()}
                      />
                    </Row>
                    {targetOptions.length > 0 ? (
                      <Select
                        label="目标 Agent 对话或终端"
                        labelHidden
                        value={selectedTargetId}
                        options={targetOptions}
                        onChange={(val) => {
                          set(selectedTargetIdAtom, val)
                          set(pendingChatConfirmAtom, null)
                        }}
                      />
                    ) : (
                      <Text size="xs" muted>
                        当前 Worktree 暂无活跃对话或终端，点击刷新即可重新检测。
                      </Text>
                    )}
                  </Stack>
                </Stack>
              </Collapsible>

              {selectedExpert ? (
                <Collapsible
                  title={`专家简介与适用时机（${selectedExpert.principleCount} 条法则）`}
                >
                  <Stack gap="xs">
                    <Text size="xs" weight="semibold">
                      {selectedExpert.expertName} ({selectedExpert.handle})
                    </Text>
                    <Text size="xs" muted>
                      {selectedExpert.roleBackground}
                    </Text>
                    <Text size="xs" muted>
                      风格标签：{selectedExpert.styleTags.join(' / ')}
                    </Text>
                    <Separator />
                    {selectedExpert.whenToUse.map((item, idx) => (
                      <Text key={`when-${idx}`} size="xs" muted>
                        • {item}
                      </Text>
                    ))}
                  </Stack>
                </Collapsible>
              ) : null}
            </Stack>
          </Stack>
        </Tab>

        <Tab value="compare" label="同题对比" icon="layers">
          <Stack gap="md">
            {otherExperts.length > 0 ? (
              <Stack gap="xs">
                <Text size="xs" weight="semibold" muted>
                  同题多流派独立推演（严格隔离上下文）
                </Text>
                <Row gap="xs" align="center">
                  <Box grow>
                    <Select
                      label="选择对比专家"
                      labelHidden
                      value={compareTargetId}
                      options={otherExperts.map((e) => ({
                        value: e.id,
                        label: `${e.displayName} (${e.handle})`
                      }))}
                      onChange={(val) => set(compareExpertIdAtom, val)}
                    />
                  </Box>
                  <Button
                    size="sm"
                    variant="solid"
                    tone="accent"
                    disabled={comparing || running || !compareTargetId}
                    onPress={() => runOptimization(compareTargetId, true)}
                  >
                    {comparing ? '生成中…' : '生成对比'}
                  </Button>
                </Row>
              </Stack>
            ) : null}

            {Object.values(runsByExpert).length === 0 ? (
              <EmptyState
                icon="layers"
                title="暂无同题对比结果"
                description="先在「单流派优化」生成一次结果，再点击「同题对比」即可对比不同专家流派的改写差异。"
              />
            ) : (
              <Stack gap="md">
                <Table
                  label="流派对比总览"
                  columns={[
                    { key: 'expert', label: '专家流派', width: 'md' },
                    { key: 'task', label: '诊断任务', width: 'sm' },
                    { key: 'rules', label: '命中法则', width: 'xs', hideBelow: 'sm' },
                    { key: 'latency', label: '耗时', width: 'xs', align: 'end' }
                  ]}
                  rows={Object.values(runsByExpert).map((run) => ({
                    key: run.expert.id,
                    cells: {
                      expert: run.expert.displayName,
                      task: run.output.diagnosis.task_type,
                      rules: run.output.modifications.map((m) => m.principle_id).join(', '),
                      latency: `${run.latencyMs}ms`
                    }
                  }))}
                />

                {Object.values(runsByExpert).map((run, idx) => (
                  <Stack key={`cmp-${run.expert.id}`} gap="sm">
                    {idx > 0 ? <Separator /> : null}
                    {renderPromptBodySection({
                      run,
                      workspace,
                      compareExpert: null,
                      comparing,
                      running
                    })}
                    {renderAuxiliarySections(run, workspace)}
                  </Stack>
                ))}
              </Stack>
            )}
          </Stack>
        </Tab>

        <Tab value="settings" label="接口与模型" icon="settings">
          <Stack gap="md">
            <Stack gap="sm">
              <Stack gap="xs">
                <Heading level={3}>OpenAI 兼容接口与模型</Heading>
                <Text size="xs" muted>
                  支持任意 OpenAI 兼容接口；API Key 加密存放在系统钥匙串（secrets:own）。
                </Text>
              </Stack>

              <Field
                label="Base URL"
                required
                description="默认 https://api.openai.com/v1，支持任意聚合站或完整 /chat/completions；本地模型支持 http://127.0.0.1:11434/v1"
              >
                <Input
                  label="Base URL"
                  labelHidden
                  value={read(cfgBaseUrlAtom)}
                  placeholder="https://api.openai.com/v1"
                  onChange={(val) => set(cfgBaseUrlAtom, val)}
                />
              </Field>

              <Field
                label="API Key"
                description={
                  config.apiKeySource === 'secrets'
                    ? '当前状态：已加密保存在 OS Keyring（留空则保持不变）'
                    : config.apiKeySource === 'env'
                      ? '当前状态：使用环境变量 OPENAI_API_KEY（可在此覆盖保存至 OS Keyring）'
                      : '当前状态：未设置，请粘贴你的 API Key（本地 Ollama 可留空）'
                }
              >
                <Input
                  label="API Key"
                  labelHidden
                  type="password"
                  value={read(cfgApiKeyInputAtom)}
                  placeholder="sk-... / hk-..."
                  onChange={(val) => set(cfgApiKeyInputAtom, val)}
                />
              </Field>

              <Row gap="xs" wrap>
                <Button
                  size="sm"
                  variant="solid"
                  tone="accent"
                  disabled={read(savingConfigAtom) || loadingModels}
                  onPress={() => saveConfig(false, true)}
                >
                  {read(savingConfigAtom) || loadingModels ? '保存并拉取中…' : '保存 Key 并拉取模型'}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  icon="refresh"
                  disabled={loadingModels}
                  onPress={() => fetchModels(true)}
                >
                  {loadingModels ? '拉取中…' : '仅刷新平台模型'}
                </Button>
                {config.apiKeySource === 'secrets' ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    tone="danger"
                    disabled={read(savingConfigAtom)}
                    onPress={() => saveConfig(true, false)}
                  >
                    清除已存 Key
                  </Button>
                ) : null}
              </Row>

              <Separator />

              <Field
                label="选择执行模型"
                required
                description={
                  modelCatalog.remoteCount > 0
                    ? `已从平台同步 ${modelCatalog.remoteCount} 个模型（共 ${modelCatalog.models.length} 个可选项）`
                    : '当前显示 2026 推荐模型预设；保存 Key 并拉取后可选择平台全部模型'
                }
              >
                <Stack gap="xs">
                  <Input
                    label="筛选模型"
                    labelHidden
                    type="search"
                    value={read(modelFilterAtom)}
                    placeholder="筛选模型关键词，例如 6.2 / sol / claude / deepseek"
                    onChange={(val) => set(modelFilterAtom, val)}
                  />
                  <Select
                    label="平台模型下拉选择"
                    labelHidden
                    value={currentCfgModel}
                    options={ensuredSettingsModelOptions}
                    onChange={(val) => set(cfgModelAtom, val)}
                  />
                  <Input
                    label="自定义模型 ID"
                    labelHidden
                    value={read(cfgModelAtom)}
                    placeholder="也可直接手填平台模型 ID，如 gpt-6.2-sol"
                    onChange={(val) => set(cfgModelAtom, val)}
                  />
                </Stack>
              </Field>

              <Field label="默认目标 Agent / 模型">
                <Input
                  label="默认目标 Agent"
                  labelHidden
                  value={read(cfgTargetModelAtom)}
                  placeholder="Claude Code / Codex / Cursor"
                  onChange={(val) => set(cfgTargetModelAtom, val)}
                />
              </Field>

              <Field
                label="自定义 experts/ 目录（可选）"
                description={`当前生效目录：${read(expertsDirAtom)}`}
              >
                <Input
                  label="experts 目录"
                  labelHidden
                  value={read(cfgExpertsDirAtom)}
                  placeholder="留空自动使用仓库或内置 experts/"
                  onChange={(val) => set(cfgExpertsDirAtom, val)}
                />
              </Field>

              <Row gap="xs">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={read(savingConfigAtom)}
                  onPress={() => saveConfig(false, false)}
                >
                  {read(savingConfigAtom) ? '保存中…' : '仅保存当前表单'}
                </Button>
              </Row>
            </Stack>

            <Separator />

            <Collapsible title={`最近优化记录（${history.length}）`}>
              {history.length === 0 ? (
                <Text size="xs" muted>
                  暂无历史记录。
                </Text>
              ) : (
                <Stack gap="xs">
                  {history.slice(0, 6).map((item) => (
                    <Row key={item.runId} justify="between" align="center" gap="xs">
                      <Stack gap="none">
                        <Text size="xs" weight="medium" truncate>
                          {item.userInput}
                        </Text>
                        <Text size="xs" muted>
                          {item.expert.displayName} · {item.output.diagnosis.task_type}
                        </Text>
                      </Stack>
                      <Button
                        size="xs"
                        variant="ghost"
                        onPress={() => {
                          set(runsByExpertAtom, {
                            ...read(runsByExpertAtom),
                            [item.expert.id]: item
                          })
                          set(userInputAtom, item.userInput)
                          set(selectedExpertIdAtom, item.expert.id)
                          set(activeTabAtom, 'optimize')
                        }}
                      >
                        查看
                      </Button>
                    </Row>
                  ))}
                  <Separator />
                  <Row justify="between" align="center">
                    <KeyValue
                      items={[
                        { label: '已载入专家数', value: experts.length },
                        {
                          label: '凭据保护',
                          value: config.secretsSupported ? 'OS Keyring' : 'Env/Local'
                        }
                      ]}
                    />
                    <Button
                      size="xs"
                      variant="ghost"
                      tone="danger"
                      onPress={() => {
                        void plugin.request('optimizer.clearHistory').then(() => {
                          set(historyAtom, [])
                          set(runsByExpertAtom, {})
                        })
                      }}
                    >
                      清空历史
                    </Button>
                  </Row>
                </Stack>
              )}
            </Collapsible>
          </Stack>
        </Tab>
      </Tabs>
    </Stack>
  )
}
