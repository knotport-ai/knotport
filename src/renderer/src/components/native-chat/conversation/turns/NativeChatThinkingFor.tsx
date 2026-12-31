import { useTranslate } from '@/i18n/use-translate'
import { formatNativeChatDuration } from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-status'
import { useNativeChatElapsedSeconds } from './use-native-chat-elapsed-seconds'

/** How long the agent has been on its thought. The line it stands in is read out as it changes, so the
 *  seconds are only drawn. */
export function NativeChatThinkingFor({
  startedAt
}: {
  /** On this client's clock; null counts from when the thought is first seen. */
  startedAt: number | null
}): React.JSX.Element {
  const t = useTranslate()
  // From one second, as the ended thought says.
  const seconds = Math.max(1, useNativeChatElapsedSeconds(startedAt, true))
  return (
    <span className="min-w-0 truncate tabular-nums">
      <span className="sr-only">{t('components.native-chat.status.thinking', 'Thinking')}</span>
      <span aria-hidden data-native-chat-thinking-for="">
        {t('components.native-chat.status.thinkingFor', 'Thinking for {{duration}}', {
          duration: formatNativeChatDuration(seconds)
        })}
      </span>
    </span>
  )
}
