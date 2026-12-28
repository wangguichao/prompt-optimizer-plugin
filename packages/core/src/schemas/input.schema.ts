import { z } from 'zod'
import { ExpertIdSchema } from './expert.schema.js'

export const ContextAttachmentSchema = z
  .object({
    directoryTree: z.string().max(16_000).optional(),
    gitDiff: z.string().max(24_000).optional(),
    clipboardText: z.string().max(16_000).optional(),
    additionalNotes: z.string().max(16_000).optional()
  })
  .strict()

export const OptimizeRequestSchema = z
  .object({
    expertId: ExpertIdSchema,
    userInput: z.string().trim().min(1, 'userInput cannot be empty').max(32_000),
    targetModel: z.string().trim().max(120).optional(),
    context: ContextAttachmentSchema.optional()
  })
  .strict()

export const LlmClientConfigSchema = z
  .object({
    baseUrl: z.string().trim().min(1, 'baseUrl is required'),
    apiKey: z.string().trim().optional(),
    model: z.string().trim().min(1, 'model is required'),
    timeoutMs: z.number().int().min(1_000).max(120_000).optional(),
    maxRetries: z.number().int().min(0).max(2).optional(),
    maxResponseBytes: z.number().int().min(4_096).max(1_048_576).optional()
  })
  .strict()

export type ContextAttachment = z.infer<typeof ContextAttachmentSchema>
export type OptimizeRequest = z.infer<typeof OptimizeRequestSchema>
export type LlmClientConfig = z.infer<typeof LlmClientConfigSchema>
