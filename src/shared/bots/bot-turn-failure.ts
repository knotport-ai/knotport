// A Bot turn's failure with the typed facts provider failover classifies it by. The message keeps
// the `Bot turn failed: <kind>` sentence older readers match on; the facts ride beside it, and the
// provider's own words never reach a chat.
import { isAgentSessionFailureKind } from '../agent-session/failures/agent-session-failure-kinds'

export type BotTurnFailureFacts = {
  /** The shared failure kind (AgentSessionFailureKind) the provider's translator chose, when any. */
  kind?: string
  /** The provider's own words, when it wrote some. */
  detail?: string
  /** The HTTP status the provider reported, when it gave one. */
  status?: number
  /** A usage limit's reset the agent named, epoch ms. */
  resetsAt?: number
  /** Work inside the failed turn may have changed something outside the chat (a write, a send, a
   *  command): the turn is never replayed on another provider. */
  toolsRan?: boolean
}

export class BotTurnFailureError extends Error {
  readonly kind?: string
  readonly detail?: string
  readonly status?: number
  readonly resetsAt?: number
  readonly toolsRan: boolean

  constructor(facts: BotTurnFailureFacts = {}, message?: string) {
    super(message ?? (facts.kind ? `Bot turn failed: ${facts.kind}` : 'Bot turn failed'))
    this.name = 'BotTurnFailureError'
    if (facts.kind !== undefined) {
      this.kind = facts.kind
    }
    if (facts.detail !== undefined) {
      this.detail = facts.detail
    }
    if (facts.status !== undefined) {
      this.status = facts.status
    }
    if (facts.resetsAt !== undefined) {
      this.resetsAt = facts.resetsAt
    }
    this.toolsRan = facts.toolsRan === true
  }
}

const BOT_TURN_FAILED_SENTENCE = /^Bot turn failed: ([A-Za-z]+)$/

/** The failure kind an error's message names: `Bot turn failed: <kind>`, or the bare kind itself. */
export function botTurnFailureKindOf(message: string): string | undefined {
  const trimmed = message.trim()
  const named = BOT_TURN_FAILED_SENTENCE.exec(trimmed)?.[1] ?? trimmed
  return isAgentSessionFailureKind(named) ? named : undefined
}

export type BotTurnFailureReading = BotTurnFailureFacts & {
  message: string
  /** The error's class name, for errors that are never a provider's failure. */
  name?: string
  /** A code the error carries, as a confinement refusal does. */
  code?: string
}

/** What an error says about a failed Bot turn: a typed failure's own facts, or those a plain
 *  error's message and fields name. */
export function readBotTurnFailure(error: unknown): BotTurnFailureReading {
  const message = error instanceof Error ? error.message : String(error ?? '')
  if (error instanceof BotTurnFailureError) {
    return {
      message,
      name: error.name,
      ...(error.kind !== undefined ? { kind: error.kind } : {}),
      ...(error.detail !== undefined ? { detail: error.detail } : {}),
      ...(error.status !== undefined ? { status: error.status } : {}),
      ...(error.resetsAt !== undefined ? { resetsAt: error.resetsAt } : {}),
      toolsRan: error.toolsRan
    }
  }
  const fields: Record<string, unknown> =
    typeof error === 'object' && error !== null ? { ...error } : {}
  const kind = typeof fields.kind === 'string' ? fields.kind : botTurnFailureKindOf(message)
  return {
    message,
    ...(error instanceof Error ? { name: error.name } : {}),
    ...(typeof fields.code === 'string' ? { code: fields.code } : {}),
    ...(kind !== undefined ? { kind } : {}),
    ...(typeof fields.detail === 'string' ? { detail: fields.detail } : {}),
    ...(typeof fields.status === 'number' ? { status: fields.status } : {}),
    ...(typeof fields.resetsAt === 'number' ? { resetsAt: fields.resetsAt } : {}),
    ...(fields.toolsRan === true ? { toolsRan: true } : {})
  }
}
