import { useContext } from 'react'
import { Star, StarOff } from 'lucide-react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { toggleMessageStar, useMessageStars } from './message-stars'
import { TimelineLinkContext, useTimelineLinkState } from './timeline-link'

/** Stars a message the chat's timeline shows, which its Starred filter then finds. */
export function MessageStarMenuItem({
  messageId
}: {
  messageId: string | null
}): React.JSX.Element | null {
  const t = useTranslate()
  const chatKey = useContext(TimelineLinkContext)?.chatKey ?? null
  const { drum } = useTimelineLinkState()
  const stars = useMessageStars(chatKey)
  if (
    chatKey === null ||
    messageId === null ||
    !drum?.items.some((item) => item.rowId === messageId)
  ) {
    return null
  }
  const starred = stars.has(messageId)
  return (
    <DropdownMenuItem
      data-message-menu-star={starred ? 'unstar' : 'star'}
      onSelect={() => toggleMessageStar(chatKey, messageId)}
    >
      {starred ? <StarOff /> : <Star />}
      {starred
        ? t('conversations.messageMenu.unstar', 'Unstar')
        : t('conversations.messageMenu.star', 'Star')}
    </DropdownMenuItem>
  )
}
