// One reading of why a Bot turn failed, for every path that fails over (a group, a DM, Private
// Mode, a Home chat): a spent quota, throttling, a provider unavailable for now, an account that
// must sign in again, or an agent that could not start. Null is anything else: a Stop, a policy
// refusal, a crash with no provider words, or a turn whose tools may already have acted.
import {
  BOT_AUTH_FAILURE_KINDS,
  BOT_START_FAILURE_KINDS,
  BOT_TRANSIENT_FAILURE_KINDS,
  isUsageLimitError,
  type BotTurnFailureVerdict
} from '../../../shared/bots/provider-failover'
import { readBotTurnFailure } from '../../../shared/bots/bot-turn-failure'
import { classifyProviderLimit, type ProviderLimitEvidence } from './provider-limit-classification'

export type BotTurnFailureEvidence = ProviderLimitEvidence & {
  /** The error's class name; some errors are never a provider's failure. */
  name?: string
  /** A code the error carries; a confinement refusal names its own. */
  code?: string
  /** Work inside the turn may have changed something: it is never replayed elsewhere. */
  toolsRan?: boolean
}

/** Same-agent retries a turn gets after the provider was unavailable, before it moves on. */
export const TRANSIENT_RETRIES_BEFORE_SWITCH = 1
/** The wait before that retry: long enough for a blip to pass, short enough for a chat. */
export const TRANSIENT_RETRY_DELAY_MS = 5_000

// Errors that are a person's Stop, Knotport's own refusal, or a policy decision: never a provider's.
const NEVER_FAILOVER_ERROR_NAMES: ReadonlySet<string> = new Set([
  'AbortError',
  'UnsupportedConfinedBotAgentError',
  'ModelPolicyConfinementError',
  'OwnerCommandVerificationError',
  'BotSessionRefusedError'
])
const NEVER_FAILOVER_CODES: ReadonlySet<string> = new Set([
  'CONFINED_AGENT_UNSUPPORTED',
  'MODEL_POLICY_CONFINED'
])
// Kinds that end a turn for reasons another agent cannot mend, however their words read.
const NEVER_FAILOVER_KINDS: ReadonlySet<string> = new Set([
  'cancelled',
  'chatClosed',
  'hostStopped',
  'commandRefused',
  'commandUnavailable',
  'queueFull',
  'emptyMessage',
  'attachmentInvalid',
  'attachmentUnreadable',
  'notDelivered',
  'unconfirmed',
  'providerRetrying'
])
const ABORTED_OR_REFUSED_WORDS = /^Bot turn aborted$|^Bot turn refused: /
// Words a plain error names when no typed kind reached it.
const AUTH_WORDS =
  /\bnotSignedIn\b|\bnot (?:signed|logged) in\b|\bsign(?:ed)?[ -]?in\b|\blog(?:ged)?[ -]?in\b|\bunauthorized\b|\bunauthenticated\b|\bauthentication\b|\binvalid[ _]api[ _]key\b|\bapi[ _]key\b|\bcredential/i
const START_WORDS =
  /\bcliMissing\b|\bproviderStartFailed\b|\bENOENT\b|\bcommand not found\b|\bnot installed\b|\bcould not start\b/i
const TRANSIENT_WORDS =
  /\b50[0-4]\b|\binternal server error\b|\bbad gateway\b|\bservice unavailable\b|\bgateway time-?out\b|\btimed? ?out\b|\bETIMEDOUT\b|\bECONNRESET\b|\bECONNREFUSED\b|\bENOTFOUND\b|\bEAI_AGAIN\b|\bEPIPE\b|\bnetwork (?:error|failure|unavailable|unreachable)\b|\bfetch failed\b|\bsocket hang up\b|\bstream disconnected\b|\bconnection (?:reset|refused|closed)\b|\bproviderUnavailable\b|\bproviderResponseFailed\b/i

function isTransientStatus(status: number | undefined): boolean {
  return status !== undefined && status >= 500 && status <= 504
}

/** The cause a failure's typed kind, status and words name, with no regard to whether the turn
 *  may fail over: the words a person reads use this. */
export function botTurnFailureCause(
  evidence: BotTurnFailureEvidence,
  now: number = Date.now()
): BotTurnFailureVerdict | null {
  const limit = classifyProviderLimit(evidence, now)
  if (limit) {
    return limit
  }
  const kind = evidence.failureKind
  if (kind !== undefined) {
    if (BOT_AUTH_FAILURE_KINDS.has(kind)) {
      return { kind: 'auth' }
    }
    if (BOT_START_FAILURE_KINDS.has(kind)) {
      return { kind: 'start-failed' }
    }
    if (BOT_TRANSIENT_FAILURE_KINDS.has(kind)) {
      return { kind: 'transient' }
    }
  }
  if (isTransientStatus(evidence.status)) {
    return { kind: 'transient' }
  }
  const words = [evidence.text, evidence.detail].filter(Boolean).join('\n')
  if (AUTH_WORDS.test(words)) {
    return { kind: 'auth' }
  }
  if (START_WORDS.test(words)) {
    return { kind: 'start-failed' }
  }
  if (TRANSIENT_WORDS.test(words)) {
    return { kind: 'transient' }
  }
  // The words the group runner matched before typed kinds reached it: a limit without a reset.
  return isUsageLimitError(words) ? { kind: 'quota' } : null
}

/** How failover reads a failed turn's evidence: its cause, or null when the turn must not move. */
export function classifyBotTurnFailureEvidence(
  evidence: BotTurnFailureEvidence,
  now: number = Date.now()
): BotTurnFailureVerdict | null {
  if (
    (evidence.name !== undefined && NEVER_FAILOVER_ERROR_NAMES.has(evidence.name)) ||
    (evidence.code !== undefined && NEVER_FAILOVER_CODES.has(evidence.code)) ||
    (evidence.failureKind !== undefined && NEVER_FAILOVER_KINDS.has(evidence.failureKind)) ||
    (evidence.text !== undefined && ABORTED_OR_REFUSED_WORDS.test(evidence.text.trim()))
  ) {
    return null
  }
  // A turn that may already have acted is never run again elsewhere: that could act twice.
  if (evidence.toolsRan === true) {
    return null
  }
  return botTurnFailureCause(evidence, now)
}

/** The evidence an error carries, in the classifier's shape. */
export function botTurnFailureEvidence(error: unknown): BotTurnFailureEvidence {
  const read = readBotTurnFailure(error)
  return {
    text: read.message,
    ...(read.name !== undefined ? { name: read.name } : {}),
    ...(read.code !== undefined ? { code: read.code } : {}),
    ...(read.kind !== undefined ? { failureKind: read.kind } : {}),
    ...(read.detail !== undefined ? { detail: read.detail } : {}),
    ...(read.status !== undefined ? { status: read.status } : {}),
    ...(read.resetsAt !== undefined ? { resetsAt: read.resetsAt } : {}),
    ...(read.toolsRan !== undefined ? { toolsRan: read.toolsRan } : {})
  }
}

/** How failover reads an error a Bot turn threw. */
export function classifyBotTurnFailure(
  error: unknown,
  now: number = Date.now()
): BotTurnFailureVerdict | null {
  return classifyBotTurnFailureEvidence(botTurnFailureEvidence(error), now)
}
