import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { parse as parseYaml } from 'yaml'
import type { ZodError } from 'zod'
import { ExpertValidationError, type ValidationIssue } from '../errors.js'
import {
  BaseContractSchema,
  ExpertProfileSchema,
  PersonaPromptSchema,
  PrinciplesFileSchema,
  type ExpertPackage
} from '../schemas/expert.schema.js'

export const BASE_CONTRACT_FILENAME = '_base_contract.md'
export const PROFILE_FILENAME = 'profile.yaml'
export const PERSONA_FILENAME = 'persona_prompt.md'
export const PRINCIPLES_FILENAME = 'principles.json'

export interface ExpertsRegistry {
  readonly expertsDir: string
  readonly baseContract: string
  readonly experts: ReadonlyMap<string, ExpertPackage>
}

export interface ExpertsScanResult {
  readonly expertsDir: string
  readonly baseContract: string | null
  readonly experts: ReadonlyMap<string, ExpertPackage>
  readonly issues: readonly ValidationIssue[]
}

function formatZodIssues(filePath: string, error: ZodError): ValidationIssue[] {
  return error.issues.map((issue) => ({
    filePath,
    fieldPath: issue.path.length > 0 ? issue.path.join('.') : '(root)',
    message: issue.message
  }))
}

async function readRequiredUtf8(filePath: string, issues: ValidationIssue[]): Promise<string | null> {
  try {
    return await readFile(filePath, 'utf8')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    issues.push({
      filePath,
      fieldPath: '(file)',
      message: code === 'ENOENT' ? 'required file is missing' : `failed to read file: ${String(error)}`
    })
    return null
  }
}

async function loadSingleExpert(
  expertDir: string,
  folderName: string
): Promise<{ pkg: ExpertPackage | null; issues: ValidationIssue[] }> {
  const issues: ValidationIssue[] = []
  const profilePath = path.join(expertDir, PROFILE_FILENAME)
  const personaPath = path.join(expertDir, PERSONA_FILENAME)
  const principlesPath = path.join(expertDir, PRINCIPLES_FILENAME)

  const [profileRaw, personaRaw, principlesRaw] = await Promise.all([
    readRequiredUtf8(profilePath, issues),
    readRequiredUtf8(personaPath, issues),
    readRequiredUtf8(principlesPath, issues)
  ])

  let parsedProfile: unknown
  if (profileRaw !== null) {
    try {
      parsedProfile = parseYaml(profileRaw)
    } catch (error) {
      issues.push({
        filePath: profilePath,
        fieldPath: '(yaml)',
        message: `invalid YAML syntax: ${error instanceof Error ? error.message : String(error)}`
      })
    }
  }

  let parsedPrinciples: unknown
  if (principlesRaw !== null) {
    try {
      parsedPrinciples = JSON.parse(principlesRaw)
    } catch (error) {
      issues.push({
        filePath: principlesPath,
        fieldPath: '(json)',
        message: `invalid JSON syntax: ${error instanceof Error ? error.message : String(error)}`
      })
    }
  }

  const profileResult = parsedProfile !== undefined ? ExpertProfileSchema.safeParse(parsedProfile) : null
  if (profileResult && !profileResult.success) {
    issues.push(...formatZodIssues(profilePath, profileResult.error))
  }

  const personaResult = personaRaw !== null ? PersonaPromptSchema.safeParse(personaRaw) : null
  if (personaResult && !personaResult.success) {
    issues.push(...formatZodIssues(personaPath, personaResult.error))
  }

  const principlesResult =
    parsedPrinciples !== undefined ? PrinciplesFileSchema.safeParse(parsedPrinciples) : null
  if (principlesResult && !principlesResult.success) {
    issues.push(...formatZodIssues(principlesPath, principlesResult.error))
  }

  const rawProfileId =
    parsedProfile && typeof parsedProfile === 'object' && 'id' in parsedProfile
      ? (parsedProfile as Record<string, unknown>).id
      : undefined
  if (typeof rawProfileId === 'string' && rawProfileId.trim() !== folderName) {
    issues.push({
      filePath: profilePath,
      fieldPath: 'id',
      message: `profile id "${rawProfileId.trim()}" does not match directory name "${folderName}"`
    })
  }

  const rawPrinciplesExpertId =
    parsedPrinciples && typeof parsedPrinciples === 'object' && 'expert_id' in parsedPrinciples
      ? (parsedPrinciples as Record<string, unknown>).expert_id
      : undefined
  if (typeof rawPrinciplesExpertId === 'string' && rawPrinciplesExpertId.trim() !== folderName) {
    issues.push({
      filePath: principlesPath,
      fieldPath: 'expert_id',
      message: `principles expert_id "${rawPrinciplesExpertId.trim()}" does not match directory name "${folderName}"`
    })
  }

  if (issues.length > 0 || !profileResult?.success || !personaResult?.success || !principlesResult?.success) {
    return { pkg: null, issues }
  }

  return {
    pkg: {
      id: folderName,
      dirPath: expertDir,
      profile: profileResult.data,
      personaPrompt: personaResult.data,
      principlesFile: principlesResult.data
    },
    issues: []
  }
}

export async function scanExpertsDirectory(expertsDir: string): Promise<ExpertsScanResult> {
  const resolvedDir = path.resolve(expertsDir)
  const issues: ValidationIssue[] = []
  const experts = new Map<string, ExpertPackage>()

  try {
    const dirStat = await stat(resolvedDir)
    if (!dirStat.isDirectory()) {
      issues.push({
        filePath: resolvedDir,
        fieldPath: '(dir)',
        message: 'experts path is not a directory'
      })
      return { expertsDir: resolvedDir, baseContract: null, experts, issues }
    }
  } catch {
    issues.push({
      filePath: resolvedDir,
      fieldPath: '(dir)',
      message: 'experts directory does not exist'
    })
    return { expertsDir: resolvedDir, baseContract: null, experts, issues }
  }

  const baseContractPath = path.join(resolvedDir, BASE_CONTRACT_FILENAME)
  const baseContractRaw = await readRequiredUtf8(baseContractPath, issues)
  let baseContract: string | null = null
  if (baseContractRaw !== null) {
    const contractResult = BaseContractSchema.safeParse(baseContractRaw)
    if (contractResult.success) {
      baseContract = contractResult.data
    } else {
      issues.push(...formatZodIssues(baseContractPath, contractResult.error))
    }
  }

  const entries = await readdir(resolvedDir, { withFileTypes: true })
  const expertFolders = entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_') && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b))

  for (const folderName of expertFolders) {
    const { pkg, issues: expertIssues } = await loadSingleExpert(
      path.join(resolvedDir, folderName),
      folderName
    )
    issues.push(...expertIssues)
    if (pkg) {
      experts.set(pkg.id, pkg)
    }
  }

  if (expertFolders.length === 0) {
    issues.push({
      filePath: resolvedDir,
      fieldPath: '(dir)',
      message: 'no expert package directories found'
    })
  }

  return { expertsDir: resolvedDir, baseContract, experts, issues }
}

export async function loadExpertsRegistry(expertsDir: string): Promise<ExpertsRegistry> {
  const result = await scanExpertsDirectory(expertsDir)
  if (result.issues.length > 0 || result.baseContract === null) {
    throw new ExpertValidationError(
      `Failed to validate experts directory "${result.expertsDir}" (${result.issues.length} issue(s))`,
      result.issues
    )
  }

  return {
    expertsDir: result.expertsDir,
    baseContract: result.baseContract,
    experts: result.experts
  }
}
