// An item's background updates in a bot's chat as one row: the newest sender's mark, the item's title,
// where it stands and "N updates"; updates about no item show the newest line instead. Clicking opens
// the updates in place on a rail, where they stay until clicked again. The row is one line whatever
// arrives, and changes calmly: at most once every 1.5s, latest wins, its words only fading.
import { memo, useCallback, useContext, useId, useLayoutEffect, useMemo, useState } from 'react'
import { Bot, ChevronRight, ListTodo, Zap } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { useAnimatedCollapseOpen } from '@/hooks/useAnimatedCollapseOpen'
import { botItemStatusName } from '@/components/bots/items/bot-item-status-name'
import { BotItemStatusGlyph } from '@/components/bots/items/BotItemStatusGlyph'
import type { BotItemNoteItem } from '../../../../../../shared/bots/bot-item-note'
import { isOpenBotItemStatus } from '../../../../../../shared/bots/bot-items'
import { NativeChatBotItemUpdateRow } from '../../bot-items/NativeChatBotItemUpdateRow'
import { NativeChatBotFoldContext } from './native-chat-bot-fold-context'
import { NativeChatBotItemFoldHead, nativeChatBotItemResult } from './NativeChatBotItemFoldHead'
import { useNativeChatDisclosure } from '../disclosure/native-chat-disclosure-store'
import { NativeChatToolRunMembers } from '../../tools/runs/NativeChatToolRunMembers'
import { NativeChatTranscriptScrollContext } from '../../viewport/scroll/native-chat-transcript-scroll-context'
import {
  nativeChatBotFoldCount,
  nativeChatBotFoldKey,
  botUpdateMemberIds
} from '../../conversation/slots/native-chat-bot-chat-folds'
import { NativeChatAgentMessageMark } from './NativeChatAgentMessageCard'
import { nativeChatBotUpdateLine } from './native-chat-bot-update-line'
import { useNativeChatCalmFoldHead } from './use-native-chat-calm-fold-head'

/** How long the fold takes to close, after which its updates unmount; the opening matches. */
export const NATIVE_CHAT_BOT_FOLD_MS = 260

type FoldMember = { key: string; message: NativeChatMessage; focusable: true }
const membersByMessage = new WeakMap<NativeChatMessage, FoldMember>()

function memberOf(message: NativeChatMessage): FoldMember {
  let member = membersByMessage.get(message)
  if (!member) {
    member = { key: message.id, message, focusable: true }
    membersByMessage.set(message, member)
  }
  return member
}

function UpdateMark({
  message,
  showsWork = false
}: {
  message: NativeChatMessage
  showsWork?: boolean
}): React.JSX.Element {
  if (message.from) {
    return (
      <NativeChatAgentMessageMark message={message} from={message.from} showsWork={showsWork} />
    )
  }
  if (message.botItemNote) {
    return <BotItemStatusGlyph status={message.botItemNote.entries.at(-1)!.status} />
  }
  return message.automationRun ||
    message.automationSaved ||
    message.waitEnded ||
    message.blocks.some((block) => block.type === 'text' && block.automationResult) ? (
    <Zap aria-hidden className="size-3.5 text-chat-foreground-faint" />
  ) : (
    <Bot aria-hidden className="size-3.5 text-chat-foreground-faint" />
  )
}

export const NativeChatBotUpdateFold = memo(function NativeChatBotUpdateFold({
  updates,
  item,
  workerEndIds,
  renderUpdate,
  foldKey,
  revealedMember
}: {
  /** Oldest first; two or more. */
  updates: readonly NativeChatMessage[]
  /** The item they are all about, which heads the fold. */
  item?: BotItemNoteItem
  /** The updates that are the last about their worker. */
  workerEndIds?: ReadonlySet<string>
  /** One update as its own row, under the open fold. */
  renderUpdate: (message: NativeChatMessage) => React.ReactNode
  foldKey?: string
  revealedMember?: string
}): React.JSX.Element {
  const t = useTranslate()
  const detailsId = useId()
  const disclosureKey = foldKey ? `bot-fold:${foldKey}` : nativeChatBotFoldKey(updates)
  const { open: disclosed, setOpen } = useNativeChatDisclosure(disclosureKey, false)
  const transcriptScroll = useContext(NativeChatTranscriptScrollContext)
  const count = useMemo(() => nativeChatBotFoldCount(updates), [updates])
  const head = useNativeChatCalmFoldHead(count, updates.at(-1)!)
  const [shownMember, setShownMember] = useState<string>()
  const revealKey =
    revealedMember || shownMember
      ? updates.find((message) =>
          botUpdateMemberIds(message).includes(revealedMember ?? shownMember!)
        )?.id
      : undefined
  // A navigation request lives one layout. Keep its member mounted after landing.
  useLayoutEffect(() => {
    if (revealedMember && revealKey) {
      setShownMember(revealedMember)
      setOpen(true)
    }
  }, [revealedMember, revealKey, setOpen])
  const open = disclosed || revealKey !== undefined
  const { mounted, expanded } = useAnimatedCollapseOpen(open, NATIVE_CHAT_BOT_FOLD_MS)
  const members = useMemo(() => (mounted ? updates.map(memberOf) : []), [mounted, updates])
  const fold = useMemo(() => ({ item, workerEndIds }), [item, workerEndIds])
  const renderMember = useCallback(
    ({ message }: { message: NativeChatMessage }) => (
      <div
        tabIndex={-1}
        data-native-chat-bot-fold-member={message.id}
        className="-mx-1.5 min-h-5.5 rounded-md px-1.5 py-0.5 focus-visible:bg-foreground/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {item && message.botItemNote ? (
          <NativeChatBotItemUpdateRow note={message.botItemNote} timestamp={message.timestamp} />
        ) : (
          renderUpdate(message)
        )}
      </div>
    ),
    [item, renderUpdate]
  )
  const { sender, line } = nativeChatBotUpdateLine(head.newest, t)
  const countText = t('components.native-chat.botFold.count', '{{count}} updates', {
    count: head.count
  })
  const result = useMemo(
    () => (item ? nativeChatBotItemResult(updates, item.title, t) : ''),
    [item, updates, t]
  )
  const lineText = sender ? `${sender}: ${line}` : line
  const spoken = item
    ? [item.title, botItemStatusName(item.status, t), countText, result].filter(Boolean).join(', ')
    : `${countText}: ${lineText}`
  // The newest agent at work on the item, else the item itself.
  const marked = item ? updates.findLast((message) => message.from) : head.newest
  const previous = head.previous && nativeChatBotUpdateLine(head.previous, t)
  const previousLine =
    previous && (previous.sender ? `${previous.sender}: ${previous.line}` : previous.line)
  return (
    <div data-native-chat-bot-fold="" className="@container/agent-row w-full">
      <div
        data-native-chat-find-skip=""
        className="group/agent-row relative -mx-1 flex h-6 w-[calc(100%+0.5rem)] items-center gap-1.5 rounded-md px-1 font-sans text-xs leading-[1.42] text-chat-foreground-faint hover:bg-foreground/[0.04]"
      >
        <button
          type="button"
          data-native-chat-bot-fold-toggle=""
          aria-expanded={open}
          aria-controls={open ? detailsId : undefined}
          className="absolute inset-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          onClick={() => {
            // Opening by hand stops following the end, so the row stays put and opens downward.
            if (!open) {
              transcriptScroll?.readerLeavesEnd()
            } else {
              setShownMember(undefined)
            }
            setOpen(!open)
          }}
        >
          <span className="sr-only">{spoken}</span>
        </button>
        <span
          aria-hidden
          className="pointer-events-none relative flex min-h-lh shrink-0 items-center"
        >
          <span className="relative flex size-3.5 items-center justify-center">
            {marked ? (
              <UpdateMark
                message={marked}
                showsWork={item !== undefined && isOpenBotItemStatus(item.status)}
              />
            ) : (
              <ListTodo aria-hidden className="size-3.5 text-chat-foreground-faint" />
            )}
          </span>
        </span>
        {item ? (
          <NativeChatBotItemFoldHead item={item} countText={countText} result={result} />
        ) : (
          <>
            <span
              key={`count:${head.count}`}
              aria-hidden
              data-native-chat-bot-fold-count=""
              className="pointer-events-none shrink-0 whitespace-nowrap font-medium text-chat-foreground duration-120 animate-in fade-in-25 motion-reduce:animate-none"
            >
              {countText}
            </span>
            <span
              aria-hidden
              className="pointer-events-none relative min-w-0 max-w-[48ch] grow basis-0"
            >
              {previousLine && previousLine !== lineText ? (
                <span
                  key={`old:${head.revision}`}
                  className="native-chat-bot-fold-outgoing absolute inset-0 truncate motion-reduce:hidden"
                >
                  {previousLine}
                </span>
              ) : null}
              <span
                key={lineText}
                data-native-chat-bot-fold-line=""
                className="block truncate duration-240 animate-in fade-in-0 motion-reduce:animate-none"
              >
                {lineText}
              </span>
            </span>
          </>
        )}
        <ChevronRight
          aria-hidden
          className={cn(
            'pointer-events-none relative ml-auto size-3.5 shrink-0 translate-x-1.25 transition-transform duration-240 ease-out motion-reduce:transition-none dark:opacity-70',
            open && 'rotate-90'
          )}
        />
      </div>
      {mounted ? (
        <div
          id={detailsId}
          className="native-chat-bot-fold-body"
          data-expanded={expanded || revealKey ? '' : undefined}
          data-instant={revealKey ? '' : undefined}
          inert={!open}
        >
          <div>
            <NativeChatBotFoldContext.Provider value={fold}>
              <NativeChatToolRunMembers
                rows={members}
                renderRow={renderMember}
                measurementKey={disclosureKey}
                revealRowKey={revealKey}
                botUpdates
              />
            </NativeChatBotFoldContext.Provider>
          </div>
        </div>
      ) : null}
    </div>
  )
})
