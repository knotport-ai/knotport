// Reads a failed turn or refused send as a provider limit: a spent quota (switch now, remember its
// reset) or short-term throttling (back off, switch only if it persists). Anything else is not ours.
import { usageLimitResetsAt } from '../../../shared/agent-session/failures/agent-session-usage-limit'
import { providerResetWaitMs } from '../../acp/acp-dialects/provider-reset-wait'
import { claudeLimitLine } from '../../claude/structured/journal/claude-limit-line'

export type ProviderLimitEvidence = {
  /** The failure kind the provider's translator chose (AgentSessionFailureKind), when any. */
  failureKind?: string
  text?: string
  detail?: string
  /** HTTP status the provider reported, when it gave one. */
  status?: number
  /** A reset the translator already read, epoch ms. */
  resetsAt?: number
}

export type ProviderLimitVerdict = { kind: 'quota'; resetsAt?: number } | { kind: 'throttle' }

// Spent quota as Claude, Codex, Antigravity, Gemini and OpenAI-compatible agents word it.
const QUOTA_WORDS = [
  /\byou(?:'|\u2019)ve hit your (?:[\w-]+ )*limit\b/i,
  /\bclaude ai usage limit reached\b/i,
  /\busage limit (?:reached|has been reached|exceeded)\b/i,
  /\busage_limit_reached\b|\busageLimitExceeded\b/i,
  /\bindividual quota reached\b/i,
  /\bexhausted your (?:daily )?(?:quota|capacity)\b/i,
  /\bexceeded your current quota\b/i,
  /\binsufficient_quota\b/i,
  /\bout of extra usage\b/i,
  /\bquota exceeded for quota metric\b[^\n]*\bper day\b/i,
  /\bdaily (?:request )?(?:quota|limit)\b[^\n]*\b(?:reached|exceeded|exhausted)\b/i
]

// Throttling: the request was refused for now, not because the plan ran out.
const THROTTLE_WORDS = [
  /\bexceeded retry limit, last status: 429\b/i,
  /\b429\b[^\n]{0,40}\btoo many requests\b/i,
  /\btoo many requests\b/i,
  /\brate[ _-]?limit(?:ed|_exceeded| exceeded| reached)?\b/i,
  /\bRESOURCE_EXHAUSTED\b/,
  /\bquota exceeded for quota metric\b/i,
  /\boverloaded_error\b|\bAPI is overloaded\b/i
]

const CLAUDE_LIMIT_LEAD = /you(?:'|\u2019)ve hit your|claude ai usage limit reached/i
const TRY_AGAIN_AT =
  /\btry again at (?:([A-Z][a-z]{2})[a-z]* (\d{1,2})(?:st|nd|rd|th)?,? (?:(\d{4}),? )?)?(\d{1,2})(?::(\d{2}))? ?(am|pm)\b/i
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const DAY_MS = 24 * 60 * 60 * 1000

/** A failure's words as one provider limit, or null when it names none (a crash, a bad setting). */
export function classifyProviderLimit(
  evidence: ProviderLimitEvidence,
  now: number = Date.now()
): ProviderLimitVerdict | null {
  const words = [evidence.text, evidence.detail].filter(Boolean).join('\n')
  if (evidence.failureKind === 'usageLimitReached' || QUOTA_WORDS.some((re) => re.test(words))) {
    const resetsAt = usageLimitResetsAt(evidence.resetsAt, now) ?? providerLimitResetsAt(words, now)
    return resetsAt === undefined ? { kind: 'quota' } : { kind: 'quota', resetsAt }
  }
  if (evidence.status === 429 || THROTTLE_WORDS.some((re) => re.test(words))) {
    return { kind: 'throttle' }
  }
  return null
}

/** The reset a limit's words name, epoch ms: a wait ("Resets in 93h42m", "try again in 2 days"),
 *  Claude's clock line, a legacy epoch suffix, or Codex's "try again at 3:18 PM". */
export function providerLimitResetsAt(words: string, now: number): number | undefined {
  for (const line of words.split('\n')) {
    // A refusal can quote Claude's line mid-sentence.
    const start = line.search(CLAUDE_LIMIT_LEAD)
    const claude =
      start === -1 ? null : claudeLimitLine(line.slice(start).replace(/["\u201d'.]+$/, ''), now)
    if (claude?.resetsAt !== undefined) {
      return claude.resetsAt
    }
  }
  const wait = providerResetWaitMs(words.replace(/\btry again in\b/gi, 'retry in'))
  if (wait !== undefined) {
    return usageLimitResetsAt(Math.round(now + wait), now)
  }
  return usageLimitResetsAt(tryAgainAt(words, now), now)
}

function tryAgainAt(words: string, now: number): number | undefined {
  const match = TRY_AGAIN_AT.exec(words)
  if (!match) {
    return undefined
  }
  const [, monthName, dayText, yearText, hourText, minuteText, meridiem] = match
  const hour = (Number(hourText) % 12) + (meridiem.toLowerCase() === 'pm' ? 12 : 0)
  const minute = minuteText ? Number(minuteText) : 0
  if (hour > 23 || minute > 59) {
    return undefined
  }
  const today = new Date(now)
  if (!monthName) {
    const at = new Date(today.getFullYear(), today.getMonth(), today.getDate(), hour, minute)
    return at.getTime() > now ? at.getTime() : at.getTime() + DAY_MS
  }
  const month = MONTHS.indexOf(monthName.toLowerCase())
  if (month === -1) {
    return undefined
  }
  const year = yearText ? Number(yearText) : today.getFullYear()
  return new Date(year, month, Number(dayText), hour, minute).getTime()
}

/** Same-provider retries a throttled chat gets before it moves to another agent. */
export const THROTTLE_RETRIES_BEFORE_SWITCH = 2
const THROTTLE_BACKOFF_BASE_MS = 30_000
const THROTTLE_BACKOFF_MAX_MS = 5 * 60_000

/** Exponential wait before throttled retry `attempt` (1-based), jittered ±25% so chats that were
 *  throttled together do not retry together. */
export function throttleBackoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(
    THROTTLE_BACKOFF_BASE_MS * 2 ** Math.max(0, attempt - 1),
    THROTTLE_BACKOFF_MAX_MS
  )
  return Math.round(base * (0.75 + Math.min(Math.max(random(), 0), 1) * 0.5))
}
