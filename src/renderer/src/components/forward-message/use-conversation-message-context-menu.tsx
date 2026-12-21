import { useEffect, useMemo, useRef } from 'react'
import {
  emptyNativeChatContextMenuActions,
  useNativeChatContextMenu
} from '@/components/native-chat/pane/actions/use-native-chat-context-menu'
import { useNativeChatPasteBridge } from '@/components/native-chat/paste/use-native-chat-paste-bridge'
import { registerConversationContextSnapshot } from '@/components/conversations/conversation-context-snapshot'
import type { ConversationMessageMenuActions } from '@/components/conversations/message-actions/use-conversation-message-interactions'
import type {
  ConversationId,
  GroupBotMemberView,
  MessageView
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import type { PersonView } from '@/components/people/people-view-model'
import type { ConversationOrigin } from '@/store/slices/ui/conversation-associated-tabs'
import type { NativeChatForwardContext } from './use-native-chat-message-actions'

/** Shared message-lookup ref for People DM & Unified Group transcripts. */
export function useConversationTranscriptRef(messages: readonly MessageView[]) {
  const messagesRef = useRef(messages)
  messagesRef.current = messages
  return useMemo(
    () => ({
      current: {
        revealFindMatch: () => {},
        messageCopyText: (messageId: string) =>
          messagesRef.current.find((m) => m.clientId === messageId)?.body ?? null
      }
    }),
    []
  )
}

/** Context menu options for a 1:1 People DM surface. */
export function contactChatSurfaceMenu(
  personName: string,
  options?: {
    peer?: {
      id: string
      face: { kind: 'generated'; seed: string } | { kind: 'picture'; src: string }
    }
    conversationOrigin?: ConversationOrigin | null
    conversationBotIds?: readonly string[]
    conversationBotNames?: readonly string[]
    conversationMessageActions?: ConversationMessageMenuActions
  }
) {
  const peer = options?.peer
  return {
    showTerminalPaneActions: false,
    enableMessageHandOff: true,
    conversationMessageActions: options?.conversationMessageActions,
    forwardContext: {
      sourceLabel: personName,
      defaultPeerName: personName,
      ...(peer
        ? {
            defaultPeerId: peer.id,
            ...(peer.face.kind === 'generated'
              ? { defaultPeerAvatarSeed: peer.face.seed }
              : { defaultPeerAvatarUrl: peer.face.src })
          }
        : {}),
      conversationOrigin: options?.conversationOrigin ?? null,
      conversationBotIds: options?.conversationBotIds,
      conversationBotNames: options?.conversationBotNames
    }
  }
}

/** Registers a People DM's live context snapshot and builds its handoff-aware surface menu config. */
export function useDirectChatSurfaceMenu(args: {
  accountId: AccountId
  /** Forwards and hand-offs name them as others see them, so your remark is not asked for here. */
  person: Pick<PersonView, 'id' | 'name' | 'face'>
  conversationId: ConversationId | null
  botMembers: readonly GroupBotMemberView[] | undefined
  messages: readonly MessageView[]
  conversationMessageActions?: ConversationMessageMenuActions
}) {
  const { accountId, person, conversationId, botMembers, messages, conversationMessageActions } =
    args
  const activeBots = useMemo(
    () => (botMembers ?? []).filter((bot) => bot.membershipState === 'active'),
    [botMembers]
  )
  const origin = useMemo<ConversationOrigin>(
    () => ({ kind: 'people', accountId, originId: person.id, conversationId }),
    [accountId, conversationId, person.id]
  )
  useEffect(() => {
    registerConversationContextSnapshot({
      origin,
      title: person.name,
      conversationId,
      peerName: person.name,
      messages,
      botMembers: activeBots,
      updatedAt: Date.now()
    })
  }, [activeBots, conversationId, messages, origin, person.name])
  return contactChatSurfaceMenu(person.name, {
    peer: person,
    conversationOrigin: origin,
    conversationBotIds: activeBots.map((bot) => bot.botId),
    conversationBotNames: activeBots.map((bot) => bot.displayName),
    conversationMessageActions
  })
}

/** Shared context menu wiring for `UnifiedGroupChatView` (Quote, Open discussion, Copy, Forward, Hand off, Pin, Select, Report, Delete). */
export function useUnifiedGroupContextMenu({
  rootRef,
  inputRef,
  messages,
  forwardContext,
  conversationMessageActions
}: {
  rootRef: React.RefObject<HTMLDivElement | null>
  inputRef: React.RefObject<HTMLTextAreaElement | null>
  messages: readonly MessageView[]
  forwardContext: NativeChatForwardContext
  conversationMessageActions?: ConversationMessageMenuActions
}) {
  const composerHandleRef = useRef(null)
  const messageListRef = useConversationTranscriptRef(messages)
  const onPaste = useNativeChatPasteBridge({
    rootRef,
    composerRef: composerHandleRef,
    questionAnswerInputRef: inputRef
  })
  return useNativeChatContextMenu({
    rootRef,
    composerRef: composerHandleRef,
    showTerminalPaneActions: false,
    enableMessageHandOff: true,
    conversationMessageActions,
    forwardContext,
    messageListRef,
    actions: { ...emptyNativeChatContextMenuActions, onPaste }
  })
}

/** Shared context menu wiring for Private Mode timeline messages. */
export function usePrivateModeContextMenu({
  rootRef,
  inputRef,
  messageTextById,
  forwardContext,
  conversationMessageActions
}: {
  rootRef: React.RefObject<HTMLDivElement | null>
  inputRef: React.RefObject<HTMLTextAreaElement | null>
  messageTextById: ReadonlyMap<string, string>
  forwardContext: NativeChatForwardContext
  conversationMessageActions?: ConversationMessageMenuActions
}) {
  const composerHandleRef = useRef(null)
  const textMapRef = useRef(messageTextById)
  textMapRef.current = messageTextById
  const messageListRef = useMemo(
    () => ({
      current: {
        revealFindMatch: () => {},
        messageCopyText: (messageId: string) => textMapRef.current.get(messageId) ?? null
      }
    }),
    []
  )
  const onPaste = useNativeChatPasteBridge({
    rootRef,
    composerRef: composerHandleRef,
    questionAnswerInputRef: inputRef
  })
  return useNativeChatContextMenu({
    rootRef,
    composerRef: composerHandleRef,
    showTerminalPaneActions: false,
    enableMessageHandOff: true,
    conversationMessageActions,
    forwardContext,
    messageListRef,
    actions: { ...emptyNativeChatContextMenuActions, onPaste }
  })
}
