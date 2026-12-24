import { useCallback, useMemo, useState } from 'react'
import type { Bot } from '../../../../shared/bot-types'
import type {
  ClientMessageId,
  GroupConversationView,
  MessageMentionView,
  MessageView
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import {
  useEditGroupUnsentMessage,
  type useUnifiedGroupMessageFlow
} from './use-unified-group-message-flow'
import {
  attachVoiceToMetadata,
  buildMessageAttachmentsMetadata,
  type ChatVoiceAttachment
} from '../../../../shared/conversations/chat-attachments'
import {
  buildQuotedMessageMetadata,
  buildThreadMessageMetadata
} from '../conversations/message-actions/message-quote-model'
import { showDraftReplyToast } from '../conversations/private-copilot/draft-reply-toast'
import { useChatComposerImages } from '../people/composer/use-chat-composer-images'
import { prepareChatDocuments, useChatDocuments } from '../conversations/files/use-chat-documents'
import type { ConversationSendPreparation } from '../conversations/use-conversation-outgoing'
import { captureSendOrigin } from '../people/message-motion/send-origin'
import { buildGroupMentionHints } from './unified-group-mentions'
import { useUnifiedGroupMentions } from './use-unified-group-mentions'
import { useGroupChatSlash } from '../people/slash/use-group-chat-slash'

type MessageFlow = ReturnType<typeof useUnifiedGroupMessageFlow>

export function useUnifiedGroupDraft({
  initialDraft,
  onDraftChange,
  inputRef,
  group,
  accountId,
  localBots,
  isClosed,
  activeThread,
  interactions,
  messages,
  onManageMembers,
  onDiscard,
  onSend
}: Pick<MessageFlow, 'activeThread' | 'interactions'> & {
  initialDraft: string
  onDraftChange?: (draft: string) => void
  inputRef: React.RefObject<HTMLTextAreaElement | null>
  group: GroupConversationView
  accountId: AccountId
  localBots: readonly Bot[]
  isClosed: boolean
  /** What `/summarize` reads: the messages on screen. */
  messages: readonly MessageView[]
  onManageMembers?: () => void
  onDiscard: (id: ClientMessageId) => void
  onSend: (
    text: string,
    mentions?: MessageMentionView[],
    metadata?: Record<string, unknown>,
    preparation?: ConversationSendPreparation
  ) => void
}) {
  const [draft, setDraftText] = useState(initialDraft)
  const setDraft = useCallback(
    (text: string) => {
      setDraftText(text)
      onDraftChange?.(text)
    },
    [onDraftChange]
  )
  const insertPrivateDraftReply = useCallback(
    (replyText: string) => {
      const trimmed = replyText.trim()
      if (!trimmed) {
        return
      }
      const previous = draft
      const next = previous.trim() ? `${previous.trimEnd()}\n${trimmed}` : trimmed
      setDraft(next)
      setCaret(next.length)
      inputRef.current?.focus()
      showDraftReplyToast(() => {
        setDraft(previous)
        setCaret(previous.length)
      })
    },
    [draft, inputRef, setDraft]
  )
  const [caret, setCaret] = useState(initialDraft.length)
  const composerImages = useChatComposerImages({ disabled: isClosed })
  const documents = useChatDocuments({
    accountId,
    conversationId: group.id,
    kind: 'group',
    disabled: isClosed
  })
  const hasDraftText = draft.trim().length > 0
  const canSend =
    (hasDraftText || composerImages.images.length > 0 || documents.files.length > 0) &&
    !documents.busy

  const mentionHints = useMemo(() => buildGroupMentionHints(group, accountId), [group, accountId])
  const {
    invitation,
    setInvitation,
    directory,
    mentionTrigger,
    mentionCandidates,
    activeMentionIndex,
    setMentionIndex,
    handleDraftChange,
    pickMention,
    insertAtMention,
    mentionBot,
    consumeMentionsForSend
  } = useUnifiedGroupMentions({
    localBots,
    group,
    accountId,
    draft,
    setDraft,
    caret,
    setCaret,
    isClosed,
    initialDraft,
    inputRef
  })

  const slash = useGroupChatSlash({
    group,
    accountId,
    localBots,
    messages,
    draft,
    caret,
    mentionOpen: mentionTrigger !== null,
    isClosed,
    inputRef,
    onDraftChange: handleDraftChange,
    onManageMembers,
    onSend
  })

  const editUnsentMessage = useEditGroupUnsentMessage(
    draft,
    handleDraftChange,
    inputRef,
    isClosed,
    onDiscard
  )

  const submitDraft = useCallback(() => {
    if (isClosed || !canSend || !inputRef.current) {
      return
    }
    const trimmed = draft.trim()
    const stagedImages = composerImages.images
    const mentionsToSend = consumeMentionsForSend(trimmed)
    let metadata = buildMessageAttachmentsMetadata(stagedImages)
    if (interactions.quotedMessage) {
      metadata = buildQuotedMessageMetadata(interactions.quotedMessage, metadata)
    }
    if (activeThread) {
      metadata = buildThreadMessageMetadata(activeThread, metadata)
    }
    captureSendOrigin(
      inputRef.current,
      trimmed,
      !metadata && !mentionsToSend?.length && documents.files.length === 0
    )
    setDraft('')
    setCaret(0)
    interactions.clearQuote()
    composerImages.clearImages()
    documents.clear()
    const preparation = prepareChatDocuments(documents, metadata)
    if (preparation) {
      onSend(trimmed, mentionsToSend, metadata, preparation)
    } else {
      onSend(trimmed, mentionsToSend, metadata)
    }
  }, [
    activeThread,
    canSend,
    composerImages,
    consumeMentionsForSend,
    documents,
    draft,
    interactions,
    inputRef,
    setDraft,
    isClosed,
    onSend
  ])

  const sendVoiceMessage = useCallback(
    (voice: ChatVoiceAttachment) => {
      if (isClosed) {
        return
      }
      let metadata: Record<string, unknown> | undefined = attachVoiceToMetadata(undefined, voice)
      if (interactions.quotedMessage) {
        metadata = buildQuotedMessageMetadata(interactions.quotedMessage, metadata)
      }
      if (activeThread) {
        metadata = buildThreadMessageMetadata(activeThread, metadata)
      }
      interactions.clearQuote()
      onSend('', undefined, metadata)
    },
    [activeThread, interactions, isClosed, onSend]
  )

  const handleComposerKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) {
      return
    }
    if (mentionTrigger && mentionCandidates.length > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setMentionIndex((i) => (i + 1) % mentionCandidates.length)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setMentionIndex((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setCaret(0)
        return
      }
      const chosen = mentionCandidates[activeMentionIndex]
      if (
        (event.key === 'Enter' || event.key === 'Tab') &&
        !event.shiftKey &&
        chosen &&
        !chosen.disabled
      ) {
        event.preventDefault()
        pickMention(chosen)
        return
      }
    }
    if (slash.handleKeyDown(event)) {
      return
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.altKey) {
      event.preventDefault()
      submitDraft()
    }
  }

  return {
    draft,
    setCaret,
    composerImages,
    documents,
    canSend,
    mentionHints,
    invitation,
    setInvitation,
    directory,
    mentionTrigger,
    mentionCandidates,
    activeMentionIndex,
    setMentionIndex,
    handleDraftChange,
    pickMention,
    insertAtMention,
    mentionBot,
    editUnsentMessage,
    submitDraft,
    sendVoiceMessage,
    handleComposerKeyDown,
    insertPrivateDraftReply,
    slashPopover: slash.elements
  }
}
