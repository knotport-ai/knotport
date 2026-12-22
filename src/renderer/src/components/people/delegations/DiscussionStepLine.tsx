// What the bot whose turn it is does right now, beside the card's status.
import { useNativeChatElapsedSeconds } from '../../native-chat/conversation/turns/use-native-chat-elapsed-seconds'
import { useTranslate } from '@/i18n/use-translate'

export function DiscussionStepLine({
  label,
  startedAt,
  offline
}: {
  label: string | null
  startedAt: number | null
  offline: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const seconds = useNativeChatElapsedSeconds(startedAt, startedAt !== null && !offline)
  const text = offline
    ? t('people.discussion.offline', 'Offline')
    : [
        label?.trim(),
        startedAt !== null ? t('people.discussion.seconds', '{{seconds}}s', { seconds }) : null
      ]
        .filter(Boolean)
        .join(' · ')
  return text ? (
    <span data-discussion-step="" className="min-w-0 truncate tabular-nums">
      · {text}
    </span>
  ) : null
}
