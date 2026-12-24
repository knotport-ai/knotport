import type { AppState } from '@/store/types'
import type { StructuredAgentSessionState } from '../../../../../../../shared/agent-session/view/live-read/structured-agent-session-reducer'
import type { AgentSessionHistoryPage } from '../../../../../../../shared/agent-session/agent-session-wire'
import type { AgentProviderSessionMetadata } from '../../../../../../../shared/agent-session/lifecycle/agent-session-resume'
import type { NativeChatOlderPageResult } from '../../../viewport/history/native-chat-pagination'
import type { CommandDetailAuthority } from '../../../../../../../shared/agent-session/view/live-read/command-detail-authority'

export type StructuredAgentSessionReadSnapshot = {
  state: StructuredAgentSessionState
  loadingOlder: boolean
  /** Bumped whenever older-page reads are invalidated (open, snapshot, reset, dispose). */
  olderHistoryGeneration: number
  initialHistoryAutoLoad: boolean
  providerSession?: AgentProviderSessionMetadata
  /** A tail page said this personal chat switched agents; sticky, as a chat never switches back. */
  switchedAgent?: true
  /** False from lost contact/read stop until state catches up to the host’s present. */
  current: boolean
}

export type StructuredAgentSessionLoadOlder = (bound?: {
  fromSequence: number
  generation: number
}) => Promise<NativeChatOlderPageResult>

export type StructuredAgentSessionReadOwner = {
  trackSend: (id: string) => {
    issue: () => void
    settle: (uncertain: boolean) => void
  }
  admit: (
    intent: string,
    valid: () => boolean,
    effect: (attempt: StructuredAgentSessionAdmission) => void | Promise<void>
  ) => Promise<void>
  publishCreated: (page: AgentSessionHistoryPage) => void
  retain: () => () => void
  activate: (effects: StructuredAgentSessionReadEffects) => () => void
  resync?: () => void
  dispose: () => void
  getSnapshot: () => StructuredAgentSessionReadSnapshot
  /** What subscribers render: the snapshot, whose streaming words may trail the rows that draw them. */
  getReaderSnapshot: () => StructuredAgentSessionReadSnapshot
  loadOlder: StructuredAgentSessionLoadOlder
  retainHistory: () => () => void
  trimHistory: () => void
  /** Trims retained history to the newest own-items fitting within `maxBytes`. */
  trimHistoryToByteBudget?: (maxBytes: number) => void
  subscribe: (listener: () => void) => () => void
  subscribeCommandsChanged: (listener: () => void) => () => void
  /** This reader's exact-command credit; openings are created only from it. */
  commandDetails?: Pick<CommandDetailAuthority, 'open' | 'inspect'>
}

export type StructuredAgentSessionAdmission = {
  current: () => boolean
  busy: () => boolean
  signal: AbortSignal
}

export type StructuredAgentSessionReadEffects = {
  getState: () => AppState
  subscribeRetryNow: (retry: () => void) => () => void
  /** This reader draws reply and reasoning text, so the host may send it live text while shown. */
  showsReplyText?: boolean
}

/** Whether any active reader of a chat draws its reply text, and when that changes. */
export type StructuredAgentSessionReplyTextInterest = {
  shown: () => boolean
  subscribe: (changed: () => void) => () => void
}
