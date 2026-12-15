import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import { isDeliveredNativeChatUserMessage } from '../../../../shared/native-chat/input/questions/native-chat-ask-answer'
import { listeningLimits, type ListeningContext } from '../../../../shared/speech/listening'
import { useListening } from './listening-store'

/** Only delivered text in the consented chat belongs in a model request. */
export function captureListeningMessages(id: string, messages: NativeChatMessage[]): void {
  const { active } = useListening.getState()
  if (!active?.ai || active.id !== id || active.phase === 'paused') {
    return
  }
  const userMessages: ListeningContext['userMessages'] = []
  const since = Math.max(active.contextSince, Date.now() - listeningLimits.windowMs)
  for (let i = messages.length - 1; i >= 0 && userMessages.length < listeningLimits.messages; i--) {
    const message = messages[i]!
    if (
      !message.timestamp ||
      message.timestamp < since ||
      !isDeliveredNativeChatUserMessage(message) ||
      message.knotportNotice ||
      message.command ||
      message.asker ||
      message.typist ||
      message.automationRun
    ) {
      continue
    }
    const text = message.blocks
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join(' ')
      .trim()
      .slice(0, listeningLimits.text)
    if (text) {
      userMessages.unshift({ timestamp: message.timestamp, text })
    }
  }
  if (JSON.stringify(active.userMessages) !== JSON.stringify(userMessages)) {
    useListening.setState({ active: { ...active, userMessages } })
  }
}
