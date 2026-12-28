import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ExpertValidationError, loadExpertsRegistry } from '../packages/core/src/index.js'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sourceExpertsDir = path.join(rootDir, 'experts')

const tempDir = await mkdtemp(path.join(os.tmpdir(), 'schema-break-demo-'))

try {
  await cp(sourceExpertsDir, tempDir, { recursive: true })
  const targetFile = path.join(tempDir, 'poteto', 'principles.json')
  const raw = JSON.parse(await readFile(targetFile, 'utf8')) as {
    expert_id: string
    version: string
    principles: Array<Record<string, unknown>>
  }

  raw.principles[0] = {
    ...raw.principles[0],
    id: 'bad-format-id',
    trigger_signals: [],
    source: ''
  }
  await writeFile(targetFile, JSON.stringify(raw, null, 2), 'utf8')

  console.log('=== 故意破坏字段 ===')
  console.log(`文件: ${targetFile}`)
  console.log('修改: principles[0].id = "bad-format-id", trigger_signals = [], source = ""\n')

  try {
    await loadExpertsRegistry(tempDir)
    console.error('ERROR: 预期拦截失败，Schema 校验未生效！')
    process.exitCode = 1
  } catch (error) {
    if (error instanceof ExpertValidationError) {
      console.log('=== Schema 精准拦截结果 ===')
      console.log(`Error Class: ${error.name} (${error.code})`)
      console.log(`拦截条目数: ${error.issues.length}`)
      for (const issue of error.issues) {
        console.log(`- 字段 [${issue.fieldPath}] -> ${issue.message}`)
      }
    } else {
      throw error
    }
  }
} finally {
  await rm(tempDir, { recursive: true, force: true })
}
