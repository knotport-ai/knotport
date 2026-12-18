import { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { ForwardMessageDialog } from './ForwardMessageDialog'
import type { ForwardMessagePayload } from './forward-message-format'
import {
  parseForwardedMessage,
  type ForwardedAvatarDescriptor,
  type ForwardedSenderKind
} from './forwarded-message-model'
import { useMessageHandOff } from './use-message-handoff'
import type { NativeChatContextMenuTarget } from '@/components/native-chat/pane/actions/native-chat-context-menu-target'
import type { ConversationOrigin } from '@/store/slices/ui/conversation-associated-tabs'

export type NativeChatForwardContext = {
  sourceLabel?: string | null
  sourceSessionId?: string | null
  defaultBotName?: string | null
  defaultBotId?: string | null
  defaultBotAvatarSeed?: string | null
  defaultPeerName?: string | null
  defaultPeerId?: string | null
  defaultPeerAvatarSeed?: string | null
  defaultPeerAvatarUrl?: string | null
  preferredWorktreeId?: string | null
  preferredWorkspacePath?: string | null
  conversationOrigin?: ConversationOrigin | null
  conversationBotIds?: readonly string[]
  conversationBotNames?: readonly string[]
}

export function useNativeChatMessageContextActions({
  target,
  onHandOff,
  handOffDisabled,
  enableMessageHandOff,
  onForwardMessage,
  forwardContext,
  chatPane
}: {
  target: NativeChatContextMenuTarget
  onHandOff?: () => void
  handOffDisabled?: boolean
  enableMessageHandOff: boolean
  onForwardMessage?: (payload: ForwardMessagePayload) => void
  forwardContext?: NativeChatForwardContext
  chatPane?: { worktreeId: string; groupId: string; sessionId: string }
}) {
  const t = useTranslate()
  const messageHandOff = useMessageHandOff()
  const [forwardPayload, setForwardPayload] = useState<ForwardMessagePayload | null>(null)

  const ownName = useAppStore((s) => s.knotportProfileAuthStatus?.cloud?.displayName?.trim())
  const resolveSenderName = (menuTarget: NativeChatContextMenuTarget): string | null => {
    if (menuTarget.messageSenderName) {
      return menuTarget.messageSenderName
    }
    if (menuTarget.messageAuthor === 'user') {
      // A forward leaves this device, where "You" would name the reader instead.
      return ownName || t('bots.groups.you', 'You')
    }
    if (menuTarget.messageAuthor === 'agent') {
      return forwardContext?.defaultBotName ?? t('bots.groups.botTag', 'Bot')
    }
    if (menuTarget.messageAuthor === 'peer') {
      return forwardContext?.defaultPeerName ?? null
    }
    return null
  }

  const hasMessageText = Boolean(target.messageText)
  const canMessageHandOff = enableMessageHandOff && hasMessageText
  const effectiveHandOff = onHandOff
    ? onHandOff
    : canMessageHandOff
      ? () => {
          if (!target.messageText) {
            return
          }
          messageHandOff.open({
            text: target.messageText,
            senderName: resolveSenderName(target),
            sourceLabel: forwardContext?.sourceLabel,
            worktreeId: forwardContext?.preferredWorktreeId ?? chatPane?.worktreeId ?? null,
            workspacePath: forwardContext?.preferredWorkspacePath,
            groupId: chatPane?.groupId ?? null,
            conversationOrigin: forwardContext?.conversationOrigin ?? null,
            conversationBotIds: forwardContext?.conversationBotIds,
            conversationBotNames: forwardContext?.conversationBotNames
          })
        }
      : undefined
  const effectiveHandOffDisabled = onHandOff ? handOffDisabled : false
  const canForwardMessage = hasMessageText

  const resolveSenderKind = (menuTarget: NativeChatContextMenuTarget): ForwardedSenderKind => {
    if (menuTarget.messageSenderKind) {
      return menuTarget.messageSenderKind
    }
    return menuTarget.messageAuthor === 'agent' ? 'bot' : 'person'
  }

  const resolveSenderAvatar = (
    menuTarget: NativeChatContextMenuTarget,
    senderKind: ForwardedSenderKind
  ): ForwardedAvatarDescriptor | null => {
    const id =
      menuTarget.messageSenderId ??
      (senderKind === 'bot'
        ? (forwardContext?.defaultBotId ?? null)
        : menuTarget.messageAuthor === 'peer'
          ? (forwardContext?.defaultPeerId ?? null)
          : null)
    const seed =
      menuTarget.messageSenderAvatarSeed ??
      (senderKind === 'bot'
        ? (forwardContext?.defaultBotAvatarSeed ?? null)
        : menuTarget.messageAuthor === 'peer'
          ? (forwardContext?.defaultPeerAvatarSeed ?? null)
          : null)
    const url =
      menuTarget.messageSenderAvatarUrl ??
      (senderKind === 'person' && menuTarget.messageAuthor === 'peer'
        ? (forwardContext?.defaultPeerAvatarUrl ?? null)
        : null)
    if (!id && !seed && !url) {
      return { kind: senderKind }
    }
    return {
      kind: senderKind,
      ...(id ? { id } : {}),
      ...(seed ? { seed } : {}),
      ...(url ? { url } : {})
    }
  }

  const openForward = (menuTarget: NativeChatContextMenuTarget): void => {
    if (!menuTarget.messageText) {
      return
    }
    const existingForwarded = parseForwardedMessage(menuTarget.messageText)
    const senderKind = resolveSenderKind(menuTarget)
    const payload: ForwardMessagePayload =
      existingForwarded && !existingForwarded.note
        ? {
            text: existingForwarded.body,
            senderName: existingForwarded.senderName ?? resolveSenderName(menuTarget),
            sourceLabel: existingForwarded.sourceLabel ?? forwardContext?.sourceLabel ?? null,
            sourceSessionId: forwardContext?.sourceSessionId ?? chatPane?.sessionId ?? null,
            ...(existingForwarded.senderKind ? { senderKind: existingForwarded.senderKind } : {}),
            ...(existingForwarded.avatar ? { senderAvatar: existingForwarded.avatar } : {})
          }
        : {
            text: menuTarget.messageText,
            senderName: resolveSenderName(menuTarget),
            sourceLabel: forwardContext?.sourceLabel ?? null,
            sourceSessionId: forwardContext?.sourceSessionId ?? chatPane?.sessionId ?? null,
            senderKind,
            senderAvatar: resolveSenderAvatar(menuTarget, senderKind)
          }
    if (onForwardMessage) {
      onForwardMessage(payload)
    } else {
      setForwardPayload(payload)
    }
  }

  const dialogs = (
    <>
      {messageHandOff.dialog}
      {forwardPayload && (
        <ForwardMessageDialog
          open
          payload={forwardPayload}
          onOpenChange={(isOpen) => {
            if (!isOpen) {
              setForwardPayload(null)
            }
          }}
        />
      )}
    </>
  )

  return {
    effectiveHandOff,
    effectiveHandOffDisabled,
    canForwardMessage,
    openForward,
    dialogs
  }
}
