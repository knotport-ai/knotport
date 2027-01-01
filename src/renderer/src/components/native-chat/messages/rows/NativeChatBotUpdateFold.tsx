// Background updates that came one after another as one row: the marks of what they came from, "N
// updates" and the newest one's line. Clicking opens the updates in place on a rail, in the order they
// came, where they stay until clicked again. The row is one line whatever arrives, and changes calmly:
// at most once every 1.5s, latest wins, its words only fading.
import {
  memo,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { ChevronRight } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { useAnimatedCollapseOpen } from '@/hooks/useAnimatedCollapseOpen'
import { NativeChatBotFoldContext } from './native-chat-bot-fold-context'
import { useNativeChatMergedDisclosure } from '../disclosure/use-native-chat-merged-disclosure'
import { NativeChatToolRunMembers } from '../../tools/runs/NativeChatToolRunMembers'
import { NativeChatTranscriptScrollContext } from '../../viewport/scroll/native-chat-transcript-scroll-context'
import { nativeChatBotUpdateLine } from './native-chat-bot-update-line'
import { nativeChatNoticeBlock } from '../../../../../../shared/native-chat/transcript/notices/native-chat-notice'
import { NativeChatFoldedBotRequest } from '../../NativeChatFoldedBotRequest'
import { NativeChatFollowedRequestsContext } from '../../use-bot-request-reading'
import { NativeChatUpdateStripMarks } from './NativeChatUpdateStripMarks'
import { isNativeChatFoldInView, useNativeChatAnswerInView } from './use-native-chat-answer-in-view'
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

/** The requests among the updates that went out, each of which can still be answered. */
function sentRequests(updates: readonly NativeChatMessage[]) {
  return updates.flatMap((message) => {
    const card = nativeChatNoticeBlock(message.blocks)?.botRequest
    return card?.messageId ? [{ id: message.id, card, sentAt: message.timestamp }] : []
  })
}

const foldDisclosureKey = (foldKey: string): string => `bot-fold:${foldKey}`
const NO_FOLD_KEYS: readonly string[] = []

export const NativeChatBotUpdateFold = memo(function NativeChatBotUpdateFold({
  updates,
  workerEndIds,
  renderUpdate,
  foldKey = updates[0]!.id,
  mergedFoldKeys = NO_FOLD_KEYS,
  revealedMember
}: {
  /** Oldest first; two or more. */
  updates: readonly NativeChatMessage[]
  /** The updates that are the last about their worker. */
  workerEndIds?: ReadonlySet<string>
  /** One update as its own row, under the open fold. */
  renderUpdate: (message: NativeChatMessage) => React.ReactNode
  /** What its open state is kept by: its oldest update unless it was known by another. */
  foldKey?: string
  /** The keys of folds it took in. */
  mergedFoldKeys?: readonly string[]
  revealedMember?: string
}): React.JSX.Element {
  const t = useTranslate()
  const detailsId = useId()
  const disclosureKey = foldDisclosureKey(foldKey)
  const mergedKeys = useMemo(() => mergedFoldKeys.map(foldDisclosureKey), [mergedFoldKeys])
  const { open: disclosed, setOpen } = useNativeChatMergedDisclosure(disclosureKey, mergedKeys)
  const transcriptScroll = useContext(NativeChatTranscriptScrollContext)
  const head = useNativeChatCalmFoldHead(updates.length, updates.at(-1)!)
  const [shownMember, setShownMember] = useState<string>()
  const revealed = revealedMember ?? shownMember
  const revealKey = revealed && updates.find((message) => message.id === revealed)?.id
  // A navigation request lives one layout. Keep its member mounted after landing.
  useLayoutEffect(() => {
    if (revealedMember && revealKey) {
      setShownMember(revealedMember)
      setOpen(true)
    }
  }, [revealedMember, revealKey, setOpen])
  const open = disclosed || revealKey !== undefined
  const { mounted, expanded } = useAnimatedCollapseOpen(open, NATIVE_CHAT_BOT_FOLD_MS)
  const requests = useMemo(() => sentRequests(updates), [updates])
  const foldRef = useRef<HTMLDivElement | null>(null)
  const [answeredInView, setAnsweredInView] = useState<string>()
  useNativeChatAnswerInView(foldRef, answeredInView, transcriptScroll)
  const showAnswer = (id: string): void => {
    // The reader who can see the closed updates is taken to the answer; one reading elsewhere stays there.
    if (!open && isNativeChatFoldInView(foldRef.current)) {
      setAnsweredInView(id)
    }
    setShownMember(id)
    setOpen(true)
  }
  const members = useMemo(() => (mounted ? updates.map(memberOf) : []), [mounted, updates])
  const fold = useMemo(() => ({ workerEndIds }), [workerEndIds])
  // The marks wait with the words: none stands for an update the line has not come to.
  const marked = useMemo(() => {
    const shownTo = updates.findLastIndex((message) => message.id === head.newest.id)
    return shownTo === -1 ? updates : updates.slice(0, shownTo + 1)
  }, [updates, head.newest.id])
  const renderMember = useCallback(
    ({ message }: { message: NativeChatMessage }) => (
      <div
        tabIndex={-1}
        data-native-chat-bot-fold-member={message.id}
        className="-mx-1.5 min-h-5.5 rounded-md px-1.5 py-0.5 focus-visible:bg-foreground/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {renderUpdate(message)}
      </div>
    ),
    [renderUpdate]
  )
  const { sender, line } = nativeChatBotUpdateLine(head.newest, t)
  const countText = t('components.native-chat.botFold.count', '{{count}} updates', {
    count: head.count
  })
  const lineText = sender ? `${sender}: ${line}` : line
  const previous = head.previous && nativeChatBotUpdateLine(head.previous, t)
  const previousLine =
    previous && (previous.sender ? `${previous.sender}: ${previous.line}` : previous.line)
  return (
    <div ref={foldRef} data-native-chat-bot-fold="" className="@container/agent-row w-full">
      {/* An `h-7` target in the room a lone update takes, so a second one arriving moves nothing. */}
      <div
        data-native-chat-find-skip=""
        className="group/agent-row relative -mx-1 -my-0.5 flex h-7 w-[calc(100%+0.5rem)] items-center gap-1.5 rounded-md px-1 font-sans text-xs leading-[1.42] text-chat-foreground-faint hover:bg-foreground/[0.04]"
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
              setAnsweredInView(undefined)
            }
            setOpen(!open)
          }}
        >
          <span className="sr-only">{`${countText}: ${lineText}`}</span>
        </button>
        <span aria-hidden className="pointer-events-none relative flex shrink-0 items-center">
          <NativeChatUpdateStripMarks updates={marked} />
        </span>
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
        <ChevronRight
          aria-hidden
          className={cn(
            'pointer-events-none relative ml-auto size-3.5 shrink-0 translate-x-1.25 transition-transform duration-240 ease-out motion-reduce:transition-none dark:opacity-70',
            // Its slot is kept, so showing it on hover or focus never moves the line.
            open
              ? 'rotate-90'
              : 'can-hover:invisible can-hover:group-hover/agent-row:visible can-hover:group-has-[:focus-visible]/agent-row:visible'
          )}
        />
      </div>
      {/* Followed here, open or closed, as a long run draws only the cards near the view. An answer opens
          the updates on it, as it opens a card. */}
      {requests.map((request) => (
        <NativeChatFoldedBotRequest
          key={request.id}
          card={request.card}
          sentAt={request.sentAt}
          onAnswered={() => showAnswer(request.id)}
        />
      ))}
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
              <NativeChatFollowedRequestsContext.Provider value={open}>
                <NativeChatToolRunMembers
                  rows={members}
                  renderRow={renderMember}
                  measurementKey={disclosureKey}
                  revealRowKey={revealKey}
                  botUpdates
                />
              </NativeChatFollowedRequestsContext.Provider>
            </NativeChatBotFoldContext.Provider>
          </div>
        </div>
      ) : null}
    </div>
  )
})
