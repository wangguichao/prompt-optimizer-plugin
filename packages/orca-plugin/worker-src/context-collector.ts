import { execFile } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import {
  maskPotentialSecrets,
  scanPotentialSecrets,
  type ContextAttachment
} from '@prompt-optimizer/core'
import type { ContextPreviewDto, ContextSelectionDto } from '../src/protocol.js'
import type { ClipboardAdapter } from './clipboard.js'

const execFileAsync = promisify(execFile)

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.orca',
  '.venv',
  'venv',
  '__pycache__',
  'coverage',
  '.turbo',
  '.cache'
])

const MAX_TREE_DEPTH = 3
const MAX_TREE_ENTRIES = 120
const MAX_TREE_CHARS = 8_000
const MAX_GIT_DIFF_CHARS = 12_000
const MAX_CLIPBOARD_CHARS = 8_000

export interface CollectedContextResult {
  readonly attachment: ContextAttachment
  readonly summary: string[]
  readonly maskedSecretsCount: number
  readonly preview: ContextPreviewDto
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars)}\n... [truncated ${text.length - maxChars} chars]`
}

export async function collectDirectoryTree(rootDir: string): Promise<{ text: string; lines: number }> {
  const lines: string[] = [path.basename(rootDir) + '/']
  let truncated = false

  async function walk(currentDir: string, depth: number, prefix: string): Promise<void> {
    if (depth > MAX_TREE_DEPTH || lines.length >= MAX_TREE_ENTRIES) {
      truncated = true
      return
    }
    let entries
    try {
      entries = await readdir(currentDir, { withFileTypes: true })
    } catch {
      return
    }

    const visible = entries
      .filter((entry) => !IGNORED_DIRS.has(entry.name) && !entry.name.startsWith('.DS_Store'))
      .sort((a, b) => {
        if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1
        return a.name.localeCompare(b.name)
      })

    for (const entry of visible) {
      if (lines.length >= MAX_TREE_ENTRIES) {
        truncated = true
        return
      }
      if (entry.isDirectory()) {
        lines.push(`${prefix}${entry.name}/`)
        await walk(path.join(currentDir, entry.name), depth + 1, `${prefix}  `)
      } else {
        lines.push(`${prefix}${entry.name}`)
      }
    }
  }

  await walk(rootDir, 1, '  ')
  if (truncated) {
    lines.push('  ... [tree truncated]')
  }
  const text = truncateText(lines.join('\n'), MAX_TREE_CHARS)
  return { text, lines: lines.length }
}

async function runGit(cwd: string, args: readonly string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', [...args], {
    cwd,
    timeout: 6_000,
    maxBuffer: 2 * 1024 * 1024,
    windowsHide: true
  })
  return stdout.trim()
}

export async function collectGitDiff(rootDir: string): Promise<string> {
  const sections: string[] = []
  try {
    const status = await runGit(rootDir, ['status', '--short'])
    if (status) {
      sections.push(`# git status --short\n${status}`)
    }
    const staged = await runGit(rootDir, ['diff', '--cached', '--no-color'])
    if (staged) {
      sections.push(`# git diff --cached\n${staged}`)
    }
    const unstaged = await runGit(rootDir, ['diff', '--no-color'])
    if (unstaged) {
      sections.push(`# git diff\n${unstaged}`)
    }
  } catch {
    return ''
  }
  return truncateText(sections.join('\n\n'), MAX_GIT_DIFF_CHARS)
}

export async function collectWorktreeContext(options: {
  workspacePath: string | null
  selection: ContextSelectionDto
  clipboard: ClipboardAdapter
  additionalNotes?: string
}): Promise<CollectedContextResult> {
  const { workspacePath, selection, clipboard, additionalNotes } = options
  const warnings: string[] = []
  const summary: string[] = []

  let directoryTree: string | undefined
  let treeLines = 0
  if (selection.includeTree) {
    if (workspacePath) {
      const tree = await collectDirectoryTree(workspacePath)
      directoryTree = tree.text
      treeLines = tree.lines
      summary.push(`目录树 (${treeLines} 行)`)
    } else {
      warnings.push('当前未聚焦本地 Worktree，未能采集目录树。')
    }
  }

  let gitDiff: string | undefined
  if (selection.includeGitDiff) {
    if (workspacePath) {
      const diff = await collectGitDiff(workspacePath)
      if (diff) {
        gitDiff = diff
        summary.push(`Git Diff (${Buffer.byteLength(diff, 'utf8')} B)`)
      } else {
        warnings.push('当前 Worktree 没有未提交的 Git Diff。')
      }
    } else {
      warnings.push('当前未聚焦本地 Worktree，未能采集 Git Diff。')
    }
  }

  let clipboardText: string | undefined
  if (selection.includeClipboard) {
    try {
      const rawClip = (await clipboard.readText()).trim()
      if (rawClip) {
        clipboardText = truncateText(rawClip, MAX_CLIPBOARD_CHARS)
        summary.push(`剪贴板 (${Buffer.byteLength(clipboardText, 'utf8')} B)`)
      } else {
        warnings.push('剪贴板为空。')
      }
    } catch (error) {
      warnings.push(`读取剪贴板失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const secretFindings = scanPotentialSecrets([
    directoryTree,
    gitDiff,
    clipboardText,
    additionalNotes
  ])
  const secretKinds = [...new Set(secretFindings.map((f) => f.kind))]
  let maskedSecretsCount = 0

  if (secretFindings.length > 0 && selection.maskSecrets) {
    maskedSecretsCount = secretFindings.length
    if (directoryTree) directoryTree = maskPotentialSecrets(directoryTree)
    if (gitDiff) gitDiff = maskPotentialSecrets(gitDiff)
    if (clipboardText) clipboardText = maskPotentialSecrets(clipboardText)
  }

  const trimmedNotes = additionalNotes?.trim()
  const finalNotes =
    trimmedNotes && selection.maskSecrets && secretFindings.length > 0
      ? maskPotentialSecrets(trimmedNotes)
      : trimmedNotes

  const attachment: ContextAttachment = {
    ...(directoryTree ? { directoryTree } : {}),
    ...(gitDiff ? { gitDiff } : {}),
    ...(clipboardText ? { clipboardText } : {}),
    ...(finalNotes ? { additionalNotes: finalNotes } : {})
  }

  return {
    attachment,
    summary,
    maskedSecretsCount,
    preview: {
      workspacePath,
      treeLines,
      gitDiffBytes: gitDiff ? Buffer.byteLength(gitDiff, 'utf8') : 0,
      clipboardBytes: clipboardText ? Buffer.byteLength(clipboardText, 'utf8') : 0,
      secretCount: secretFindings.length,
      secretKinds,
      warnings
    }
  }
}
