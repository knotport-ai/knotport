import { useSidebarTopics, editTopics } from './use-chat-topics'
import { isOrdinaryBotChat } from '../../../../shared/bots/bot-sidebar-chat-groups'
import { activeBotChatGroups } from '../../../../shared/bots/bot-chat-group-archive'
// A bot chat row's menu, the same from its ⋯ and a right-click, in the Chats tab and the sidebar:
// Open, To sort (messages waiting for an item), New Home Chat (on the live Home), Pin, Move to group, Archive (Restore on an archived chat),
// Rename chat, then Delete chat (stopping it when it runs), off with the reason while it can't go.
import React from 'react'
import { ArrowUpRight, Home, Pencil, Pin, PinOff, Trash2 } from 'lucide-react'
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubTrigger,
  ContextMenuSubContent
} from '@/components/ui/context-menu'
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent
} from '@/components/ui/dropdown-menu'
import { MenuItemBlockedReason } from '@/components/ui/menu-item-blocked-reason'
import { useTranslate } from '@/i18n/use-translate'
import {
  useDeleteKnotportChat,
  useKnotportChatDeleteHostReason
} from '@/lib/agent-session/chat-deletion/knotport-chat-delete'
import { useKnotportChatRenameHostReason } from '@/lib/agent-session/naming/knotport-chat-rename'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { useSharedBotHostOf } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { useAppStore } from '@/store'
import { isBotChatPinned } from '@/components/sidebar/sidebar-pin-sorting'
import type { Bot } from '../../../../shared/bot-types'
import {
  botChatOffersDelete,
  botChatOffersRename,
  type BotChatTreeChat
} from '../../../../shared/bots/bot-chat-tree'
import { useBotNewChatLaunch } from './use-bot-new-chat-launch'
import { BotChatRequestMenu } from './BotChatRequestMenu'
import { BotChatArchiveMenuItem, botChatOffersArchive } from './bot-chat-archive-actions'

type MenuKind = 'dropdown' | 'context'
export function BotChatMenuItems({
  bot,
  chat,
  kind,
  workspaceId,
  onOpen,
  onRename
}: {
  bot: Bot
  chat: BotChatTreeChat
  kind: MenuKind
  workspaceId?: string
  onOpen: () => void
  onRename?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const deleteChat = useDeleteKnotportChat()
  const deleteHostReason = useKnotportChatDeleteHostReason(bot.hostId)
  const renameHostReason = useKnotportChatRenameHostReason(bot.hostId)
  const offline = useBotHostOffline(bot.hostId)
  const isSharedBot = useSharedBotHostOf(bot.hostId) !== null
  const { newHomeChat } = useBotNewChatLaunch(bot, workspaceId)
  const isPinned = useAppStore((s) => isBotChatPinned(s.pinnedBotChatIds, chat))
  const togglePinnedBotChat = useAppStore((s) => s.togglePinnedBotChat)
  const Item = kind === 'context' ? ContextMenuItem : DropdownMenuItem
  const Separator = kind === 'context' ? ContextMenuSeparator : DropdownMenuSeparator
  const { data } = useSidebarTopics()
  // An archived group takes no chats: moving one there would hide it.
  const moveTargets = activeBotChatGroups(data.groups)
  const Sub = kind === 'context' ? ContextMenuSub : DropdownMenuSub
  const Trigger = kind === 'context' ? ContextMenuSubTrigger : DropdownMenuSubTrigger
  const Content = kind === 'context' ? ContextMenuSubContent : DropdownMenuSubContent
  const renameLabel = t('bots.chats.rename', 'Rename chat')
  const deleteLabel = t('bots.chats.delete', 'Delete chat')
  const showNewHomeChat =
    !isSharedBot && chat.origin === 'home' && !chat.closed && chat.homeOf === undefined
  // An archived chat comes back with Restore; a pin would only hold it there until unpinned.
  const showPin = chat.origin !== 'home' && chat.archivedAt === undefined
  const showRename = Boolean(onRename) && !isSharedBot && botChatOffersRename(chat)
  return (
    <>
      <Item onSelect={onOpen}>
        <ArrowUpRight className="size-3.5" />
        {t('bots.chats.open', 'Open')}
      </Item>
      <BotChatRequestMenu bot={bot} chat={chat} kind={kind} offline={offline} />
      {showNewHomeChat ? (
        <Item disabled={offline} onSelect={() => void newHomeChat()}>
          <Home className="size-3.5" />
          <span className="min-w-0 flex-1 truncate">
            {t('bots.newHomeChat.action', 'New Home Chat')}
          </span>
          <span className="shrink-0 font-normal text-muted-foreground">
            {t('bots.newHomeChat.hint', 'starts fresh')}
          </span>
        </Item>
      ) : null}
      {showPin ? (
        <Item
          onSelect={() =>
            togglePinnedBotChat(chat.chatId, chat.liveSessionId ? [chat.liveSessionId] : undefined)
          }
        >
          {isPinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
          {isPinned ? t('sidebar.pin.unpin', 'Unpin') : t('sidebar.pin.pin', 'Pin')}
        </Item>
      ) : null}
      {isOrdinaryBotChat(chat) && !chat.closed && moveTargets.length > 0 ? (
        <Sub>
          <Trigger disabled={offline}>{t('bots.topics.move', 'Move to group')}</Trigger>
          <Content className="scrollbar-sleek max-h-72 max-w-56 overflow-y-auto">
            {moveTargets.map((g) => (
              <Item
                key={g.id}
                onSelect={() =>
                  void editTopics(bot, { action: 'assign', chatId: chat.chatId, groupId: g.id })
                }
              >
                <span className="truncate">{g.name}</span>
              </Item>
            ))}
            <Item onSelect={() => void editTopics(bot, { action: 'ungroup', chatId: chat.chatId })}>
              {t('bots.topics.ungrouped', 'Ungrouped')}
            </Item>
          </Content>
        </Sub>
      ) : null}
      {botChatOffersArchive(chat, isPinned) ? (
        <BotChatArchiveMenuItem bot={bot} chat={chat} kind={kind} offline={offline} />
      ) : null}
      {showRename && onRename ? (
        <ActionItem
          label={renameLabel}
          reason={renameHostReason}
          kind={kind}
          icon={<Pencil className="size-3.5" />}
          onAction={onRename}
        />
      ) : null}
      {botChatOffersDelete(chat) ? (
        <>
          <Separator />
          <ActionItem
            label={deleteLabel}
            reason={deleteHostReason}
            kind={kind}
            variant="destructive"
            icon={<Trash2 className="size-3.5" />}
            onAction={() => void deleteChat({ hostId: bot.hostId, sessionId: chat.chatId })}
          />
        </>
      ) : null}
    </>
  )
}

function ActionItem({
  label,
  reason,
  kind,
  variant = 'default',
  icon,
  onAction
}: {
  label: string
  reason: string | null
  kind: MenuKind
  variant?: 'default' | 'destructive'
  icon: React.ReactNode
  onAction: () => void
}): React.JSX.Element {
  const Item = kind === 'context' ? ContextMenuItem : DropdownMenuItem
  return (
    <MenuItemBlockedReason
      reason={reason}
      label={label}
      side={kind === 'context' ? 'right' : 'left'}
      render={(blocked) => (
        <Item variant={variant} {...blocked} onSelect={reason ? undefined : onAction}>
          {icon}
          {label}
        </Item>
      )}
    />
  )
}
