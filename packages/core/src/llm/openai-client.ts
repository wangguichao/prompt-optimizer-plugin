import { LlmRequestError } from '../errors.js'
import type { ChatMessage } from '../prompt/composer.js'
import type { LlmClientConfig } from '../schemas/input.schema.js'

export interface LlmCompletionRequest {
  readonly messages: readonly ChatMessage[]
  readonly temperature: number
  readonly maxTokens: number
  readonly signal?: AbortSignal
}

export interface LlmUsage {
  readonly promptTokens?: number
  readonly completionTokens?: number
  readonly totalTokens?: number
}

export interface LlmCompletionResponse {
  readonly content: string
  readonly model: string
  readonly usage?: LlmUsage
}

export interface LlmProvider {
  complete(request: LlmCompletionRequest): Promise<LlmCompletionResponse>
}

export interface RemoteModelInfo {
  readonly id: string
  readonly ownedBy?: string
}

export type FetchLike = typeof fetch

const DEFAULT_TIMEOUT_MS = 45_000
const DEFAULT_MAX_RESPONSE_BYTES = 262_144

const PRIVATE_IPV4_RE =
  /^(?:127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+)$/

export function isPrivateOrLoopbackHost(hostname: string): boolean {
  const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  return (
    normalized === 'localhost' ||
    normalized === '::1' ||
    /^f[cd][0-9a-f]{2}:/.test(normalized) ||
    PRIVATE_IPV4_RE.test(normalized)
  )
}

export function resolveChatCompletionsUrl(rawBaseUrl: string): URL {
  let url: URL
  try {
    url = new URL(rawBaseUrl.trim())
  } catch {
    throw new LlmRequestError(`Invalid baseUrl: "${rawBaseUrl}"`)
  }

  if (url.username || url.password) {
    throw new LlmRequestError('baseUrl must not embed username or password credentials')
  }

  if (url.protocol === 'http:') {
    if (!isPrivateOrLoopbackHost(url.hostname)) {
      throw new LlmRequestError(
        `Insecure http:// endpoint "${url.host}" is refused; use https:// for non-local hosts`
      )
    }
  } else if (url.protocol !== 'https:') {
    throw new LlmRequestError(`Unsupported URL protocol "${url.protocol}"`)
  }

  const trimmedPath = url.pathname.replace(/\/+$/, '')
  if (trimmedPath.endsWith('/chat/completions')) {
    url.pathname = trimmedPath
  } else if (trimmedPath === '' || trimmedPath === '/') {
    url.pathname = '/v1/chat/completions'
  } else {
    url.pathname = `${trimmedPath}/chat/completions`
  }

  return url
}

export function resolveModelsUrl(rawBaseUrl: string): URL {
  const completionsUrl = resolveChatCompletionsUrl(rawBaseUrl)
  const url = new URL(completionsUrl.href)
  if (url.pathname.endsWith('/chat/completions')) {
    url.pathname = `${url.pathname.slice(0, -'/chat/completions'.length)}/models`
  } else {
    const trimmed = url.pathname.replace(/\/+$/, '')
    url.pathname = trimmed ? `${trimmed}/models` : '/v1/models'
  }
  return url
}

interface OpenAiModelsResponseBody {
  data?: Array<{
    id?: unknown
    owned_by?: unknown
  }>
  error?: {
    message?: unknown
  }
}

export async function fetchAvailableModels(
  config: {
    readonly baseUrl: string
    readonly apiKey?: string
    readonly timeoutMs?: number
    readonly signal?: AbortSignal
  },
  fetchImpl: FetchLike = globalThis.fetch
): Promise<RemoteModelInfo[]> {
  const modelsUrl = resolveModelsUrl(config.baseUrl)
  const timeoutMs = config.timeoutMs ?? 15_000
  const controller = new AbortController()
  let timedOut = false

  const onExternalAbort = () => controller.abort()
  if (config.signal) {
    if (config.signal.aborted) {
      throw new LlmRequestError('Model list request was cancelled', { retryable: false })
    }
    config.signal.addEventListener('abort', onExternalAbort, { once: true })
  }

  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)

  const headers: Record<string, string> = { accept: 'application/json' }
  if (config.apiKey?.trim()) {
    headers.authorization = `Bearer ${config.apiKey.trim()}`
  }

  try {
    const response = await fetchImpl(modelsUrl.href, {
      method: 'GET',
      headers,
      redirect: 'error',
      signal: controller.signal
    })
    const rawText = await readCappedText(response, 2 * 1024 * 1024)
    let parsed: OpenAiModelsResponseBody | null = null
    try {
      parsed = JSON.parse(rawText) as OpenAiModelsResponseBody
    } catch {
      parsed = null
    }

    if (!response.ok) {
      const providerMsg =
        typeof parsed?.error?.message === 'string'
          ? parsed.error.message
          : rawText.slice(0, 300)
      throw new LlmRequestError(
        `Models endpoint returned HTTP ${response.status}: ${providerMsg || response.statusText}`,
        { status: response.status, retryable: response.status === 429 || response.status >= 500 }
      )
    }

    if (!parsed || !Array.isArray(parsed.data)) {
      throw new LlmRequestError('Models endpoint did not return a standard OpenAI data[] list', {
        retryable: false
      })
    }

    const seen = new Set<string>()
    const models: RemoteModelInfo[] = []
    for (const item of parsed.data) {
      const id = typeof item?.id === 'string' ? item.id.trim() : ''
      if (!id || seen.has(id)) continue
      seen.add(id)
      const ownedBy =
        typeof item?.owned_by === 'string' && item.owned_by.trim() ? item.owned_by.trim() : undefined
      models.push({ id, ...(ownedBy ? { ownedBy } : {}) })
    }
    models.sort((a, b) => a.id.localeCompare(b.id))
    return models
  } catch (error) {
    if (error instanceof LlmRequestError) throw error
    if (timedOut) {
      throw new LlmRequestError(`Fetching models timed out after ${timeoutMs}ms`, {
        retryable: true,
        cause: error
      })
    }
    if (config.signal?.aborted) {
      throw new LlmRequestError('Model list request was cancelled', { retryable: false, cause: error })
    }
    throw new LlmRequestError(
      `Failed to fetch models from ${modelsUrl.host}: ${error instanceof Error ? error.message : String(error)}`,
      { retryable: true, cause: error }
    )
  } finally {
    clearTimeout(timer)
    config.signal?.removeEventListener('abort', onExternalAbort)
  }
}

export function extractJsonObjectString(raw: string): string {
  const trimmed = raw.trim()
  const fenceMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed)
  const candidate = fenceMatch?.[1]?.trim() ?? trimmed

  if (candidate.startsWith('{') && candidate.endsWith('}')) {
    return candidate
  }

  const start = candidate.indexOf('{')
  if (start === -1) {
    return candidate
  }

  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < candidate.length; i += 1) {
    const ch = candidate[i]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }
    if (ch === '"') {
      inString = true
    } else if (ch === '{') {
      depth += 1
    } else if (ch === '}') {
      depth -= 1
      if (depth === 0) {
        return candidate.slice(start, i + 1)
      }
    }
  }

  return candidate.slice(start)
}

async function readCappedText(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new LlmRequestError(`Model response exceeded ${maxBytes} bytes limit`)
  }

  if (!response.body) {
    const text = await response.text()
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new LlmRequestError(`Model response exceeded ${maxBytes} bytes limit`)
    }
    return text
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => {})
      throw new LlmRequestError(`Model response exceeded ${maxBytes} bytes limit`)
    }
    chunks.push(value)
  }

  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }

  return new TextDecoder('utf-8').decode(merged)
}

interface OpenAiChatResponseBody {
  model?: unknown
  choices?: Array<{
    message?: {
      content?: unknown
    }
  }>
  usage?: {
    prompt_tokens?: unknown
    completion_tokens?: unknown
    total_tokens?: unknown
  }
  error?: {
    message?: unknown
  }
}

export class OpenAiCompatibleClient implements LlmProvider {
  private readonly endpointUrl: URL
  private readonly config: LlmClientConfig
  private readonly fetchImpl: FetchLike

  constructor(config: LlmClientConfig, fetchImpl: FetchLike = globalThis.fetch) {
    this.config = config
    this.endpointUrl = resolveChatCompletionsUrl(config.baseUrl)
    this.fetchImpl = fetchImpl
  }

  async complete(request: LlmCompletionRequest): Promise<LlmCompletionResponse> {
    let useJsonFormat = true
    let useMaxCompletionTokens = false

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.sendRequest(request, { useJsonFormat, useMaxCompletionTokens })
      } catch (error) {
        if (!(error instanceof LlmRequestError) || error.status !== 400) {
          throw error
        }
        if (useJsonFormat && /response_format|json_object/i.test(error.message)) {
          useJsonFormat = false
          continue
        }
        if (!useMaxCompletionTokens && /max_completion_tokens/i.test(error.message)) {
          useMaxCompletionTokens = true
          continue
        }
        throw error
      }
    }

    return this.sendRequest(request, { useJsonFormat, useMaxCompletionTokens })
  }

  private async sendRequest(
    request: LlmCompletionRequest,
    compat: { readonly useJsonFormat: boolean; readonly useMaxCompletionTokens: boolean }
  ): Promise<LlmCompletionResponse> {
    const timeoutMs = this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS
    const maxBytes = this.config.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES
    const controller = new AbortController()
    let timedOut = false

    const onExternalAbort = () => controller.abort()
    if (request.signal) {
      if (request.signal.aborted) {
        throw new LlmRequestError('Request was cancelled', { retryable: false })
      }
      request.signal.addEventListener('abort', onExternalAbort, { once: true })
    }

    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json'
    }
    if (this.config.apiKey?.trim()) {
      headers.authorization = `Bearer ${this.config.apiKey.trim()}`
    }

    const payload: Record<string, unknown> = {
      model: this.config.model,
      messages: request.messages,
      temperature: request.temperature,
      ...(compat.useMaxCompletionTokens
        ? { max_completion_tokens: request.maxTokens }
        : { max_tokens: request.maxTokens }),
      stream: false
    }
    if (compat.useJsonFormat) {
      payload.response_format = { type: 'json_object' }
    }

    try {
      const response = await this.fetchImpl(this.endpointUrl.href, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: controller.signal
      })

      const rawText = await readCappedText(response, maxBytes)
      let parsed: OpenAiChatResponseBody | null = null
      try {
        parsed = JSON.parse(rawText) as OpenAiChatResponseBody
      } catch {
        parsed = null
      }

      if (!response.ok) {
        const providerMsg =
          typeof parsed?.error?.message === 'string'
            ? parsed.error.message
            : rawText.slice(0, 300)
        throw new LlmRequestError(
          `Endpoint returned HTTP ${response.status}: ${providerMsg || response.statusText}`,
          {
            status: response.status,
            retryable: response.status === 429 || response.status >= 500
          }
        )
      }

      if (!parsed) {
        throw new LlmRequestError('Endpoint returned non-JSON response body', { retryable: false })
      }

      const messageContent = parsed.choices?.[0]?.message?.content
      const content = normalizeMessageContent(messageContent)
      if (!content) {
        throw new LlmRequestError('Model response contained empty message content', {
          retryable: false
        })
      }

      const usage = parseUsage(parsed.usage)
      const result: LlmCompletionResponse = {
        content,
        model: typeof parsed.model === 'string' && parsed.model ? parsed.model : this.config.model,
        ...(usage ? { usage } : {})
      }
      return result
    } catch (error) {
      if (error instanceof LlmRequestError) {
        throw error
      }
      if (timedOut) {
        throw new LlmRequestError(`Model request timed out after ${timeoutMs}ms`, {
          retryable: true,
          cause: error
        })
      }
      if (request.signal?.aborted) {
        throw new LlmRequestError('Model request was cancelled', { retryable: false, cause: error })
      }
      throw new LlmRequestError(
        `Failed to reach endpoint ${this.endpointUrl.host}: ${error instanceof Error ? error.message : String(error)}`,
        { retryable: true, cause: error }
      )
    } finally {
      clearTimeout(timer)
      request.signal?.removeEventListener('abort', onExternalAbort)
    }
  }
}

function normalizeMessageContent(raw: unknown): string {
  if (typeof raw === 'string') {
    return raw.trim()
  }
  if (Array.isArray(raw)) {
    return raw
      .map((part) => {
        if (typeof part === 'string') return part
        if (part && typeof part === 'object' && 'text' in part && typeof part.text === 'string') {
          return part.text
        }
        return ''
      })
      .join('')
      .trim()
  }
  return ''
}

function parseUsage(raw: OpenAiChatResponseBody['usage']): LlmUsage | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const promptTokens = typeof raw.prompt_tokens === 'number' ? raw.prompt_tokens : undefined
  const completionTokens =
    typeof raw.completion_tokens === 'number' ? raw.completion_tokens : undefined
  const totalTokens = typeof raw.total_tokens === 'number' ? raw.total_tokens : undefined
  if (promptTokens === undefined && completionTokens === undefined && totalTokens === undefined) {
    return undefined
  }
  return {
    ...(promptTokens !== undefined ? { promptTokens } : {}),
    ...(completionTokens !== undefined ? { completionTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {})
  }
}
