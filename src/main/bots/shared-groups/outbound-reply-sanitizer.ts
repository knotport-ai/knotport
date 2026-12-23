// Deterministic outbound sanitizer for Bot replies sent to external (non-owner) requesters.
// Strips internal prompt XML, private key PEM blocks, credentials/API tokens, local filesystem
// home paths, and any accidental verbatim echo of owner private guidance while preserving
// clean Markdown and public HTTP/HTTPS URLs.
import { homedir } from 'node:os'
import { basename } from 'node:path'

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

/** Home folder names that name nobody: containers, CI runners, cloud images and examples in instructions. */
const GENERIC_HOME_NAMES: ReadonlySet<string> = new Set([
  'app',
  'circleci',
  'ec2-user',
  'example',
  'jovyan',
  'node',
  'runner',
  'shared',
  'ubuntu',
  'user',
  'username',
  'vscode',
  'you',
  'your-name',
  'your-username',
  'yourname',
  'yourusername'
])

/** Whether a home path is a generic one, not this computer's own. */
function isGenericHomePath(path: string): boolean {
  const name = path.split(/[/\\]/).filter(Boolean)[/^[A-Za-z]:/.test(path) ? 2 : 1]?.toLowerCase()
  return (
    name !== undefined &&
    GENERIC_HOME_NAMES.has(name.replace(TRAILING_PROSE_PUNCTUATION, '')) &&
    name !== basename(homedir()).toLowerCase()
  )
}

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
    if (match.startsWith('http://') || match.startsWith('https://') || isGenericHomePath(match)) {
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

const FILESYSTEM_ROOTS =
  'applications|bin|boot|code|cores|data|dev|etc|export|home|lib\\d*|library|media|mnt|net|nix|opt|private|proc|projects|repos|root|run|sbin|scratch|srv|storage|sys|system|tmp|users|usr|var|volumes|work|workspaces?'

// Any path on this computer, not only a home: one under a filesystem root, a tilde path, a file: URL, or a
// drive or UNC path. A web route such as "/v1/items" is not one.
const ABSOLUTE_PATH_PATTERN = new RegExp(
  String.raw`(?:^|[^\w/.:~\\-])(?:file:\/\/\S+|~\/[\w.@-]+|\/(?:${FILESYSTEM_ROOTS})\/[\w.@~+-]+|[a-z]:\\[^\s\\]+|\\\\[^\s\\]+\\[^\s\\]+)`,
  'im'
)

const SECRET_SHAPED_PATTERNS = [
  // A JSON Web Token's three parts.
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/,
  // A named secret with its value: password=…, API key: …
  /\b(?:api[_ -]?key|access[_ -]?token|auth[_ -]?token|client[_ -]?secret|secret(?:[_ -]?key)?|password|passwd|passphrase|private[_ -]?key)\b["'`]?\s*(?:=|:|\bis\b)\s*["'`]?(?=[^\s"'`]*[\d_!@#$%^&*+=])[^\s"'`]{6,}/i,
  // A credential inside a URL.
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i
] as const

const TOKEN_CANDIDATE_PATTERN = /(?<![\w/.-])[A-Za-z0-9_-]{32,}(?![\w/-])/g

/** Whether a long unbroken word mixes character classes the way a generated token does; an id spelled as a
 *  UUID or a commit hash is not one. */
function looksGenerated(word: string): boolean {
  if (/^[0-9a-f-]+$/i.test(word)) {
    return false
  }
  return /[a-z]/.test(word) && /[A-Z]/.test(word) && (word.match(/\d/g)?.length ?? 0) >= 3
}

export type SensitiveTextReason =
  | 'internal_markup'
  | 'private_key'
  | 'credential'
  | 'local_path'
  | 'owner_instructions'

const matchesAny = (patterns: readonly RegExp[], text: string): boolean =>
  // `search` ignores a global pattern's lastIndex, which `test` would carry between calls.
  patterns.some((pattern) => text.search(pattern) !== -1)

/** What in `text` must never leave this computer on its own: everything `sanitizeExternalBotReply` would
 *  remove, plus any absolute path and secret-shaped token. */
export function findSensitiveText(
  text: string,
  options?: { ownerGuidance?: string | null }
): SensitiveTextReason[] {
  const reasons: SensitiveTextReason[] = []
  if (matchesAny(INTERNAL_XML_BLOCKS, text)) {
    reasons.push('internal_markup')
  }
  if (text.includes('PRIVATE KEY-----')) {
    reasons.push('private_key')
  }
  if (
    matchesAny(CREDENTIAL_PATTERNS, text) ||
    matchesAny(SECRET_SHAPED_PATTERNS, text) ||
    (text.match(TOKEN_CANDIDATE_PATTERN) ?? []).some(looksGenerated)
  ) {
    reasons.push('credential')
  }
  if (redactLocalHomePaths(text) !== text || ABSOLUTE_PATH_PATTERN.test(text)) {
    reasons.push('local_path')
  }
  const guidance = options?.ownerGuidance?.trim()
  if (guidance && stripVerbatimGuidance(text, guidance) !== text) {
    reasons.push('owner_instructions')
  }
  return reasons
}
