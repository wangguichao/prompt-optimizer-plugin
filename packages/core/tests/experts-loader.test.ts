import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ExpertValidationError,
  loadExpertsRegistry,
  scanExpertsDirectory
} from '../src/index.js'

const REPO_EXPERTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../experts'
)

const tempDirs: string[] = []

async function createTempExpertsCopy(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'prompt-opt-experts-'))
  tempDirs.push(dir)
  await cp(REPO_EXPERTS_DIR, dir, { recursive: true })
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('loadExpertsRegistry', () => {
  it('loads and validates the real repository experts directory', async () => {
    const registry = await loadExpertsRegistry(REPO_EXPERTS_DIR)

    expect(registry.baseContract).toContain('Prompt Optimizer Base Contract')
    expect([...registry.experts.keys()].sort()).toEqual(['lijigang', 'poteto'])

    const poteto = registry.experts.get('poteto')
    expect(poteto?.profile.addon_module).toBe('reframe_vocabulary')
    expect(poteto?.principlesFile.principles.length).toBe(12)

    const lijigang = registry.experts.get('lijigang')
    expect(lijigang?.profile.addon_module).toBe('lisp_blueprint')
    expect(lijigang?.principlesFile.principles.length).toBe(7)
  })

  it('auto-discovers a newly dropped expert folder without code changes', async () => {
    const dir = await createTempExpertsCopy()
    const newExpertDir = path.join(dir, 'socrates')
    await mkdir(newExpertDir, { recursive: true })

    await writeFile(
      path.join(newExpertDir, 'profile.yaml'),
      [
        'id: socrates',
        'display_name: "反诘派 · 苏格拉底"',
        'expert_name: "Socrates"',
        'handle: "@socrates"',
        'role_background: "古希腊哲人"',
        'tagline: "通过连环追问暴露隐含假设"',
        'style_tags:',
        '  - "反诘"',
        'when_to_use:',
        '  - "需求充满隐含假设时"',
        'addon_module: "assumption_tree"',
        'addon_title: "隐含假设反诘树"',
        'model_config:',
        '  temperature: 0.5',
        '  max_tokens: 1024',
        '  prefer_concise: true'
      ].join('\n'),
      'utf8'
    )
    await writeFile(
      path.join(newExpertDir, 'persona_prompt.md'),
      '# 苏格拉底反诘引擎\n\n通过连续追问定义、边界与反例，帮助用户澄清模糊需求中的隐含前提。',
      'utf8'
    )
    await writeFile(
      path.join(newExpertDir, 'principles.json'),
      JSON.stringify(
        {
          expert_id: 'socrates',
          version: '1.0.0',
          principles: [
            {
              id: 'SOCRATES-01',
              title: '先界定核心概念',
              principle: '在给出答案前先界定关键术语的精确外延。',
              anti_pattern: '带着含糊词语直接推演结论。',
              trigger_signals: ['概念含糊'],
              rewrite_operator: '要求先定义核心概念与成功标准。',
              source: 'Socratic Method'
            }
          ]
        },
        null,
        2
      ),
      'utf8'
    )

    const registry = await loadExpertsRegistry(dir)
    expect([...registry.experts.keys()].sort()).toEqual(['lijigang', 'poteto', 'socrates'])
  })

  it('rejects a broken principles.json field with precise file and field diagnostics', async () => {
    const dir = await createTempExpertsCopy()
    const principlesPath = path.join(dir, 'poteto', 'principles.json')
    const parsed = JSON.parse(await readFile(principlesPath, 'utf8')) as {
      expert_id: string
      version: string
      principles: Array<Record<string, unknown>>
    }
    parsed.principles[0] = {
      ...parsed.principles[0],
      id: 'invalid_id',
      trigger_signals: []
    }
    await writeFile(principlesPath, JSON.stringify(parsed, null, 2), 'utf8')

    await expect(loadExpertsRegistry(dir)).rejects.toThrowError(ExpertValidationError)

    const scan = await scanExpertsDirectory(dir)
    expect(scan.experts.has('poteto')).toBe(false)
    expect(scan.experts.has('lijigang')).toBe(true)
    expect(scan.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          filePath: principlesPath,
          fieldPath: 'principles.0.id'
        }),
        expect.objectContaining({
          filePath: principlesPath,
          fieldPath: 'principles.0.trigger_signals'
        })
      ])
    )
  })

  it('rejects duplicate principle ids and folder/id mismatches', async () => {
    const dir = await createTempExpertsCopy()
    const principlesPath = path.join(dir, 'lijigang', 'principles.json')
    const parsed = JSON.parse(await readFile(principlesPath, 'utf8')) as {
      expert_id: string
      version: string
      principles: Array<Record<string, unknown>>
    }
    parsed.expert_id = 'wrong_id'
    parsed.principles.push({ ...parsed.principles[0]! })
    await writeFile(principlesPath, JSON.stringify(parsed, null, 2), 'utf8')

    const scan = await scanExpertsDirectory(dir)
    expect(scan.issues.some((i) => i.fieldPath === 'expert_id')).toBe(true)
    expect(scan.issues.some((i) => i.message.includes('duplicate principle id'))).toBe(true)
  })
})
