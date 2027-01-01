import type { Translate } from '@/i18n/use-translate'
import type { NativeChatReasoningHeadline } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-reasoning-row'

/** An ended thought's headline in the reader's language. */
export function nativeChatThoughtLabel(
  headline: NativeChatReasoningHeadline,
  t: Translate
): string {
  switch (headline.kind) {
    case 'thoughtFor':
      return t('components.native-chat.thoughtForDuration', 'Thought for {{duration}}', {
        duration: headline.duration
      })
    case 'thought':
      return t('components.native-chat.thought', 'Thought')
    case 'reasoning':
      return t('components.native-chat.reasoning', 'Reasoning')
  }
}
