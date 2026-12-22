// The host journals restart notes in English; a client words them itself.

import {
  AGENT_SESSION_RESTART_CONTINUATION_NOTE as CONTINUED,
  AGENT_SESSION_RESTART_CONTINUATION_REFUSED_NOTE as REFUSED,
  AGENT_SESSION_RESTART_CONTINUATION_UNCONFIRMED_NOTE as UNCONFIRMED,
  AGENT_SESSION_RESTART_NOT_CONNECTED_NOTE as NOT_CONNECTED,
  type AgentSessionRestartContinuationResult
} from '../../../../../../src/shared/agent-session/lifecycle/stopping/agent-session-restart-continuation'
import type { Translate } from '../../../../i18n/mobile-i18n'

const WORDS: Record<AgentSessionRestartContinuationResult, (t: Translate) => string> = {
  continued: (t) => t('chat.restartNote.continued', CONTINUED),
  refused: (t) => t('chat.restartNote.refused', REFUSED),
  unconfirmed: (t) => t('chat.restartNote.unconfirmed', UNCONFIRMED),
  'not-connected': (t) => t('chat.restartNote.notConnected', NOT_CONNECTED)
}

/** What the note of this result says, in the UI language, whatever words its host used for it. */
export function nativeChatRestartResultText(
  result: AgentSessionRestartContinuationResult,
  t: Translate
): string {
  return WORDS[result](t)
}
