import { ListeningMenuItem } from '../listening/ListeningMenuItem'
import React from 'react'
import { openBotChats } from './open-bot-chats'
import { Home, MessagesSquare, MessageSquarePlus } from 'lucide-react'
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from '@/components/ui/context-menu'
import { useNewTabAgentMenuRows } from '@/components/agent/launch-menu/use-new-tab-agent-menu-rows'
import { useAgentDetectionTargetForWorktree } from '@/lib/agent-session/launch/inventory/useAgentDetectionTarget'
import { useTranslate } from '@/i18n/use-translate'
import { botHomeOffers } from '../../../../shared/bots/bot-agent-choices'
import type { Bot } from '../../../../shared/bot-types'
import { botAgentLabel } from './bot-presentation'
import { BotAgentAvatar } from './BotAgentAvatar'
import { useBotNewChatLaunch, useBotStartSideChat } from './use-bot-new-chat-launch'

/** The bot row menu's first item: a new chat on the bot's agent, with a submenu when the host offers several. */
export function BotRowNewChatMenuItem({
  bot,
  workspaceId,
  shared = false,
  disabled = false
}: {
  bot: Bot
  workspaceId: string
  shared?: boolean
  disabled?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      {shared ? (
        <SharedBotRowNewChatItems bot={bot} disabled={disabled} />
      ) : (
        <OwnBotRowNewChatItems bot={bot} workspaceId={workspaceId} disabled={disabled} />
      )}
      <ContextMenuItem disabled={disabled} onSelect={() => openBotChats(bot)}>
        <MessagesSquare className="size-3.5" />
        {t('bots.chats.all', 'All chats')}
      </ContextMenuItem>
      <ContextMenuSeparator />
    </>
  )
}

function SharedBotRowNewChatItems({
  bot,
  disabled
}: {
  bot: Bot
  disabled: boolean
}): React.JSX.Element {
  const startSideChat = useBotStartSideChat(bot)
  return (
    <BotRowNewChatItems
      bot={bot}
      agents={[bot.agent]}
      disabled={disabled}
      onStartSideChat={startSideChat}
    />
  )
}

function OwnBotRowNewChatItems({
  bot,
  workspaceId,
  disabled
}: {
  bot: Bot
  workspaceId: string
  disabled: boolean
}): React.JSX.Element {
  const detectionTarget = useAgentDetectionTargetForWorktree(workspaceId)
  const menu = useNewTabAgentMenuRows(workspaceId, true, detectionTarget)
  const { startSideChat, newHomeChat } = useBotNewChatLaunch(bot, workspaceId)
  const agents = botHomeOffers(bot, menu, null)
    .agents.filter((entry) => !entry.unavailable)
    .map((entry) => entry.agent)
  return (
    <BotRowNewChatItems
      bot={bot}
      agents={agents.length > 0 ? agents : [bot.agent]}
      disabled={disabled}
      onStartSideChat={startSideChat}
      onNewHomeChat={newHomeChat}
    />
  )
}

function BotRowNewChatItems({
  bot,
  agents,
  disabled,
  onStartSideChat,
  onNewHomeChat
}: {
  bot: Bot
  agents: readonly Bot['agent'][]
  disabled: boolean
  onStartSideChat: (agent: Bot['agent']) => void
  onNewHomeChat?: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const label = t('bots.newChat.action', 'New chat')
  if (agents.length < 2) {
    return (
      <>
        <ContextMenuItem
          disabled={disabled}
          onSelect={() => onStartSideChat(agents[0] ?? bot.agent)}
        >
          <MessageSquarePlus className="size-3.5" />
          {label}
        </ContextMenuItem>
        {onNewHomeChat && !disabled ? <ListeningMenuItem bot={bot} /> : null}
        {onNewHomeChat ? (
          <NewHomeChatMenuItem disabled={disabled} onSelect={onNewHomeChat} />
        ) : null}
      </>
    )
  }
  return (
    <>
      <ContextMenuSub>
        <ContextMenuSubTrigger disabled={disabled}>
          <MessageSquarePlus className="size-3.5" />
          {label}
        </ContextMenuSubTrigger>
        <ContextMenuSubContent className="max-w-64">
          {agents.map((agent) => (
            <ContextMenuItem
              key={agent}
              disabled={disabled}
              onSelect={() => onStartSideChat(agent)}
            >
              <BotAgentAvatar bot={bot} agent={agent} />
              {agent === bot.agent
                ? label
                : t('bots.newAgentChatSentence', 'New {{agent}} chat', {
                    agent: botAgentLabel(agent)
                  })}
            </ContextMenuItem>
          ))}
          {onNewHomeChat ? (
            <>
              <ContextMenuSeparator />
              <NewHomeChatMenuItem disabled={disabled} onSelect={onNewHomeChat} />
            </>
          ) : null}
        </ContextMenuSubContent>
      </ContextMenuSub>
      {onNewHomeChat && !disabled ? <ListeningMenuItem bot={bot} /> : null}
    </>
  )
}

function NewHomeChatMenuItem({
  disabled,
  onSelect
}: {
  disabled: boolean
  onSelect: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <ContextMenuItem disabled={disabled} onSelect={() => void onSelect()}>
      <Home className="size-3.5" />
      <span className="min-w-0 flex-1 truncate">
        {t('bots.newHomeChat.action', 'New Home Chat')}
      </span>
      <span className="shrink-0 font-normal text-muted-foreground">
        {t('bots.newHomeChat.hint', 'starts fresh')}
      </span>
    </ContextMenuItem>
  )
}
