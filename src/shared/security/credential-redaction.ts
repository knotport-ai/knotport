// The one scrubber for credentials in text and data Knotport stores or hands to a model.

/** Every provider and Knotport token shape. A shape missing here is a shape that can leak. */
export const CREDENTIAL_TOKEN_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /\b(?:sk|pk)_(?:live|test|proj|ant|or)_[A-Za-z0-9\-_]{10,}\b/g,
  /\bsk-[A-Za-z0-9\-_]{16,}\b/g,
  /\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{16,}\b/g,
  /\bxox[abeprs]-[A-Za-z0-9-]{10,}/g,
  /\blina?_(?:api|oauth)_[A-Za-z0-9]{16,}\b/g,
  /\bya29\.[A-Za-z0-9\-_.]{10,}/g,
  /\bAIza[0-9A-Za-z\-_]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bkp_(?:sct|mcp)_v1\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+/g,
  /\beyJ[A-Za-z0-9\-_]{10,}\.[A-Za-z0-9\-_]{10,}\.[A-Za-z0-9\-_]{10,}\b/g
]

const BEARER_CREDENTIAL_PATTERN = /\bBearer\s+[A-Za-z0-9\-._~+/]{16,}=*/gi

const CREDENTIAL_KEY_PATTERN =
  /^(?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|bot[_-]?token|client[_-]?token|client[_-]?secret|password|passwd|secret|secret[_-]?key|auth[_-]?token|token|authorization|cookie|set-cookie|private[_-]?key)$/i

/** Whether a field of this name holds a credential, whatever its value looks like. */
export function isCredentialKey(key: string): boolean {
  return CREDENTIAL_KEY_PATTERN.test(key)
}

/** Replaces every token shape inside ordinary text. */
export function redactCredentialTokens(text: string, replacement = '[redacted]'): string {
  let result = text.replace(BEARER_CREDENTIAL_PATTERN, `Bearer ${replacement}`)
  for (const pattern of CREDENTIAL_TOKEN_PATTERNS) {
    result = result.replace(pattern, replacement)
  }
  return result
}

/** A copy of plain data without its credential fields. `text` also rewrites every string left. */
export function withoutCredentialFields(
  value: unknown,
  text: (raw: string) => string = (raw) => raw
): unknown {
  if (typeof value === 'string') {
    return text(value)
  }
  if (Array.isArray(value)) {
    return value.map((entry) => withoutCredentialFields(entry, text))
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).flatMap(([key, entry]) =>
        isCredentialKey(key) ? [] : [[text(key), withoutCredentialFields(entry, text)]]
      )
    )
  }
  return value
}

/** A copy of plain data a model or a log may read: no credential fields, no token shapes. */
export function redactCredentials(value: unknown): unknown {
  return withoutCredentialFields(value, (raw) => redactCredentialTokens(raw))
}
