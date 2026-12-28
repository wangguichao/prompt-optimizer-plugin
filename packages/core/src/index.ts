export {
  ExpertNotFoundError,
  ExpertValidationError,
  LlmRequestError,
  OutputValidationError,
  type ValidationIssue
} from './errors.js'

export {
  BaseContractSchema,
  ExpertIdSchema,
  ExpertProfileSchema,
  ModelConfigSchema,
  PersonaPromptSchema,
  PrincipleItemSchema,
  PrinciplesFileSchema,
  toExpertSummary,
  type ExpertPackage,
  type ExpertProfile,
  type ExpertSummary,
  type PrincipleItem,
  type PrinciplesFile
} from './schemas/expert.schema.js'

export {
  ContextAttachmentSchema,
  LlmClientConfigSchema,
  OptimizeRequestSchema,
  type ContextAttachment,
  type LlmClientConfig,
  type OptimizeRequest
} from './schemas/input.schema.js'

export {
  createBoundOutputSchema,
  DiagnosisSchema,
  ExpertAddonSchema,
  ModificationSchema,
  OptimizationOutputSchema,
  type ExpertAddon,
  type Modification,
  type OptimizationOutput
} from './schemas/output.schema.js'

export {
  BASE_CONTRACT_FILENAME,
  loadExpertsRegistry,
  PERSONA_FILENAME,
  PRINCIPLES_FILENAME,
  PROFILE_FILENAME,
  scanExpertsDirectory,
  type ExpertsRegistry,
  type ExpertsScanResult
} from './loader/experts-loader.js'

export {
  composeOptimizationMessages,
  type ChatMessage,
  type ComposeMessagesInput
} from './prompt/composer.js'

export {
  maskPotentialSecrets,
  scanPotentialSecrets,
  type SecretFinding
} from './prompt/secret-scanner.js'

export {
  extractJsonObjectString,
  fetchAvailableModels,
  isPrivateOrLoopbackHost,
  OpenAiCompatibleClient,
  resolveChatCompletionsUrl,
  resolveModelsUrl,
  type FetchLike,
  type LlmCompletionRequest,
  type LlmCompletionResponse,
  type LlmProvider,
  type LlmUsage,
  type RemoteModelInfo
} from './llm/openai-client.js'

export {
  PromptOptimizerEngine,
  type ComparisonEntry,
  type OptimizationRunResult,
  type OptimizeOptions
} from './engine.js'
