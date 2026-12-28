export interface SecretFinding {
  readonly kind: string
  readonly preview: string
}

const SECRET_PATTERNS: readonly { readonly kind: string; readonly pattern: RegExp }[] = [
  { kind: 'OpenAI/Anthropic Key', pattern: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}\b/g },
  { kind: 'OpenAI-HK Key', pattern: /\bhk-[A-Za-z0-9_-]{16,}\b/g },
  { kind: 'GitHub Token', pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g },
  { kind: 'GitHub Fine-Grained PAT', pattern: /\bgithub_pat_[A-Za-z0-9_]{30,}\b/g },
  { kind: 'AWS Access Key', pattern: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: 'Private Key Block', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { kind: 'Bearer Token', pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{24,}\b/g }
]

export function scanPotentialSecrets(texts: readonly (string | undefined)[]): SecretFinding[] {
  const findings: SecretFinding[] = []
  const seen = new Set<string>()

  for (const text of texts) {
    if (!text) continue
    for (const { kind, pattern } of SECRET_PATTERNS) {
      pattern.lastIndex = 0
      let match: RegExpExecArray | null
      while ((match = pattern.exec(text)) !== null) {
        const token = match[0]
        const preview =
          token.length > 10 ? `${token.slice(0, 6)}...${token.slice(-4)}` : '***'
        const dedupeKey = `${kind}:${preview}`
        if (!seen.has(dedupeKey)) {
          seen.add(dedupeKey)
          findings.push({ kind, preview })
        }
      }
    }
  }

  return findings
}

export function maskPotentialSecrets(text: string): string {
  let masked = text
  for (const { kind, pattern } of SECRET_PATTERNS) {
    pattern.lastIndex = 0
    masked = masked.replace(pattern, `[REDACTED:${kind}]`)
  }
  return masked
}
