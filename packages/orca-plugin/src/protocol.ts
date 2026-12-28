export interface ExpertCardDto {
  id: string
  displayName: string
  expertName: string
  handle: string
  roleBackground: string
  tagline: string
  styleTags: string[]
  whenToUse: string[]
  addonModule: string
  addonTitle: string
  principleCount: number
  version: string
}

export interface ExpertDiagnosticDto {
  filePath: string
  fieldPath: string
  message: string
}

export interface AgentTargetDto {
  id: string
  kind: 'chat' | 'terminal'
  terminalId?: string
  sessionId?: string
  label: string
  agent: string | null
  state: 'working' | 'blocked' | 'waiting' | 'done' | 'terminal'
}

export interface WorkspaceSnapshotDto {
  workspaceId: string | null
  displayName: string | null
  branch: string | null
  path: string | null
  targets: AgentTargetDto[]
}

export interface ConfigSnapshotDto {
  baseUrl: string
  model: string
  targetModel: string
  expertsDir: string
  hasApiKey: boolean
  apiKeySource: 'secrets' | 'env' | 'none'
  secretsSupported: boolean
  configured: boolean
}

export interface ModelOptionDto {
  id: string
  label: string
  source: 'remote' | 'preset'
  ownedBy?: string
}

export interface ModelCatalogDto {
  models: ModelOptionDto[]
  remoteCount: number
  fetchedAt: number | null
  warning?: string
}

export interface ContextSelectionDto {
  includeTree: boolean
  includeGitDiff: boolean
  includeClipboard: boolean
  maskSecrets: boolean
}

export interface ContextPreviewDto {
  workspacePath: string | null
  treeLines: number
  gitDiffBytes: number
  clipboardBytes: number
  secretCount: number
  secretKinds: string[]
  warnings: string[]
}

export interface ModificationDto {
  principle_id: string
  principle_title: string
  change_summary: string
  why: string
  source_ref: string
}

export interface OptimizationOutputDto {
  expert_id: string
  diagnosis: {
    task_type: string
    flaws_detected: string[]
  }
  optimized_prompt: string
  modifications: ModificationDto[]
  clarification_questions: string[]
  next_step_prompt: string
  expert_addon: {
    module_type: string
    data: Record<string, unknown> | unknown[]
  }
}

export interface OptimizationRunDto {
  runId: string
  createdAt: number
  userInput: string
  targetModel: string
  expert: ExpertCardDto
  output: OptimizationOutputDto
  model: string
  latencyMs: number
  retried: boolean
  contextSummary: string[]
  maskedSecretsCount: number
}

export interface BootstrapStateDto {
  expertsDir: string
  experts: ExpertCardDto[]
  diagnostics: ExpertDiagnosticDto[]
  config: ConfigSnapshotDto
  modelCatalog: ModelCatalogDto
  workspace: WorkspaceSnapshotDto
  history: OptimizationRunDto[]
}

export interface ListModelsInputDto {
  baseUrl?: string
  apiKey?: string
  forceRefresh?: boolean
}

export interface OptimizeRunInputDto {
  expertId: string
  userInput: string
  targetModel?: string
  contextSelection: ContextSelectionDto
  additionalNotes?: string
}

export interface ConfigSaveInputDto {
  baseUrl: string
  model: string
  targetModel: string
  expertsDir: string
  apiKey?: string
  clearApiKey?: boolean
}

export interface SendToAgentInputDto {
  targetId: string
  kind: 'chat' | 'terminal'
  terminalId?: string
  sessionId?: string
  text: string
  enter: boolean
}

declare module 'orca' {
  interface PluginRequests {
    'optimizer.bootstrap': {
      output: BootstrapStateDto
    }
    'optimizer.reloadExperts': {
      output: {
        expertsDir: string
        experts: ExpertCardDto[]
        diagnostics: ExpertDiagnosticDto[]
      }
    }
    'optimizer.refreshWorkspace': {
      output: WorkspaceSnapshotDto
    }
    'optimizer.saveConfig': {
      input: ConfigSaveInputDto
      output: ConfigSnapshotDto
    }
    'optimizer.listModels': {
      input: ListModelsInputDto
      output: ModelCatalogDto
    }
    'optimizer.setModel': {
      input: { model: string }
      output: ConfigSnapshotDto
    }
    'optimizer.previewContext': {
      input: ContextSelectionDto
      output: ContextPreviewDto
    }
    'optimizer.run': {
      input: OptimizeRunInputDto
      output: OptimizationRunDto
    }
    'optimizer.copyText': {
      input: { text: string }
      output: { ok: boolean; error?: string }
    }
    'optimizer.sendToAgent': {
      input: SendToAgentInputDto
      output: { accepted: boolean; kind: 'chat' | 'terminal'; targetId: string; enter: boolean }
    }
    'optimizer.clearHistory': {
      output: { ok: true }
    }
  }

  interface PluginPanelEvents {
    'optimizer.expertsUpdated': {
      expertsDir: string
      experts: ExpertCardDto[]
      diagnostics: ExpertDiagnosticDto[]
    }
    'optimizer.workspaceUpdated': WorkspaceSnapshotDto
    'optimizer.clipboardLoaded': { text: string }
  }
}
