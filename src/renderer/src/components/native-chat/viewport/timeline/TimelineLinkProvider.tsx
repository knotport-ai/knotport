import { useMemo, useState, type ReactNode } from 'react'
import type { NativeChatFind } from '../find/use-native-chat-find'
import { TimelineLink, TimelineLinkContext } from './timeline-link'

/** At each chat's root, around its transcript, its search popover and its message menu. */
export function TimelineLinkProvider({
  find,
  chatKey,
  children
}: {
  find: Pick<NativeChatFind, 'isOpen' | 'open' | 'close'>
  chatKey: string | null
  children: ReactNode
}): React.JSX.Element {
  const [link] = useState(() => new TimelineLink())
  const { isOpen, open, close } = find
  const value = useMemo(
    () => ({
      link,
      chatKey,
      searchOpen: isOpen,
      openSearch: open && (() => open()),
      closeSearch: () => close()
    }),
    [chatKey, close, isOpen, link, open]
  )
  return <TimelineLinkContext value={value}>{children}</TimelineLinkContext>
}
