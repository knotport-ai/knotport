// Pure session taint tracker and policy helper: marks turns tainted when untrusted external,
// shared-group, or webhook content enters context so high-risk sinks require owner approval.
import { BoundedMap } from '../../shared/collections/bounded-map'

export type TaintReason =
  | 'untrusted_webhook'
  | 'shared_group_message'
  | 'external_connector'
  | 'non_owner_turn'
  | 'bot_handoff'
  /** A question that came out of a discussion with another person's bot. */
  | 'peer_bot_discussion'
  | (string & {})

export type TaintSink =
  | 'shell_exec'
  | 'file_write'
  | 'external_write'
  | 'network_publish'
  | 'mcp_write'
  | 'worker_start'
  | 'bot_handoff'
  | 'file_read'
  | 'chat_read'
  | 'web_search'
  | (string & {})

export type TaintState = Readonly<{
  tainted: boolean
  reasons: readonly string[]
  markedAt: number | null
}>

const HIGH_RISK_SINKS: ReadonlySet<string> = new Set([
  'shell_exec',
  'file_write',
  'external_write',
  'network_publish',
  'mcp_write',
  'worker_start',
  'bot_handoff',
  'git_push',
  'secret_read'
])

const HIGH_RISK_SINK_PATTERN = /(?:^|_)(?:write|exec|delete|push|publish|send|mutate|post|create)$/i

/** Whether executing `sink` while the session is tainted must require explicit owner approval. */
export function shouldRequireOwnerApprovalForSink(sink: TaintSink, tainted: boolean): boolean {
  if (!tainted) {
    return false
  }
  const normalized = sink.trim().toLowerCase()
  if (!normalized) {
    return true
  }
  return HIGH_RISK_SINKS.has(normalized) || HIGH_RISK_SINK_PATTERN.test(normalized)
}

export class SessionTaintTracker {
  private readonly reasons = new Set<string>()
  private markedAt: number | null = null

  constructor(private readonly now: () => number = Date.now) {}

  markTainted(reason: TaintReason): TaintState {
    const normalized = reason.trim()
    if (normalized) {
      this.reasons.add(normalized)
    } else {
      this.reasons.add('untrusted_input')
    }
    if (this.markedAt === null) {
      this.markedAt = this.now()
    }
    return this.getState()
  }

  isTainted(): boolean {
    return this.reasons.size > 0
  }

  shouldRequireOwnerApprovalForSink(sink: TaintSink): boolean {
    return shouldRequireOwnerApprovalForSink(sink, this.isTainted())
  }

  getState(): TaintState {
    return Object.freeze({
      tainted: this.reasons.size > 0,
      reasons: Object.freeze([...this.reasons]),
      markedAt: this.markedAt
    })
  }
}

export function createSessionTaintTracker(now?: () => number): SessionTaintTracker {
  return new SessionTaintTracker(now)
}

const sessionTaints = new BoundedMap<string, SessionTaintTracker>({ maxEntries: 5_000 })

// Provisional preflight and journal-owned input each hold an independent token.
// Releasing an older operation cannot clear or restore another operation's mark.
const automationInputs = new Map<string, Set<TaintState>>()

export function prepareAutomationInput(sessionId: string, reason: string) {
  const state = createSessionTaintTracker().markTainted(reason)
  const inputs = automationInputs.get(sessionId) ?? new Set<TaintState>()
  inputs.add(state)
  automationInputs.set(sessionId, inputs)
  return () => {
    if (inputs.delete(state) && !inputs.size && automationInputs.get(sessionId) === inputs) {
      automationInputs.delete(sessionId)
    }
  }
}

/** Records taint on `sessionId` (sticky for the session's lifetime unless explicitly cleared). */
export function markSessionTainted(sessionId: string, reason: TaintReason): TaintState {
  let tracker = sessionTaints.get(sessionId)
  if (!tracker) {
    tracker = new SessionTaintTracker()
    sessionTaints.set(sessionId, tracker)
  }
  return tracker.markTainted(reason)
}

export function isSessionTainted(sessionId: string): boolean {
  return automationInputs.has(sessionId) || sessionTaints.peek(sessionId)?.isTainted() === true
}

export function getSessionTaintState(sessionId: string): TaintState {
  const sticky = sessionTaints.peek(sessionId)?.getState()
  const inputs = automationInputs.get(sessionId)
  if (!inputs) {
    return sticky ?? Object.freeze({ tainted: false, reasons: Object.freeze([]), markedAt: null })
  }
  const reasons = new Set(sticky?.reasons)
  let markedAt = sticky?.markedAt ?? Infinity
  for (const input of inputs) {
    for (const reason of input.reasons) {
      reasons.add(reason)
    }
    markedAt = Math.min(markedAt, input.markedAt ?? Infinity)
  }
  return Object.freeze({ tainted: true, reasons: Object.freeze([...reasons]), markedAt })
}

export function clearSessionTaint(sessionId: string): void {
  automationInputs.delete(sessionId)
  sessionTaints.delete(sessionId)
}
