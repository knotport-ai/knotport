// One item, in the list's place: a frozen header (title, status, links), then the description
// (clamped), chat, done means and activity scrolling under it, and a comment box that wakes its chat.
// BotItemPane holds it under the back row and sends typing from anywhere in it to the comment box.
// The comment box always stays at the bottom: a reply to the agent's question is a comment, typed there
// or picked from the question's quick replies.
import { useEffect, useLayoutEffect, useRef } from 'react'
import { takePendingBotItemPaneFlash } from '@/components/terminal-pane/input/focus/focused-pane-rim-flash'
import type { BotOnHost } from '@/lib/bot-hosts'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import type { BotItemCommentBoxHandle } from './BotItemCommentBox'
import { useBotItemView } from './use-bot-item-view'
import { BotItemsReadFailed } from './BotItemsReadFailed'
import { BotItemLoading, BotItemUnread } from './BotItemLoading'
import { useFollowReassignedItem } from './BotItemAssigneeMenu'
import { BotItemDeletedNotice } from './BotItemDeletedNotice'
import { BotItemBody } from './BotItemBody'
export { BotItemBody } from './BotItemBody'

export { BotItemDeletedNotice } from './BotItemDeletedNotice'

export function BotItemView({
  bot,
  uid,
  listed,
  takeFocus,
  commentRef,
  nav,
  flashable = true,
  onShown,
  onLoading,
  onGone
}: {
  bot: Bot & BotOnHost
  uid: string
  listed?: BotItem
  commentRef?: React.RefObject<BotItemCommentBoxHandle | null>
  /** Whether the item should take focus as it shows (nothing else in the pane holds it). */
  takeFocus?: () => boolean
  /** The previous / next arrows, for the comment box's tool row. */
  nav?: React.ReactNode
  /** Whether opening this item flashes this view's rim (false for transient inbox popovers). */
  flashable?: boolean
  /** Called once, when the item first shows. */
  onShown?: (item: BotItem) => void
  onLoading?: () => (() => void) | undefined
  onGone?: (uid: string) => void
}): React.JSX.Element {
  const paneRef = useRef<HTMLDivElement | null>(null)
  const view = useBotItemView(bot, uid, listed)
  const { deleted, item } = view
  useFollowReassignedItem(bot, item?.owner.botId, uid)
  useEffect(() => {
    if (deleted) {
      onGone?.(uid)
    }
  }, [deleted, onGone, uid])
  // Once per mount (the view is keyed by item), and once under a replayed effect too.
  const told = useRef(false)
  useEffect(() => {
    if (item && !told.current) {
      told.current = true
      onShown?.(item)
    }
    return !item && !view.failed && !deleted ? onLoading?.() : undefined
  }, [item, onShown, view.failed, deleted, onLoading])
  useLayoutEffect(() => {
    if (flashable && paneRef.current) {
      takePendingBotItemPaneFlash(uid, paneRef.current)
    }
  })
  return (
    <div
      ref={paneRef}
      data-bot-item-pane-uid={flashable ? uid : undefined}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col"
    >
      {!item ? (
        <BotItemUnread takeFocus={takeFocus} failed={view.failed} deleted={deleted} nav={nav}>
          {deleted ? <BotItemDeletedNotice /> : null}
          {view.failed ? <BotItemsReadFailed onRetry={view.retry} /> : null}
          {!view.failed && !deleted ? <BotItemLoading /> : null}
        </BotItemUnread>
      ) : (
        <BotItemBody
          bot={bot}
          view={view}
          item={item}
          notice={deleted ? <BotItemDeletedNotice /> : null}
          deleted={deleted}
          takeFocus={takeFocus}
          commentRef={commentRef}
          nav={nav}
        />
      )}
    </div>
  )
}
