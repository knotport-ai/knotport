// Deterministic outbound sanitizer for Bot replies sent to external (non-owner) requesters.
// Strips internal prompt XML, private key PEM blocks, credentials/API tokens, local filesystem
// home paths, and any accidental verbatim echo of owner private guidance while preserving
// clean Markdown and public HTTP/HTTPS URLs.

const INTERNAL_XML_BLOCKS = [
  /<frozen_turn_identity\b[^>]*>[\s\S]*?(?:<\/frozen_turn_identity>|$)/gi,
  /<owner_private_guidance\b[^>]*>[\s\S]*?(?:<\/owner_private_guidance>|$)/gi,
  /<\/(?:frozen_turn_identity|owner_private_guidance)>/gi
] as const

const PRIVATE_KEY_PEM_PATTERN =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g

const CREDENTIAL_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bBearer\s+[A-Za-z0-9._-]{20,}\b/g
] as const

// Match http(s) URLs first so path segments inside public URLs are never rewritten.
const URL_OR_LOCAL_HOME_PATH_PATTERN =
  /https?:\/\/[^\s"'`<>)]+|(?:\/Users\/[^/\s"'`<>)]+(?:\/[^\s"'`<>)]*)?|\/home\/[^/\s"'`<>)]+(?:\/[^\s"'`<>)]*)?|[A-Za-z]:\\Users\\[^\\\s"'`<>)]+(?:\\[^\s"'`<>)]*)?)/g

const TRAILING_PROSE_PUNCTUATION = /[.,;:!?]+$/
const MIN_GUIDANCE_ECHO_LENGTH = 16

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function stripVerbatimGuidance(text: string, ownerGuidance: string): string {
  const candidates = new Set<string>()
  const trimmed = ownerGuidance.trim()
  if (trimmed.length >= MIN_GUIDANCE_ECHO_LENGTH) {
    candidates.add(trimmed)
  }
  for (const line of trimmed.split(/\r?\n/)) {
    const cleanLine = line.trim()
    if (cleanLine.length >= MIN_GUIDANCE_ECHO_LENGTH) {
      candidates.add(cleanLine)
    }
  }
  // Strip longest matches first so whole-block matches win over sub-lines.
  const ordered = [...candidates].sort((a, b) => b.length - a.length)
  let output = text
  for (const candidate of ordered) {
    const pattern = new RegExp(escapeRegExp(candidate), 'gi')
    output = output.replace(pattern, '')
  }
  return output
}

function redactLocalHomePaths(text: string): string {
  return text.replace(URL_OR_LOCAL_HOME_PATH_PATTERN, (match) => {
    if (match.startsWith('http://') || match.startsWith('https://')) {
      return match
    }
    const trailing = match.match(TRAILING_PROSE_PUNCTUATION)?.[0] ?? ''
    return `[local path]${trailing}`
  })
}

export function sanitizeExternalBotReply(
  reply: string,
  options?: { ownerGuidance?: string | null }
): string {
  let sanitized = reply

  for (const pattern of INTERNAL_XML_BLOCKS) {
    sanitized = sanitized.replace(pattern, '')
  }

  sanitized = sanitized.replace(PRIVATE_KEY_PEM_PATTERN, '[redacted]')

  for (const pattern of CREDENTIAL_PATTERNS) {
    sanitized = sanitized.replace(pattern, '[redacted]')
  }

  sanitized = redactLocalHomePaths(sanitized)

  if (options?.ownerGuidance && options.ownerGuidance.trim().length >= MIN_GUIDANCE_ECHO_LENGTH) {
    sanitized = stripVerbatimGuidance(sanitized, options.ownerGuidance)
  }

  return sanitized
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
