import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const CLI_TIMEOUT_MS = 12_000

export interface OrcaChatSession {
  readonly sessionId: string
  readonly agent: string
  readonly title: string
  readonly state: 'working' | 'blocked' | 'waiting' | 'done'
  readonly workspace: string | null
  readonly updatedAt: number
}

export interface OrcaChatBridge {
  listActiveChats(workspacePath?: string | null): Promise<OrcaChatSession[]>
  sendChatMessage(sessionId: string, text: string): Promise<{ accepted: boolean }>
}

interface RawAgentListResponse {
  ok?: boolean
  result?: {
    agents?: Array<{
      orcaSessionId?: unknown
      kind?: unknown
      agent?: unknown
      state?: unknown
      title?: unknown
      workspace?: unknown
      worktreeId?: unknown
      updatedAt?: unknown
    }>
  }
}

interface RawAgentSendResponse {
  ok?: boolean
  error?: { message?: unknown }
  result?: {
    accepted?: unknown
    requestId?: unknown
  }
}

function getOrcaBinary(): string {
  return process.platform === 'win32' ? 'orca.exe' : 'orca'
}

function normalizeState(raw: unknown): OrcaChatSession['state'] {
  if (raw === 'working' || raw === 'blocked' || raw === 'waiting' || raw === 'done') {
    return raw
  }
  return 'waiting'
}

export function normalizeOrcaSessionArg(sessionId: string): string {
  const trimmed = sessionId.trim()
  return trimmed.startsWith('orca_session_id:') ? trimmed : `orca_session_id:${trimmed}`
}

export function parseAgentListJson(
  stdout: string,
  workspacePath?: string | null
): OrcaChatSession[] {
  let parsed: RawAgentListResponse
  try {
    parsed = JSON.parse(stdout) as RawAgentListResponse
  } catch {
    return []
  }

  const rawAgents = parsed.result?.agents
  if (!parsed.ok || !Array.isArray(rawAgents)) {
    return []
  }

  const normalizedWsPath = workspacePath?.trim().toLowerCase() ?? ''
  const sessions: OrcaChatSession[] = []
  const seen = new Set<string>()

  for (const item of rawAgents) {
    if (item?.kind !== 'chat') continue
    const sessionId = typeof item.orcaSessionId === 'string' ? item.orcaSessionId.trim() : ''
    if (!sessionId || seen.has(sessionId)) continue

    if (normalizedWsPath && typeof item.worktreeId === 'string') {
      const wt = item.worktreeId.toLowerCase()
      if (!wt.endsWith(normalizedWsPath) && !wt.includes(normalizedWsPath)) {
        continue
      }
    }

    seen.add(sessionId)
    const agent = typeof item.agent === 'string' && item.agent.trim() ? item.agent.trim() : 'chat'
    const title = typeof item.title === 'string' && item.title.trim() ? item.title.trim() : '当前对话'
    const workspace =
      typeof item.workspace === 'string' && item.workspace.trim() ? item.workspace.trim() : null
    const updatedAt = typeof item.updatedAt === 'number' ? item.updatedAt : 0

    sessions.push({
      sessionId,
      agent,
      title,
      state: normalizeState(item.state),
      workspace,
      updatedAt
    })
  }

  sessions.sort((a, b) => b.updatedAt - a.updatedAt)
  return sessions
}

export function createOrcaChatBridge(): OrcaChatBridge {
  const bin = getOrcaBinary()

  return {
    async listActiveChats(workspacePath?: string | null): Promise<OrcaChatSession[]> {
      try {
        const { stdout } = await execFileAsync(
          bin,
          ['agent', 'list', '--worktree', 'active', '--json'],
          { timeout: CLI_TIMEOUT_MS, maxBuffer: 2 * 1024 * 1024, windowsHide: true }
        )
        const activeChats = parseAgentListJson(stdout)
        if (activeChats.length > 0) {
          return activeChats
        }
      } catch {
        // Fall through to unscoped list
      }

      try {
        const { stdout } = await execFileAsync(bin, ['agent', 'list', '--json'], {
          timeout: CLI_TIMEOUT_MS,
          maxBuffer: 2 * 1024 * 1024,
          windowsHide: true
        })
        return parseAgentListJson(stdout, workspacePath)
      } catch {
        return []
      }
    },

    async sendChatMessage(sessionId: string, text: string): Promise<{ accepted: boolean }> {
      const targetArg = normalizeOrcaSessionArg(sessionId)
      let stdout = ''
      try {
        const res = await execFileAsync(bin, ['agent', 'send', targetArg, text, '--json'], {
          timeout: 20_000,
          maxBuffer: 2 * 1024 * 1024,
          windowsHide: true
        })
        stdout = res.stdout
      } catch (error) {
        const errObj = error as { stdout?: string; stderr?: string; message?: string }
        const candidate = errObj.stdout?.trim() || errObj.stderr?.trim()
        if (candidate) {
          try {
            const parsedErr = JSON.parse(candidate) as RawAgentSendResponse
            if (typeof parsedErr.error?.message === 'string') {
              throw new Error(parsedErr.error.message)
            }
          } catch (inner) {
            if (inner instanceof Error && inner.message && inner.message !== candidate) {
              throw inner
            }
          }
        }
        throw new Error(
          `发送至 Orca 对话失败：${errObj.message ?? String(error)}`
        )
      }

      let parsed: RawAgentSendResponse | null = null
      try {
        parsed = JSON.parse(stdout) as RawAgentSendResponse
      } catch {
        parsed = null
      }

      if (!parsed?.ok) {
        const msg =
          typeof parsed?.error?.message === 'string'
            ? parsed.error.message
            : 'Orca 未接受该对话消息。'
        throw new Error(msg)
      }

      return { accepted: true }
    }
  }
}
