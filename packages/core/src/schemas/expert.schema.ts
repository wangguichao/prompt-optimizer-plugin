import { z } from 'zod'

export const ExpertIdSchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'must be lowercase alphanumeric with optional - or _')

export const ModelConfigSchema = z
  .object({
    temperature: z.number().min(0).max(2),
    max_tokens: z.number().int().min(128).max(32768),
    prefer_concise: z.boolean()
  })
  .strict()

export const ExpertProfileSchema = z
  .object({
    id: ExpertIdSchema,
    display_name: z.string().trim().min(1),
    expert_name: z.string().trim().min(1),
    handle: z.string().trim().min(1),
    role_background: z.string().trim().min(1),
    tagline: z.string().trim().min(1),
    style_tags: z.array(z.string().trim().min(1)).min(1).max(8),
    when_to_use: z.array(z.string().trim().min(1)).min(1).max(8),
    addon_module: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9_]{1,63}$/, 'addon_module must be snake_case'),
    addon_title: z.string().trim().min(1),
    model_config: ModelConfigSchema
  })
  .strict()

export const PrincipleItemSchema = z
  .object({
    id: z
      .string()
      .trim()
      .regex(/^[A-Z0-9]+-[0-9]{2,}$/, 'principle id must match PREFIX-NN format (e.g. POTETO-01)'),
    title: z.string().trim().min(1),
    principle: z.string().trim().min(1),
    anti_pattern: z.string().trim().min(1),
    trigger_signals: z.array(z.string().trim().min(1)).min(1),
    rewrite_operator: z.string().trim().min(1),
    source: z.string().trim().min(1)
  })
  .strict()

export const PrinciplesFileSchema = z
  .object({
    expert_id: ExpertIdSchema,
    version: z
      .string()
      .trim()
      .regex(/^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$/, 'version must follow semver (e.g. 1.0.0)'),
    principles: z.array(PrincipleItemSchema).min(1)
  })
  .strict()
  .superRefine((data, ctx) => {
    const seen = new Set<string>()
    data.principles.forEach((item, index) => {
      if (seen.has(item.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['principles', index, 'id'],
          message: `duplicate principle id "${item.id}"`
        })
      }
      seen.add(item.id)
    })
  })

export const PersonaPromptSchema = z
  .string()
  .trim()
  .min(40, 'persona_prompt.md must contain at least 40 non-whitespace characters')

export const BaseContractSchema = z
  .string()
  .trim()
  .min(40, '_base_contract.md must contain at least 40 non-whitespace characters')

export type ExpertProfile = z.infer<typeof ExpertProfileSchema>
export type PrincipleItem = z.infer<typeof PrincipleItemSchema>
export type PrinciplesFile = z.infer<typeof PrinciplesFileSchema>

export interface ExpertPackage {
  readonly id: string
  readonly dirPath: string
  readonly profile: ExpertProfile
  readonly personaPrompt: string
  readonly principlesFile: PrinciplesFile
}

export interface ExpertSummary {
  readonly id: string
  readonly displayName: string
  readonly expertName: string
  readonly handle: string
  readonly roleBackground: string
  readonly tagline: string
  readonly styleTags: readonly string[]
  readonly whenToUse: readonly string[]
  readonly addonModule: string
  readonly addonTitle: string
  readonly principleCount: number
  readonly version: string
}

export function toExpertSummary(pkg: ExpertPackage): ExpertSummary {
  return {
    id: pkg.id,
    displayName: pkg.profile.display_name,
    expertName: pkg.profile.expert_name,
    handle: pkg.profile.handle,
    roleBackground: pkg.profile.role_background,
    tagline: pkg.profile.tagline,
    styleTags: [...pkg.profile.style_tags],
    whenToUse: [...pkg.profile.when_to_use],
    addonModule: pkg.profile.addon_module,
    addonTitle: pkg.profile.addon_title,
    principleCount: pkg.principlesFile.principles.length,
    version: pkg.principlesFile.version
  }
}
