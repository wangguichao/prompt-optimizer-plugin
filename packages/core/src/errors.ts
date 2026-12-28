export interface ValidationIssue {
  readonly filePath: string
  readonly fieldPath: string
  readonly message: string
}

export class ExpertValidationError extends Error {
  readonly code = 'EXPERT_VALIDATION_ERROR' as const
  readonly issues: readonly ValidationIssue[]

  constructor(message: string, issues: readonly ValidationIssue[]) {
    const details = issues
      .map((issue) => `  - [${issue.filePath}] ${issue.fieldPath}: ${issue.message}`)
      .join('\n')
    super(details ? `${message}\n${details}` : message)
    this.name = 'ExpertValidationError'
    this.issues = issues
  }
}

export class ExpertNotFoundError extends Error {
  readonly code = 'EXPERT_NOT_FOUND' as const
  readonly expertId: string

  constructor(expertId: string, availableIds: readonly string[]) {
    super(
      `Expert "${expertId}" not found. Available experts: ${availableIds.length > 0 ? availableIds.join(', ') : '(none)'}`
    )
    this.name = 'ExpertNotFoundError'
    this.expertId = expertId
  }
}

export class LlmRequestError extends Error {
  readonly code = 'LLM_REQUEST_ERROR' as const
  readonly status?: number
  readonly retryable: boolean

  constructor(message: string, options?: { status?: number; retryable?: boolean; cause?: unknown }) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined)
    this.name = 'LlmRequestError'
    if (options?.status !== undefined) {
      this.status = options.status
    }
    this.retryable = options?.retryable ?? false
  }
}

export class OutputValidationError extends Error {
  readonly code = 'OUTPUT_VALIDATION_ERROR' as const
  readonly issues: readonly ValidationIssue[]
  readonly rawOutput: string

  constructor(message: string, issues: readonly ValidationIssue[], rawOutput: string) {
    const details = issues.map((issue) => `  - ${issue.fieldPath}: ${issue.message}`).join('\n')
    super(details ? `${message}\n${details}` : message)
    this.name = 'OutputValidationError'
    this.issues = issues
    this.rawOutput = rawOutput
  }
}
