// Index-based message reveal with bounded loadEarlier retry loop and post-measure alignment settle.
import { useCallback, useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import type { ConversationTranscriptSlot } from './conversation-transcript-slots'

const MAX_REVEAL_LOAD_PAGES = 10
const LOAD_PAGE_POLL_MS = 40
const LOAD_PAGE_TIMEOUT_MS = 2000

export type ConversationRevealTarget = {
  messageId: string
  align: 'start' | 'center' | 'end'
  highlight: boolean
}

export function useConversationRevealMessage({
  slots,
  slotIndexByMessageId,
  scrollRef,
  stickToBottomRef,
  virtualized,
  hasMore,
  loadingEarlier,
  loadEarlier,
  settleRevealIndex,
  onRevealIndexChange,
  onHighlightMessage
}: {
  slots: readonly ConversationTranscriptSlot[]
  slotIndexByMessageId: ReadonlyMap<string, number>
  scrollRef: React.RefObject<HTMLDivElement | null>
  stickToBottomRef: React.MutableRefObject<boolean>
  virtualized: boolean
  hasMore: boolean
  loadingEarlier: boolean
  loadEarlier?: () => void
  settleRevealIndex: (
    index: number,
    align: 'start' | 'center' | 'end',
    isCurrent: () => boolean
  ) => Promise<void>
  onRevealIndexChange: (index: number) => void
  onHighlightMessage?: (messageId: string) => void
}) {
  const t = useTranslate()
  const stateRef = useRef({
    slots,
    slotIndexByMessageId,
    virtualized,
    hasMore,
    loadingEarlier,
    loadEarlier,
    settleRevealIndex,
    onRevealIndexChange,
    onHighlightMessage
  })
  useEffect(() => {
    stateRef.current = {
      slots,
      slotIndexByMessageId,
      virtualized,
      hasMore,
      loadingEarlier,
      loadEarlier,
      settleRevealIndex,
      onRevealIndexChange,
      onHighlightMessage
    }
  })

  const generationRef = useRef(0)

  const waitForNextPage = async (prevCount: number, gen: number): Promise<boolean> => {
    const started = performance.now()
    while (performance.now() - started < LOAD_PAGE_TIMEOUT_MS) {
      if (generationRef.current !== gen) {
        return false
      }
      if (stateRef.current.slotIndexByMessageId.size > prevCount) {
        return true
      }
      if (!stateRef.current.loadingEarlier && !stateRef.current.hasMore) {
        return false
      }
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, LOAD_PAGE_POLL_MS)
      })
    }
    return false
  }

  const revealMessage = useCallback(
    (messageId: string, options?: { align?: 'start' | 'center' | 'end'; highlight?: boolean }) => {
      const align = options?.align ?? 'center'
      const highlight = options?.highlight ?? true
      const gen = generationRef.current + 1
      generationRef.current = gen
      stickToBottomRef.current = false

      const run = async (): Promise<void> => {
        let slotIndex = stateRef.current.slotIndexByMessageId.get(messageId)
        let pagesLoaded = 0
        while (
          slotIndex === undefined &&
          pagesLoaded < MAX_REVEAL_LOAD_PAGES &&
          stateRef.current.hasMore &&
          stateRef.current.loadEarlier
        ) {
          if (generationRef.current !== gen) {
            return
          }
          const prevCount = stateRef.current.slotIndexByMessageId.size
          stateRef.current.loadEarlier()
          pagesLoaded += 1
          const loaded = await waitForNextPage(prevCount, gen)
          if (!loaded || generationRef.current !== gen) {
            break
          }
          slotIndex = stateRef.current.slotIndexByMessageId.get(messageId)
        }

        if (generationRef.current !== gen) {
          return
        }

        if (slotIndex === undefined) {
          toast.info(
            t(
              'conversations.jump.messageNotLoaded',
              'Message could not be located in loaded history.'
            )
          )
          return
        }

        // Rows are keyed by client ID, while a mobile quote or discussion points at the server ID.
        const slot = stateRef.current.slots[slotIndex]
        const rowId =
          slot?.kind === 'message'
            ? (slot.parts?.find(
                (part) => part.serverId === messageId || part.clientId === messageId
              )?.clientId ?? slot.message.clientId)
            : messageId
        if (highlight) {
          stateRef.current.onHighlightMessage?.(rowId)
        }

        if (stateRef.current.virtualized) {
          stateRef.current.onRevealIndexChange(slotIndex)
          await stateRef.current.settleRevealIndex(
            slotIndex,
            align,
            () => generationRef.current === gen
          )
        } else {
          const container = scrollRef.current ?? document
          const escaped =
            typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
              ? CSS.escape(rowId)
              : rowId.replace(/"/g, '\\"')
          const target = container.querySelector<HTMLElement>(
            `[data-native-chat-message-id="${escaped}"]`
          )
          if (target && typeof target.scrollIntoView === 'function') {
            target.scrollIntoView({ behavior: 'auto', block: align })
          }
        }
      }

      void run()
    },
    [scrollRef, stickToBottomRef, t]
  )
  const cancelReveal = useCallback(() => {
    generationRef.current += 1
  }, [])
  useEffect(() => cancelReveal, [cancelReveal])
  return { revealMessage, cancelReveal }
}
