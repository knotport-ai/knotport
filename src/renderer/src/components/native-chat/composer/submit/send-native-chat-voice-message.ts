import type { AgentJournalMessageItem } from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import { JournalVoiceAttachment } from '../../../../../../shared/conversations/chat-voice-attachment-schema'
import type { NativeChatStructuredComposerTransport } from './native-chat-structured-composer-transport'

export async function sendNativeChatVoiceMessage(
  transport: NativeChatStructuredComposerTransport | undefined,
  voice: NonNullable<AgentJournalMessageItem['voice']>
): Promise<boolean> {
  if (
    !transport ||
    transport.sendOut ||
    transport.sendBlockedReason !== undefined ||
    transport.sessionPending ||
    !JournalVoiceAttachment.safeParse(voice).success
  ) {
    return false
  }
  const reveal = transport.captureAdmittedReveal?.() ?? transport.onSubmitted
  return new Promise<boolean>((resolve, reject) => {
    // Treat the transcript as quoted voice content even when the first spoken word starts with a slash.
    const sent = transport.send(`Voice message transcript:\n${voice.transcript}`, [], {
      voice,
      callerKeepsText: true,
      onSettled: (outcome) => resolve(outcome === 'recorded' || outcome === 'unconfirmed')
    })
    void Promise.resolve(sent).then((accepted) => {
      if (accepted === true) {
        reveal?.()
      } else if (accepted === false) {
        resolve(false)
      }
    }, reject)
  })
}
