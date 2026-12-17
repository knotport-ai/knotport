import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import type { AskQuestion } from '../../../../../shared/native-chat/input/questions/native-chat-ask-types'
import { askAnswerQuote } from '../../../../../shared/native-chat/input/questions/native-chat-ask-answer'
import { nativeChatPrimaryComposer } from '../composer/focus/native-chat-composer-destination'
import {
  cancelNativeChatReplyTarget,
  clearNativeChatReplyTarget,
  createNativeChatReplyTarget,
  readNativeChatReplyTarget,
  setNativeChatReplyTarget,
  useNativeChatReplyTarget
} from '../composer/reply/native-chat-reply-target'
import {
  readNativeChatComposerDraft,
  subscribeToNativeChatComposerDraft
} from '../drafts/native-chat-composer-draft-store'

/** A custom answer is an explicit, cancellable Reply in the ordinary message box.
 * Preserve draft text and files. A queued answer must quote the exact, unabridged
 * question so the host and other panes can recognize it before delivery. */
export function useAsyncChoiceReply(scope: string, question: AskQuestion) {
  const activeId = useRef<string | null>(null)
  const reply = useNativeChatReplyTarget(scope)
  const answering = !!reply && reply.id === activeId.current
  const hasDraft = useSyncExternalStore(
    useCallback((notify) => subscribeToNativeChatComposerDraft(scope, notify), [scope]),
    () => {
      const draft = readNativeChatComposerDraft(scope)
      return Boolean(draft.text.trim() || draft.images?.length)
    }
  )
  // A new prompt gets a new keyed card. Never clear a later, unrelated Reply.
  useLayoutEffect(
    () => () => {
      if (activeId.current) {
        clearNativeChatReplyTarget(scope, activeId.current)
        activeId.current = null
      }
    },
    [scope]
  )
  const toggle = (from: HTMLElement): void => {
    const composer = nativeChatPrimaryComposer(from.closest('[data-native-chat-root]'))
    if (!composer || composer.scopeKey !== scope) {
      return
    }
    const existing = readNativeChatReplyTarget(scope)
    if (existing && existing.id === activeId.current) {
      cancelNativeChatReplyTarget(scope)
      composer.handle.focus()
      return
    }
    if (existing || !composer.handle.acceptsText() || !composer.handle.focus()) {
      return
    }
    const target = createNativeChatReplyTarget({
      messageId: '',
      author: 'agent',
      text: question.question
    })
    activeId.current = target.id
    setNativeChatReplyTarget(scope, { ...target, questionQuote: askAnswerQuote(question) })
  }
  return { answering, hasDraft, anotherReply: !!reply && !answering, toggle }
}
