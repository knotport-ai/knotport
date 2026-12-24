// Model-assisted Find hook: exact counts over all loaded messages + CSS highlights on mounted rows.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  createDomTextSearchHighlights,
  findDomTextSearchRanges,
  type DomTextSearchInstance,
  type DomTextSearchScope
} from '@/lib/text-search/dom-text-search-highlights'
import { nativeChatFindQuery } from '../../../components/native-chat/viewport/find/native-chat-find-query'
import {
  findConversationModelMatches,
  type ConversationModelFindContextValue,
  type ConversationModelFindMatch
} from './conversation-model-find'

const TRANSCRIPT_COLUMN_SELECTOR = '[data-native-chat-transcript-column]'
const SKIPPED_TEXT_SELECTOR = '.sr-only, [hidden], [data-native-chat-find-skip]'
const WORD_GROUP_SELECTOR = '[data-word-group]'

// Shares CSS ::highlight() names with native-chat-find.css.
const modelFindHighlights = createDomTextSearchHighlights({
  match: 'native-chat-find-match',
  active: 'native-chat-find-active-match'
})

function mountedTextScope(): DomTextSearchScope {
  const rejected = new Map<HTMLElement, boolean>()
  return {
    rejectElement: (element) => {
      let reject = rejected.get(element)
      if (reject === undefined) {
        reject = element.closest(SKIPPED_TEXT_SELECTOR) !== null
        rejected.set(element, reject)
      }
      return reject
    },
    joinedTextSelector: `code, ${WORD_GROUP_SELECTOR}`
  }
}

function findActiveRangeForMatch(
  ranges: readonly Range[],
  match: ConversationModelFindMatch | undefined
): Range | undefined {
  if (!match) {
    return undefined
  }
  let seen = 0
  for (const range of ranges) {
    const start = range.startContainer
    const el = start instanceof Element ? start : start.parentElement
    const row = el?.closest<HTMLElement>('[data-native-chat-message-id]')
    if (row?.getAttribute('data-native-chat-message-id') === match.messageId) {
      if (seen === match.occurrence) {
        return range
      }
      seen += 1
    }
  }
  return undefined
}

export function useConversationModelFind({
  model,
  rootRef,
  query: rawQuery,
  isVisible
}: {
  model: ConversationModelFindContextValue | null
  rootRef: React.RefObject<HTMLDivElement | null>
  query: string
  isVisible: boolean
}): {
  matchCount: number
  activeIndex: number
  activeMessageId: string | null
  step: (direction: 1 | -1) => void
} {
  const query = nativeChatFindQuery(rawQuery)
  const [instance] = useState<DomTextSearchInstance>(() => ({}))
  const enabled = Boolean(model && isVisible && query.length > 0)

  const matches = useMemo(
    () => (enabled && model ? findConversationModelMatches(model.messages, query) : []),
    [enabled, model, query]
  )

  const [selection, setSelection] = useState<{ query: string; index: number }>({
    query: '',
    index: -1
  })
  const activeIndex =
    !enabled || matches.length === 0
      ? -1
      : selection.query === query && selection.index >= 0 && selection.index < matches.length
        ? selection.index
        : // The newest match first: the reader is usually at the end of the chat.
          matches.length - 1

  const activeMatch = activeIndex >= 0 ? matches[activeIndex] : undefined
  const activeMatchRef = useRef<ConversationModelFindMatch | undefined>(activeMatch)
  useLayoutEffect(() => {
    activeMatchRef.current = activeMatch
  })

  const paintMountedHighlights = useCallback(() => {
    const root = rootRef.current
    if (!enabled || !root) {
      modelFindHighlights.clear(instance)
      return
    }
    const column = root.querySelector<HTMLElement>(TRANSCRIPT_COLUMN_SELECTOR)
    if (!column) {
      modelFindHighlights.clear(instance)
      return
    }
    const ranges = findDomTextSearchRanges(column, query, mountedTextScope())
    modelFindHighlights.setMatches(instance, ranges)
    modelFindHighlights.setActive(instance, findActiveRangeForMatch(ranges, activeMatchRef.current))
  }, [enabled, instance, query, rootRef])

  // Defer reveal by 1 animation frame so the exact total match count paints immediately (< 16 ms).
  const lastRevealedKeyRef = useRef<string | null>(null)
  useEffect(() => {
    if (!model) {
      return
    }
    const activeId = activeMatch?.messageId ?? null
    model.onActiveMatchMessageChange?.(activeId)
    if (!enabled || !activeMatch) {
      lastRevealedKeyRef.current = null
      return
    }
    const revealKey = `${query}:${activeIndex}:${activeMatch.messageId}`
    if (lastRevealedKeyRef.current === revealKey) {
      return
    }
    lastRevealedKeyRef.current = revealKey
    const frame = requestAnimationFrame(() => {
      model.revealMessage(activeMatch.messageId, { align: 'center' })
    })
    return () => cancelAnimationFrame(frame)
  }, [activeIndex, activeMatch, enabled, model, query])

  useEffect(() => {
    if (!model) {
      return
    }
    return () => {
      model.onActiveMatchMessageChange?.(null)
    }
  }, [model])

  // Paint highlights on mounted rows and re-paint when virtualizer mounts/unmounts rows.
  useEffect(() => {
    const root = rootRef.current
    if (!enabled || !root) {
      modelFindHighlights.clear(instance)
      return
    }
    paintMountedHighlights()
    if (typeof MutationObserver === 'undefined') {
      return
    }
    let frame: number | null = null
    const schedule = (): void => {
      if (frame === null) {
        frame = requestAnimationFrame(() => {
          frame = null
          paintMountedHighlights()
        })
      }
    }
    const observer = new MutationObserver(schedule)
    const column = root.querySelector(TRANSCRIPT_COLUMN_SELECTOR) ?? root
    observer.observe(column, { childList: true, subtree: true, characterData: true })
    return () => {
      observer.disconnect()
      if (frame !== null) {
        cancelAnimationFrame(frame)
      }
    }
  }, [activeIndex, enabled, instance, paintMountedHighlights, query, rootRef])

  useEffect(() => () => modelFindHighlights.clear(instance), [instance])

  const step = useCallback(
    (direction: 1 | -1) => {
      if (!enabled || matches.length === 0) {
        return
      }
      setSelection((prev) => {
        const current =
          prev.query === query && prev.index >= 0 && prev.index < matches.length
            ? prev.index
            : matches.length - 1
        const next = (current + direction + matches.length) % matches.length
        return { query, index: next }
      })
    },
    [enabled, matches.length, query]
  )

  return {
    matchCount: matches.length,
    activeIndex,
    activeMessageId: activeMatch?.messageId ?? null,
    step
  }
}
