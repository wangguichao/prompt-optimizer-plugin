import { ExpertNotFoundError, OutputValidationError, type ValidationIssue } from './errors.js'
import { loadExpertsRegistry, type ExpertsRegistry } from './loader/experts-loader.js'
import {
  extractJsonObjectString,
  OpenAiCompatibleClient,
  type FetchLike,
  type LlmProvider,
  type LlmUsage
} from './llm/openai-client.js'
import { composeOptimizationMessages, type ChatMessage } from './prompt/composer.js'
import {
  toExpertSummary,
  type ExpertPackage,
  type ExpertSummary
} from './schemas/expert.schema.js'
import {
  LlmClientConfigSchema,
  OptimizeRequestSchema,
  type LlmClientConfig,
  type OptimizeRequest
} from './schemas/input.schema.js'
import { createBoundOutputSchema, type OptimizationOutput } from './schemas/output.schema.js'

export interface OptimizationRunResult {
  readonly expert: ExpertSummary
  readonly output: OptimizationOutput
  readonly model: string
  readonly latencyMs: number
  readonly retried: boolean
  readonly usage?: LlmUsage
}

export interface OptimizeOptions {
  readonly llmConfig?: LlmClientConfig
  readonly provider?: LlmProvider
  readonly fetchImpl?: FetchLike
  readonly signal?: AbortSignal
}

export interface ComparisonEntry {
  readonly expertId: string
  readonly ok: boolean
  readonly result?: OptimizationRunResult
  readonly error?: string
}

export class PromptOptimizerEngine {
  private readonly registry: ExpertsRegistry

  constructor(registry: ExpertsRegistry) {
    this.registry = registry
  }

  static async fromDirectory(expertsDir: string): Promise<PromptOptimizerEngine> {
    const registry = await loadExpertsRegistry(expertsDir)
    return new PromptOptimizerEngine(registry)
  }

  get expertsDir(): string {
    return this.registry.expertsDir
  }

  get baseContract(): string {
    return this.registry.baseContract
  }

  listExperts(): ExpertSummary[] {
    return [...this.registry.experts.values()].map(toExpertSummary)
  }

  getExpert(expertId: string): ExpertPackage {
    const expert = this.registry.experts.get(expertId)
    if (!expert) {
      throw new ExpertNotFoundError(expertId, [...this.registry.experts.keys()])
    }
    return expert
  }

  buildMessages(request: OptimizeRequest): readonly ChatMessage[] {
    const validatedRequest = OptimizeRequestSchema.parse(request)
    const expert = this.getExpert(validatedRequest.expertId)
    return composeOptimizationMessages({
      baseContract: this.registry.baseContract,
      expert,
      request: validatedRequest
    })
  }

  async optimize(
    request: OptimizeRequest,
    options: OptimizeOptions
  ): Promise<OptimizationRunResult> {
    const validatedRequest = OptimizeRequestSchema.parse(request)
    const expert = this.getExpert(validatedRequest.expertId)
    const outputSchema = createBoundOutputSchema(expert)

    let provider: LlmProvider
    let maxRetries = 1
    if (options.provider) {
      provider = options.provider
    } else if (options.llmConfig) {
      const validatedConfig = LlmClientConfigSchema.parse(options.llmConfig)
      maxRetries = validatedConfig.maxRetries ?? 1
      provider = new OpenAiCompatibleClient(validatedConfig, options.fetchImpl)
    } else {
      throw new Error('optimize() requires either options.provider or options.llmConfig')
    }

    const baseMessages = composeOptimizationMessages({
      baseContract: this.registry.baseContract,
      expert,
      request: validatedRequest
    })

    let messages: ChatMessage[] = [...baseMessages]
    const startedAt = Date.now()
    let attempt = 0

    for (;;) {
      const completion = await provider.complete({
        messages,
        temperature: expert.profile.model_config.temperature,
        maxTokens: expert.profile.model_config.max_tokens,
        ...(options.signal ? { signal: options.signal } : {})
      })

      const parsedValidation = validateModelResponse(completion.content, outputSchema)
      if (parsedValidation.ok) {
        return {
          expert: toExpertSummary(expert),
          output: parsedValidation.data,
          model: completion.model,
          latencyMs: Date.now() - startedAt,
          retried: attempt > 0,
          ...(completion.usage ? { usage: completion.usage } : {})
        }
      }

      if (attempt >= maxRetries) {
        throw new OutputValidationError(
          `Model output failed schema validation for expert "${expert.id}" after ${attempt + 1} attempt(s)`,
          parsedValidation.issues,
          completion.content
        )
      }

      attempt += 1
      const correctionPrompt = [
        '上一次输出未通过严格的 Schema 校验，请修复以下问题并只返回合法的单个 JSON 对象：',
        ...parsedValidation.issues.map((issue) => `- ${issue.fieldPath}: ${issue.message}`)
      ].join('\n')

      messages = [
        ...baseMessages,
        { role: 'assistant', content: completion.content },
        { role: 'user', content: correctionPrompt }
      ]
    }
  }

  async compare(
    expertIds: readonly string[],
    baseRequest: Omit<OptimizeRequest, 'expertId'>,
    options: OptimizeOptions
  ): Promise<ComparisonEntry[]> {
    const uniqueIds = [...new Set(expertIds)]
    return Promise.all(
      uniqueIds.map(async (expertId): Promise<ComparisonEntry> => {
        try {
          const result = await this.optimize({ ...baseRequest, expertId }, options)
          return { expertId, ok: true, result }
        } catch (error) {
          return {
            expertId,
            ok: false,
            error: error instanceof Error ? error.message : String(error)
          }
        }
      })
    )
  }
}

function validateModelResponse(
  rawContent: string,
  schema: ReturnType<typeof createBoundOutputSchema>
): { ok: true; data: OptimizationOutput } | { ok: false; issues: ValidationIssue[] } {
  const jsonCandidate = extractJsonObjectString(rawContent)
  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(jsonCandidate)
  } catch (error) {
    return {
      ok: false,
      issues: [
        {
          filePath: '(model-output)',
          fieldPath: '(json)',
          message: `invalid JSON: ${error instanceof Error ? error.message : String(error)}`
        }
      ]
    }
  }

  const result = schema.safeParse(parsedJson)
  if (!result.success) {
    return {
      ok: false,
      issues: result.error.issues.map((issue) => ({
        filePath: '(model-output)',
        fieldPath: issue.path.length > 0 ? issue.path.join('.') : '(root)',
        message: issue.message
      }))
    }
  }

  return { ok: true, data: result.data }
}
