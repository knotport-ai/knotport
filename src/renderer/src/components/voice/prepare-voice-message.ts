import type { ChatVoiceAttachment } from '../../../../shared/conversations/chat-attachments'
import type { AgentJournalMessageItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { markVoiceMessageForEntrance } from './use-voice-message-entrance'
import { translate } from '@/i18n/i18n'
import { buildVoiceAttachmentFromBlob } from './voice-recorder-format'
import { voiceFailureFromError, voiceFailureFromResult, type VoiceFailure } from './voice-failure'
import { transcribeAudioBlob } from './voice-transcription'

export type VoiceMessageDelivery = {
  locale: string
  send: (voice: NonNullable<AgentJournalMessageItem['voice']>) => Promise<boolean>
}

const sendFailed = (): string =>
  translate('voice.sendVoiceFailed', 'Could not send the voice message. Try again.')

export async function prepareVoiceMessage(
  capture: Parameters<typeof buildVoiceAttachmentFromBlob>[0],
  isCurrent: () => boolean,
  delivery?: VoiceMessageDelivery
): Promise<
  | { attachment: ChatVoiceAttachment; failure?: never }
  | { failure: VoiceFailure; attachment?: never }
  | null
> {
  const built = await buildVoiceAttachmentFromBlob(capture)
  if (!isCurrent()) {
    return null
  }
  if (!built.ok) {
    return { failure: { kind: 'generic', message: built.error } }
  }
  if (!delivery) {
    markVoiceMessageForEntrance(built.attachment.id)
    return { attachment: built.attachment }
  }

  try {
    const result = await transcribeAudioBlob(capture.blob, delivery.locale)
    if (!isCurrent()) {
      return null
    }
    if (!result.ok) {
      return { failure: voiceFailureFromResult(result) }
    }
    const transcript = result.text.trim()
    if (!transcript) {
      return {
        failure: {
          kind: 'generic',
          message: translate('voice.noAudio', 'Voice message audio is unavailable.')
        }
      }
    }
    const attachment = { ...built.attachment, waveform: [...built.attachment.waveform], transcript }
    markVoiceMessageForEntrance(attachment.id)
    if (await delivery.send(attachment)) {
      return { attachment }
    }
  } catch (error) {
    return { failure: voiceFailureFromError(error, sendFailed()) }
  }
  return { failure: { kind: 'generic', message: sendFailed() } }
}
