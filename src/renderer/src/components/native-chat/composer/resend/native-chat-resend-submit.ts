import { completeNativeChatStructuredUserAction } from '../submit/native-chat-structured-user-action'
import type { StructuredAgentSessionSendOutcome } from '../../session/structured/delivery/structured-agent-session-send-runtime'
import type { ResendSession } from './native-chat-resend-context'
import { plainResendText } from './native-chat-resend-targets'

export type ResendDraft = {
  text: string
  state: 'editing' | 'sending' | 'failed' | 'unconfirmed'
}

export function canResend(session: ResendSession, draft: ResendDraft): boolean {
  const { transport, target, available } = session
  return (
    available &&
    !transport.sendOut &&
    !transport.sendBlockedReason &&
    !transport.sessionPending &&
    draft.state !== 'sending' &&
    draft.state !== 'unconfirmed' &&
    draft.text.trim() !== target.original.trim() &&
    plainResendText(draft.text)
  )
}

/** Admission reserves a fresh operation. Only settlement can release the edit buffer. */
export async function submitResend(
  session: ResendSession,
  draft: ResendDraft,
  alternate: boolean,
  settle: (outcome: StructuredAgentSessionSendOutcome) => void
): Promise<void> {
  const { transport, agent } = session
  try {
    const admission = transport.send(draft.text, [], {
      callerKeepsText: true,
      onSettled: settle,
      ...(alternate ? { alternate: true } : {})
    })
    if (admission !== false) {
      transport.onSubmitted?.()
    }
    if (!(await admission)) {
      settle('returned')
      return
    }
    completeNativeChatStructuredUserAction(agent, transport, undefined)
  } catch {
    settle('unconfirmed')
  }
}
