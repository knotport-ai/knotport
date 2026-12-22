// The host journals restart notes in English; a client words them itself.

import type { Translate } from '@/i18n/use-translate'
import {
  AGENT_SESSION_RESTART_CONTINUATION_NOTE as CONTINUED,
  AGENT_SESSION_RESTART_CONTINUATION_REFUSED_NOTE as REFUSED,
  AGENT_SESSION_RESTART_CONTINUATION_UNCONFIRMED_NOTE as UNCONFIRMED,
  AGENT_SESSION_RESTART_NOT_CONNECTED_NOTE as NOT_CONNECTED,
  type AgentSessionRestartContinuationResult
} from '../../../../../../shared/agent-session/lifecycle/stopping/agent-session-restart-continuation'

const WORDS: Record<AgentSessionRestartContinuationResult, (t: Translate) => string> = {
  continued: (t) => t('components.native-chat.notices.restartContinued', CONTINUED),
  refused: (t) => t('components.native-chat.notices.restartContinueRefused', REFUSED),
  unconfirmed: (t) => t('components.native-chat.notices.restartContinueUnconfirmed', UNCONFIRMED),
  'not-connected': (t) => t('components.native-chat.notices.restartNotConnected', NOT_CONNECTED)
}

/** What the note of this result says, in the UI language, whatever words its host used for it. */
export function agentSessionRestartResultText(
  result: AgentSessionRestartContinuationResult,
  t: Translate
): string {
  return WORDS[result](t)
}
