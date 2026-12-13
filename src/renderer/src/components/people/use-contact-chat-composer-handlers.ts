import type { Translate } from '@/i18n/use-translate'
// Editor draft, @mention insertion, and submit/voice handlers for 1:1 People direct chat.
import { useCallback } from 'react'
import {
  attachVoiceToMetadata,
  buildMessageAttachmentsMetadata,
  type ChatImageAttachment,
  type ChatVoiceAttachment
} from '../../../../shared/conversations/chat-attachments'
import { appendChatDocuments } from '../../../../shared/conversations/chat-document-attachments'
import { useChatDocuments, type ChatDocuments } from '../conversations/files/use-chat-documents'
import type {
  ClientMessageId,
  MessageMentionView,
  MessageView
} from '../../../../shared/conversations/chat-view'
import {
  writeNativeChatComposerText,
  type NativeChatComposerInput
} from '../native-chat/composer/editor/native-chat-composer-input'

export function useDirectChatDocuments(
  accountId: string,
  conversationId: string | undefined,
  disabled: boolean
) {
  return useChatDocuments({ accountId, conversationId, kind: 'direct', disabled })
}

export function useContactChatComposerHandlers({
  chatKey,
  drafts,
  inputRef,
  peerUnavailable,
  stickToBottomRef,
  setHasDraftText,
  botMentions,
  composerImages,
  documents,
  enrichSendMetadata,
  clearQuote,
  send,
  discard
}: {
  chatKey: string
  drafts: Map<string, string>
  inputRef: React.RefObject<NativeChatComposerInput | null>
  peerUnavailable: boolean
  stickToBottomRef: React.MutableRefObject<boolean>
  setHasDraftText: (next: boolean) => void
  botMentions: {
    syncTrigger: (input: NativeChatComposerInput) => void
    openTriggerForText: (text: string) => void
    consumeMentionsForSend: (trimmed: string) => {
      mentions?: MessageMentionView[]
      metadata?: Record<string, unknown>
    }
    handleMentionKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => boolean
  }
  composerImages: {
    images: readonly ChatImageAttachment[]
    clearImages: () => void
  }
  documents: ChatDocuments
  enrichSendMetadata: (
    base: Record<string, unknown> | undefined
  ) => Record<string, unknown> | undefined
  clearQuote: () => void
  send: (
    text: string,
    mentions?: readonly MessageMentionView[],
    metadata?: Record<string, unknown>
  ) => Promise<boolean>
  discard: (clientId: ClientMessageId) => void
}) {
  const handleEditorChange = useCallback(
    (input: NativeChatComposerInput) => {
      const text = input.value
      if (text) {
        drafts.set(chatKey, text)
      } else {
        drafts.delete(chatKey)
      }
      setHasDraftText(text.trim().length > 0)
      botMentions.syncTrigger(input)
    },
    [botMentions, chatKey, drafts, setHasDraftText]
  )
  const insertAtMention = useCallback(() => {
    const input = inputRef.current
    if (!input || peerUnavailable) {
      return
    }
    const current = input.value
    const next = current && !current.endsWith(' ') ? `${current} @` : `${current}@`
    writeNativeChatComposerText(input, next, next.length)
    drafts.set(chatKey, next)
    setHasDraftText(next.trim().length > 0)
    botMentions.openTriggerForText(next)
    input.focus()
  }, [botMentions, chatKey, drafts, inputRef, peerUnavailable, setHasDraftText])
  const submitDraft = useCallback(async () => {
    const input = inputRef.current
    const trimmed = input?.value.trim() ?? ''
    const stagedImages = composerImages.images
    if (
      !input ||
      (!trimmed && stagedImages.length === 0 && documents.files.length === 0) ||
      peerUnavailable ||
      documents.busy
    ) {
      return
    }
    const attachments = documents.files.length ? await documents.publish() : []
    if (attachments === null || inputRef.current !== input) {
      return
    }
    const { mentions: mentionsToSend, metadata: sendMetadata } =
      botMentions.consumeMentionsForSend(trimmed)
    const combinedMetadata = enrichSendMetadata(
      appendChatDocuments(buildMessageAttachmentsMetadata(stagedImages, sendMetadata), attachments)
    )
    drafts.delete(chatKey)
    setHasDraftText(false)
    clearQuote()
    composerImages.clearImages()
    documents.clear()
    writeNativeChatComposerText(input, '', 0)
    stickToBottomRef.current = true
    void send(trimmed, mentionsToSend, combinedMetadata)
  }, [
    botMentions,
    chatKey,
    clearQuote,
    composerImages,
    documents,
    drafts,
    enrichSendMetadata,
    inputRef,
    peerUnavailable,
    send,
    setHasDraftText,
    stickToBottomRef
  ])
  const handleKeyDownCapture = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (botMentions.handleMentionKeyDown(event)) {
        return
      }
      if (
        event.key === 'Enter' &&
        !event.shiftKey &&
        !event.altKey &&
        !event.nativeEvent.isComposing
      ) {
        event.preventDefault()
        submitDraft()
      }
    },
    [botMentions, submitDraft]
  )
  const sendVoiceMessage = useCallback(
    (voice: ChatVoiceAttachment) => {
      if (peerUnavailable) {
        return
      }
      const combinedMetadata = enrichSendMetadata(attachVoiceToMetadata(undefined, voice))
      clearQuote()
      stickToBottomRef.current = true
      void send('', undefined, combinedMetadata)
    },
    [clearQuote, enrichSendMetadata, peerUnavailable, send, stickToBottomRef]
  )
  // Edit on an unsent message: its text goes back into the composer (after any draft), then the
  // unsent copy leaves the transcript.
  const editUnsentMessage = useCallback(
    (message: MessageView) => {
      const input = inputRef.current
      if (!input || peerUnavailable) {
        return
      }
      const current = input.value.trimEnd()
      const next = current ? `${current}\n${message.body}` : message.body
      writeNativeChatComposerText(input, next, next.length)
      drafts.set(chatKey, next)
      setHasDraftText(next.trim().length > 0)
      botMentions.openTriggerForText(next)
      input.focus()
      discard(message.clientId)
    },
    [botMentions, chatKey, discard, drafts, inputRef, peerUnavailable, setHasDraftText]
  )
  return {
    editUnsentMessage,
    handleEditorChange,
    insertAtMention,
    submitDraft,
    sendVoiceMessage,
    handleKeyDownCapture
  }
}

export function contactChatStatusHint(
  t: Translate,
  peerUnavailable: boolean,
  reachable: boolean
): string | null {
  if (peerUnavailable) {
    return t('people.chat.peerUnavailable', 'This person is no longer available to message.')
  }
  return reachable
    ? null
    : t('people.chat.offlineHint', 'Offline — messages will send once reconnected.')
}
