import {
  DATE_NARRATIVE_HEADING_RE,
  EPHEMERAL_PLAN_NOTE_RE,
  GENERIC_SECTION_HEADINGS,
  META_HEADING_PATTERN_RE,
  PHASE_OR_MILESTONE_RE,
  TOPIC_PATH_OR_CODE_RE
} from './profile-digest-patterns'

export { GENERIC_SECTION_HEADINGS }

export const REDACTED_MARKER = '[redacted]'

const PRIVATE_KEY_BLOCK_RE =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g
const SECRET_TOKEN_RE =
  /\b(?:sk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}|glpat-[A-Za-z0-9_-]{16,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g
const AUTH_HEADER_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/-]{12,}=*/gi
const CONNECTION_STRING_RE =
  /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^\s"'`<>]+/gi
const CREDENTIAL_URL_RE = /\bhttps?:\/\/[^/\s:@]+:[^/\s@]+@[^\s"'`<>]+/gi
const SECRET_ASSIGNMENT_RE =
  /(\b(?:api[_-]?key|access[_-]?key|secret[_-]?key|client[_-]?secret|private[_-]?key|webhook[_-]?secret|auth[_-]?token|refresh[_-]?token|password|passwd|secret|token|dsn)\b\s*[:=]\s*)(["'`]?)([^\s"'`,;]{4,})\2/gi

// Kordi-style privacy redaction applied before evidence reaches an LLM.
const EMAIL_RE = /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g
const IPV4_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g
const UUID_RE = /\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g
const ABS_PATH_RE =
  /(?:~|\$HOME|\/Users|\/home|\/root|\/Volumes|\/private|\/var|\/tmp|\/etc|\/opt)\/[^\s`'")\]>]+/g

const SECRET_LINE_HINT_RE =
  /\b(?:api[_-]?key|access[_-]?key|secret[_-]?key|client[_-]?secret|private[_-]?key|webhook[_-]?secret|auth[_-]?token|password|passwd|credential|bearer\s+\S+)\b/i

// Shell commands, CLI invocations, flags, and shell control syntax.
const SHELL_COMMAND_RE =
  /(?:^|[\s(`;])(?:rm\s+-[a-zA-Z]*[rf][a-zA-Z]*|du\s+-[a-zA-Z]+|df\s+-[a-zA-Z]+|docker\s+(?:builder|system|image|container|volume|compose|run|exec|prune|ps|rm|build)\b|xcrun\s+(?:simctl|xcodebuild|altool|notarytool)\b|xcodebuild\b|simctl\b|git\s+(?:commit|push|pull|rebase|merge|status|diff|checkout|branch|reset|cherry-pick|stash|log|fetch|clone|worktree)\b|curl\s+|wget\s+|pnpm\s+(?:install|build|test|check|lint|exec|run|add|remove)\b|npm\s+(?:run|install|test|ci|exec)\b|yarn\s+(?:install|test|build|add)\b|brew\s+(?:install|uninstall|cleanup|upgrade|services)\b|sudo\s+|chmod\s+|chown\s+|mkdir\s+-|lsof\s+-|pkill\s+|killall\s+|launchctl\s+|defaults\s+(?:write|read|delete)\b|sqlite3\s+|rsync\s+-|tar\s+-[a-zA-Z]+|xargs\s+|find\s+\S+\s+-)/i

const SHELL_OPERATOR_OR_FLAG_RE =
  /(?:&&|\|\||2>&1|>\/dev\/null|\$\([^)]+\)|(?:^|\s)--[a-z][a-z0-9-]{2,}\b|(?:^|\s)-(?:rf|af|xsh|maxdepth|exec|delete|prune)\b)/i

const DISK_CLEANUP_LOG_RE =
  /\b(?:cleanup\s+targets?|safe\s+to\s+delete|deriveddata|disk\s+(?:space|usage|cleanup)|reclaimable|cache\s+size|\d+(?:\.\d+)?\s*(?:gb|mb|tb|kb)\s+(?:used|free|freed|reclaimed|total|available)|in\s+rm\s+-rf\s+loops?)\b/i

const INTERNAL_BOT_NOISE_RE =
  /\b(?:co-?authored-?by|(?:no\s+)?(?:claude|ai|bot|assistant)\s+attribution|attribution\s+lines?|better-sqlite3|node-gyp|worktree|cherry-?pick|force-?push|--no-verify|pr\s*#\d+|pull\s+request\s*#\d+|exit\s+code\s+\d+|localhost:\d+|127\.0\.0\.1:\d+|0\.0\.0\.0:\d+|eslint|oxlint|oxfmt|vitest|playwright|electron-rebuild|ipcMain|ipcRenderer|stderr|stdout|stack\s*trace|enoent|eacces|eaddrinuse|no_reply|heartbeat_ok)\b/i

const ASSISTANT_HARNESS_DIRECTIVE_RE =
  /(?:^(?:you\s+are\s+(?:an?|the)\s+(?:ai|assistant|agent|helpful|coding|dispatched|expert)|act\s+as\s+|your\s+(?:role|task|job)\s+is\s+|respond\s+(?:only\s+)?with\b|reply\s+with\b|ignore\s+previous\b|system\s*:|===\s*[A-Z _-]{3,}\s*===|<\/?(?:user_request|system|instructions|rules)>|always\s+(?:confirm|ask|check|run|verify|use|follow|read|update|write)\b|never\s+(?:push|commit|force-?push|steal|bypass|modify|touch|run|use|add|include|reveal|show|focus|delete)\b|do\s+not\s+(?:push|commit|modify|touch|run|use|steal|bypass|add|include|poll|delete)\b|don['’]t\s+(?:push|commit|modify|touch|run|use|steal|bypass)\b|confirm\s+with\s+the\s+user\b|ask\s+the\s+user\b|needs?\s+a\s+decision\s+from\s+the\s+user\b|when\s+(?:running|editing|committing|testing|building|iterating)\b|before\s+(?:committing|pushing|running|editing)\b)|\b(?:confirm\s+with\s+the\s+user|ask\s+the\s+user\s+before|never\s+push\s+to\s+(?:remote|origin|main)|never\s+steal\s+(?:desktop\s+)?focus|read\s+MEMORY\.md|update\s+MEMORY\.md|write\s+to\s+MEMORY\.md|keep\s+MEMORY\.md|AGENTS\.md\s+rules?|CLAUDE\.md\s+rules?)\b)/i

const INTERNAL_BOILERPLATE_PREFIX_RE =
  /^(?:why|how\s+to\s+apply|lessons?\s+from(?:\s+that\s+run)?|root\s+cause|workaround|fix|note\s+for\s+(?:agent|claude|codex|bot)|standing\s+preference|important|warning|caution|todo|fixme|rule|policy|status|verified|next\s+steps?)\s*[:\-–—]/i

const INTERNAL_AGENT_THIRD_PERSON_RE =
  /^(?:the\s+(?:owner|user)\s+(?:does\s+not\s+want|wants?\s+(?:claude|codex|agents?|bots?)|asked\s+(?:claude|codex|agents?|bots?))|(?:claude|codex|agents?|bots?)\s+(?:must|should|shall|never|cannot|do\s+not)\b)/i

const FILE_PATH_LIKE_RE =
  /(?:^|[\s(])(?:~\/|\/(?:Users|home|var|tmp|etc|opt|Volumes|private|root)\/|src\/[A-Za-z0-9_./-]+\.[a-z]{1,4}\b|[A-Za-z]:\\[^\s]+)/

const PRIVATE_SENSITIVE_RE =
  /\b(?:passport\s+(?:number|#)|ssn|social\s+security|visa\s+(?:status|renewal|stamp|interview)|bank\s+account|routing\s+number|credit\s+card|salary\s+of\s+\$|\$\d{2,3},\d{3})\b/i

const CODE_FILE_EXTENSION_RE =
  /\b[A-Za-z0-9_-]+\.(?:ts|tsx|js|jsx|mjs|cjs|rs|py|go|sh|zsh|bash|json|ya?ml|toml|sql|css|html|lock|md)\b/i

const BARE_COLON_ENDING_RE = /[:：]\s*$/

const ISO_DATE_RE = /\b(20\d{2}-\d{2}-\d{2})\b/

export function redactSecrets(input: string): string {
  return input
    .replace(PRIVATE_KEY_BLOCK_RE, REDACTED_MARKER)
    .replace(SECRET_TOKEN_RE, REDACTED_MARKER)
    .replace(AUTH_HEADER_RE, `$1 ${REDACTED_MARKER}`)
    .replace(CONNECTION_STRING_RE, REDACTED_MARKER)
    .replace(CREDENTIAL_URL_RE, REDACTED_MARKER)
    .replace(SECRET_ASSIGNMENT_RE, `$1${REDACTED_MARKER}`)
}

/** Kordi-style evidence redaction: removes secrets, emails, IPs, UUIDs, and local paths. */
export function redactEvidenceText(input: string): string {
  return redactSecrets(input)
    .replace(EMAIL_RE, '[email]')
    .replace(IPV4_RE, '[ip]')
    .replace(UUID_RE, '[id]')
    .replace(ABS_PATH_RE, '[path]')
}

export function stripMarkdownFrontmatterAndCode(raw: string): string {
  let text = raw.replace(/\r\n?/g, '\n')
  if (text.startsWith('---\n')) {
    const endIdx = text.indexOf('\n---', 4)
    if (endIdx !== -1) {
      const after = text.indexOf('\n', endIdx + 4)
      text = after === -1 ? '' : text.slice(after + 1)
    }
  }
  text = text.replace(/<!--[\s\S]*?-->/g, '')
  text = text.replace(/```[\s\S]*?```/g, '')
  text = text.replace(/~~~[\s\S]*?~~~/g, '')
  return text
}

export function stripInlineMarkdown(line: string): string {
  return line
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

export function containsRedactedOrSecret(text: string): boolean {
  return text.includes(REDACTED_MARKER) || SECRET_LINE_HINT_RE.test(text)
}

export function isNoiseOrDirectiveLine(text: string): boolean {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (!normalized || normalized.length < 3) {
    return true
  }
  if (BARE_COLON_ENDING_RE.test(normalized)) {
    return true
  }
  if (containsRedactedOrSecret(normalized)) {
    return true
  }
  return (
    SHELL_COMMAND_RE.test(normalized) ||
    SHELL_OPERATOR_OR_FLAG_RE.test(normalized) ||
    DISK_CLEANUP_LOG_RE.test(normalized) ||
    INTERNAL_BOT_NOISE_RE.test(normalized) ||
    ASSISTANT_HARNESS_DIRECTIVE_RE.test(normalized) ||
    INTERNAL_BOILERPLATE_PREFIX_RE.test(normalized) ||
    INTERNAL_AGENT_THIRD_PERSON_RE.test(normalized) ||
    FILE_PATH_LIKE_RE.test(normalized) ||
    PRIVATE_SENSITIVE_RE.test(normalized)
  )
}

function isDisallowedTopicBase(normalized: string): boolean {
  if (normalized.length < 2 || normalized.length > 60) {
    return true
  }
  if (GENERIC_SECTION_HEADINGS.has(normalized.toLowerCase())) {
    return true
  }
  if (isNoiseOrDirectiveLine(normalized)) {
    return true
  }
  if (
    /[.!?]$/.test(normalized) ||
    /^["'“”]|["'“”]$/.test(normalized) ||
    CODE_FILE_EXTENSION_RE.test(normalized) ||
    PHASE_OR_MILESTONE_RE.test(normalized) ||
    DATE_NARRATIVE_HEADING_RE.test(normalized) ||
    META_HEADING_PATTERN_RE.test(normalized) ||
    TOPIC_PATH_OR_CODE_RE.test(normalized)
  ) {
    return true
  }
  if (/\[(?:path|email|ip|id|redacted)\]/i.test(normalized)) {
    return true
  }
  return false
}

/** Kordi-style human topic label: 2 to 6 clean domain/project words, never plan/meta/path headings. */
export function isValidTopicLabel(raw: string): boolean {
  const normalized = raw.replace(/\s+/g, ' ').trim()
  if (isDisallowedTopicBase(normalized)) {
    return false
  }
  const words = normalized.split(/\s+/).filter(Boolean)
  return words.length >= 2 && words.length <= 6
}

/** Explicit Focus/Skills metadata tag (allows 1 to 6 words while rejecting vague/plan/path noise). */
export function isValidExplicitFocusTag(raw: string): boolean {
  const normalized = raw.replace(/\s+/g, ' ').trim()
  if (isDisallowedTopicBase(normalized)) {
    return false
  }
  const words = normalized.split(/\s+/).filter(Boolean)
  return words.length >= 1 && words.length <= 6
}

export function isValidDigestNote(raw: string): boolean {
  const normalized = raw.replace(/\s+/g, ' ').trim()
  if (normalized.length < 12 || normalized.length > 220) {
    return false
  }
  if (/^\|.*\|$/.test(normalized)) {
    return false
  }
  if (isNoiseOrDirectiveLine(normalized) || EPHEMERAL_PLAN_NOTE_RE.test(normalized)) {
    return false
  }
  if (/\[(?:path|email|ip|id|redacted)\]/i.test(normalized)) {
    return false
  }
  return true
}

export function formatIsoDateFromMs(timestampMs: number | undefined): string | undefined {
  if (typeof timestampMs !== 'number' || !Number.isFinite(timestampMs) || timestampMs <= 0) {
    return undefined
  }
  try {
    return new Date(timestampMs).toISOString().slice(0, 10)
  } catch {
    return undefined
  }
}

export function extractIsoDate(text: string): string | undefined {
  const match = text.match(ISO_DATE_RE)
  return match?.[1]
}

export type PreFilteredEvidenceEntry = {
  heading: string
  text: string
  date?: string
  sourceFile: string
}

/**
 * Strips frontmatter, code blocks, secrets, paths, shell commands, disk cleanup logs,
 * and assistant directives before evidence reaches an LLM or deterministic fallback.
 */
export function preFilterMarkdownForEvidence(
  rawContent: string,
  fileName: string,
  modifiedAtMs?: number
): { filteredText: string; entries: PreFilteredEvidenceEntry[] } {
  const stripped = stripMarkdownFrontmatterAndCode(rawContent)
  const fallbackDate = formatIsoDateFromMs(modifiedAtMs)
  const lines = stripped.split('\n')
  const entries: PreFilteredEvidenceEntry[] = []
  const outputLines: string[] = []
  let currentHeading = ''
  let currentDate = fallbackDate

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed || /^[-*_]{3,}$/.test(trimmed)) {
      continue
    }

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/)
    if (headingMatch) {
      const cleanHeading = stripInlineMarkdown(redactEvidenceText(headingMatch[2]))
      const headingDate = extractIsoDate(cleanHeading)
      if (headingDate) {
        currentDate = headingDate
      }
      if (!cleanHeading || isNoiseOrDirectiveLine(cleanHeading)) {
        currentHeading = ''
        continue
      }
      currentHeading = cleanHeading
      outputLines.push(`## ${cleanHeading}`)
      continue
    }

    const bulletMatch = trimmed.match(/^(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?(.+)$/)
    const rawBody = bulletMatch ? bulletMatch[1] : trimmed
    // Reject lines containing raw shell commands or file paths before redaction masks them.
    if (isNoiseOrDirectiveLine(stripInlineMarkdown(rawBody))) {
      continue
    }
    const cleanLine = stripInlineMarkdown(redactEvidenceText(rawBody))
    if (!cleanLine || isNoiseOrDirectiveLine(cleanLine)) {
      continue
    }

    const lineDate = extractIsoDate(cleanLine) ?? currentDate
    const entryText = cleanLine.replace(/^\[?20\d{2}-\d{2}-\d{2}\]?\s*[-–—·:]?\s*/, '').trim()
    if (!entryText || isNoiseOrDirectiveLine(entryText)) {
      continue
    }

    entries.push({
      heading: currentHeading,
      text: entryText,
      ...(lineDate ? { date: lineDate } : {}),
      sourceFile: fileName
    })
    outputLines.push(bulletMatch ? `- ${entryText}` : entryText)
  }

  return {
    filteredText: outputLines.join('\n').trim(),
    entries
  }
}
