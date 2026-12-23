import type { AgentTurnOutcome } from '../../../agent-status/lifecycle/agent-turn-outcome'
import type { NativeChatActiveTurnLabel } from './native-chat-turn-status'

/** What the turn-level loader is drawn as. `stopped` settles without a mark: neither a success nor a failure. */
export type AgentLoaderState = 'thinking' | 'working' | 'waiting' | 'done' | 'error' | 'stopped'

export type NativeChatLoaderSignal =
  /** The turn ended. A verdict nobody recorded is unknown, never a success. */
  | { kind: 'settled'; verdict: AgentTurnOutcome | null | undefined }
  /** One step failed and the turn goes on. */
  | { kind: 'step-failed' }
  /** An approval or a question holds the turn until a person answers. */
  | { kind: 'awaiting-person' }
  | { kind: 'tools-running' }
  | { kind: 'live'; label: NativeChatActiveTurnLabel }
  /** A shared chat's or a group's run, which reports a stage instead of a transcript. */
  | { kind: 'run'; stage: 'queued' | 'working' | 'offline' }

/** The one table from what the agent reports to what the loader shows, for every surface. */
export function nativeChatLoaderState(signal: NativeChatLoaderSignal): AgentLoaderState {
  switch (signal.kind) {
    case 'settled':
      return settledLoaderState(signal.verdict)
    case 'step-failed':
      return 'error'
    case 'awaiting-person':
      return 'waiting'
    case 'tools-running':
      return 'working'
    case 'run':
      return signal.stage === 'working' ? 'working' : 'waiting'
    case 'live':
      return liveLoaderState(signal.label)
  }
}

function settledLoaderState(verdict: AgentTurnOutcome | null | undefined): AgentLoaderState {
  switch (verdict) {
    case 'success':
      return 'done'
    case 'failure':
      return 'error'
    // A person's Stop is not a fault, and an end nobody confirmed must not read as finished work.
    case 'cancellation':
    case 'superseded':
    case 'interruption':
    case 'unconfirmed':
    case null:
    case undefined:
      return 'stopped'
  }
}

function liveLoaderState(label: NativeChatActiveTurnLabel): AgentLoaderState {
  switch (label.source) {
    // Rate limits and provider faults: the agent does nothing until the retry is due.
    case 'retry':
    case 'waiting':
      return 'waiting'
    case 'activity':
    case 'compacting':
      return 'working'
    case 'status':
      return label.key === 'thinking' ? 'thinking' : 'working'
  }
}
