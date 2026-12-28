import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  composeOptimizationMessages,
  loadExpertsRegistry,
  maskPotentialSecrets,
  scanPotentialSecrets
} from '../src/index.js'

const REPO_EXPERTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../experts'
)

describe('composeOptimizationMessages', () => {
  it('strictly isolates single expert package without cross-expert leakage', async () => {
    const registry = await loadExpertsRegistry(REPO_EXPERTS_DIR)
    const poteto = registry.experts.get('poteto')!
    const lijigang = registry.experts.get('lijigang')!

    const potetoMessages = composeOptimizationMessages({
      baseContract: registry.baseContract,
      expert: poteto,
      request: {
        expertId: 'poteto',
        userInput: '帮我优化一下闪退',
        targetModel: 'Claude Code',
        context: {
          directoryTree: 'src/\n  index.ts',
          gitDiff: '+ const x = null!.foo'
        }
      }
    })

    const potetoSystem = potetoMessages[0]!.content
    const potetoUser = potetoMessages[1]!.content
    expect(potetoSystem).toContain('POTETO-05')
    expect(potetoSystem).toContain('reframe_vocabulary')
    expect(potetoSystem).not.toContain('LIJIGANG-01')
    expect(potetoSystem).not.toContain('lisp_blueprint')
    expect(potetoUser).toContain('<user_input>\n帮我优化一下闪退\n</user_input>')
    expect(potetoUser).toContain('<target_model>Claude Code</target_model>')
    expect(potetoUser).toContain('<directory_tree>')
    expect(potetoUser).toContain('<git_diff>')

    const lijigangMessages = composeOptimizationMessages({
      baseContract: registry.baseContract,
      expert: lijigang,
      request: {
        expertId: 'lijigang',
        userInput: '帮我优化一下闪退'
      }
    })
    const lijigangSystem = lijigangMessages[0]!.content
    expect(lijigangSystem).toContain('LIJIGANG-01')
    expect(lijigangSystem).toContain('lisp_blueprint')
    expect(lijigangSystem).not.toContain('POTETO-01')
    expect(lijigangSystem).not.toContain('reframe_vocabulary')
  })
})

describe('secret scanner', () => {
  it('detects and masks API keys and tokens', () => {
    const sample =
      'OPENAI_API_KEY=sk-proj-1234567890abcdefghijklmnop HK=hk-1234567890abcdef1234 GH=ghp_1234567890abcdefghijkl'
    const findings = scanPotentialSecrets([sample])
    expect(findings.length).toBe(3)
    const masked = maskPotentialSecrets(sample)
    expect(masked).not.toContain('sk-proj-')
    expect(masked).not.toContain('hk-123456')
    expect(masked).not.toContain('ghp_')
    expect(masked).toContain('[REDACTED:OpenAI/Anthropic Key]')
    expect(masked).toContain('[REDACTED:OpenAI-HK Key]')
    expect(masked).toContain('[REDACTED:GitHub Token]')
  })
})
