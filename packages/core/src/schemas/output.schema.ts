import { z } from 'zod'
import type { ExpertPackage } from './expert.schema.js'

export const DiagnosisSchema = z
  .object({
    task_type: z.string().trim().min(1),
    flaws_detected: z.array(z.string().trim().min(1)).min(1).max(3)
  })
  .strict()

export const ModificationSchema = z
  .object({
    principle_id: z.string().trim().min(1),
    principle_title: z.string().trim().min(1),
    change_summary: z.string().trim().min(1),
    why: z.string().trim().min(1),
    source_ref: z.string().trim().min(1)
  })
  .strict()

export const ExpertAddonSchema = z
  .object({
    module_type: z.string().trim().min(1),
    data: z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())])
  })
  .strict()

export const OptimizationOutputSchema = z
  .object({
    expert_id: z.string().trim().min(1),
    diagnosis: DiagnosisSchema,
    optimized_prompt: z.string().trim().min(1),
    modifications: z.array(ModificationSchema).min(1),
    clarification_questions: z.array(z.string().trim().min(1)).max(5),
    next_step_prompt: z.string().trim().min(1),
    expert_addon: ExpertAddonSchema
  })
  .strict()

export type OptimizationOutput = z.infer<typeof OptimizationOutputSchema>
export type Modification = z.infer<typeof ModificationSchema>
export type ExpertAddon = z.infer<typeof ExpertAddonSchema>

export function createBoundOutputSchema(expert: ExpertPackage) {
  const validPrincipleIds = new Set(expert.principlesFile.principles.map((p) => p.id))

  return OptimizationOutputSchema.superRefine((output, ctx) => {
    if (output.expert_id !== expert.id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expert_id'],
        message: `expected expert_id "${expert.id}", received "${output.expert_id}"`
      })
    }

    if (output.expert_addon.module_type !== expert.profile.addon_module) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expert_addon', 'module_type'],
        message: `expected module_type "${expert.profile.addon_module}", received "${output.expert_addon.module_type}"`
      })
    }

    output.modifications.forEach((mod, index) => {
      if (!validPrincipleIds.has(mod.principle_id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['modifications', index, 'principle_id'],
          message: `fabricated principle_id "${mod.principle_id}" not found in ${expert.id}/principles.json (valid: ${[...validPrincipleIds].join(', ')})`
        })
      }
    })
  })
}
