// Shared Find + transcript-control bridge for ContactChat and UnifiedGroupChat.
import { useCallback, useMemo, useRef, useState } from 'react'
import type {
  ConversationModelFindContextValue,
  ConversationTranscriptControl
} from '@/lib/list-interaction/chat-transcript-window'
import type { MessageView } from '../../../../shared/conversations/chat-view'
import { showDraftReplyToast } from '../conversations/private-copilot/draft-reply-toast'
import {
  writeNativeChatComposerText,
  type NativeChatComposerInput
} from '../native-chat/composer/editor/native-chat-composer-input'
import { useNativeChatFind } from '../native-chat/viewport/find/use-native-chat-find'

export function useInsertPrivateDraftReply(
  inputRef: React.RefObject<NativeChatComposerInput | null>,
  handleEditorChange: (input: NativeChatComposerInput) => void
): (replyText: string) => void {
  return useCallback(
    (replyText: string) => {
      const trimmed = replyText.trim()
      const input = inputRef.current
      if (!trimmed || !input) {
        return
      }
      const previous = input.value
      const next = previous.trim() ? `${previous.trimEnd()}\n${trimmed}` : trimmed
      writeNativeChatComposerText(input, next, next.length)
      handleEditorChange(input)
      input.focus()
      showDraftReplyToast(() => {
        const current = inputRef.current
        if (current) {
          writeNativeChatComposerText(current, previous, previous.length)
          handleEditorChange(current)
        }
      })
    },
    [handleEditorChange, inputRef]
  )
}

export type StickToBottomStore = {
  get: () => boolean
  set: (atEnd: boolean) => void
  subscribe: (listener: () => void) => () => void
}

function createStickToBottomStore(): StickToBottomStore {
  let value = true
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set: (atEnd: boolean) => {
      if (value === atEnd) {
        return
      }
      value = atEnd
      for (const listener of listeners) {
        listener()
      }
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}

export function useConversationTranscriptBridge(visibleMessages: readonly MessageView[]) {
  const transcriptControlRef = useRef<ConversationTranscriptControl | null>(null)
  const followLatestRef = useRef<(() => void) | null>(null)
  const [stickToBottomStore] = useState(createStickToBottomStore)
  const [activeFindMessageId, setActiveFindMessageId] = useState<string | null>(null)

  const revealMessage = useCallback(
    (messageId: string, options?: { align?: 'start' | 'center' | 'end'; highlight?: boolean }) => {
      transcriptControlRef.current?.revealMessage(messageId, options)
    },
    []
  )
  const followLatest = useCallback(() => followLatestRef.current?.(), [])
  const modelFind = useMemo<ConversationModelFindContextValue>(
    () => ({
      messages: visibleMessages,
      revealMessage: (messageId, options) =>
        revealMessage(messageId, { align: options?.align ?? 'center', highlight: false }),
      onActiveMatchMessageChange: setActiveFindMessageId
    }),
    [revealMessage, visibleMessages]
  )

  return {
    transcriptControlRef,
    stickToBottomStore,
    setStickToBottom: stickToBottomStore.set,
    activeFindMessageId,
    revealMessage,
    followLatest,
    followLatestRef,
    modelFind
  }
}

export function useUnifiedGroupFind(
  groupId: string,
  rootRef: React.RefObject<HTMLDivElement | null>,
  inputRef: React.RefObject<HTMLTextAreaElement | null>
) {
  const findTranscriptRef = useRef({
    revealFindMatch: (match: Range) => {
      const el =
        match.startContainer instanceof Element
          ? match.startContainer
          : match.startContainer.parentElement
      el?.scrollIntoView({ block: 'center', behavior: 'auto' })
    }
  })
  const findComposerRef = useRef({
    focus: () => {
      inputRef.current?.focus()
      return Boolean(inputRef.current)
    }
  })
  return useNativeChatFind(true, rootRef, findComposerRef, findTranscriptRef, `group:${groupId}`)
}
