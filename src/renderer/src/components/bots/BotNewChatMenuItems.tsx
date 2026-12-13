import React from 'react'
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@/components/ui/dropdown-menu'
import { Bot as BotIcon } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import { chatUnavailableLabel } from '../agent/launch-menu/agent-menu-row-presentation'
import { BotAgentAvatar } from './BotAgentAvatar'
import { BotAvatar } from './BotAvatar'
import { botAgentLabel } from './bot-presentation'
import { useBotNewChatLaunch } from './use-bot-new-chat-launch'
import { launchBotTopicOrHomeChat, useOwningOrDefaultBot } from './use-worktree-bot'
import type { BotHomeOffers } from '../../../../shared/bots/bot-agent-choices'

/** The + menu's bot items in a bot's home: a new home chat, then a topic chat with the bot on each
 *  agent it offers. */
export function BotNewChatMenuItems({
  bot,
  offers,
  workspaceId
}: {
  bot: Bot
  offers: BotHomeOffers
  workspaceId?: string
}): React.JSX.Element {
  const t = useTranslate()
  const { startSideChat, newHomeChat } = useBotNewChatLaunch(bot, workspaceId)

  const entries = offers.agents
  const ownAgentEntry = entries.find((entry) => entry.agent === bot.agent)
  const extraAgentEntries = entries.filter((entry) => entry.agent !== bot.agent)
  return (
    <>
      {ownAgentEntry?.unavailable ? (
        <DropdownMenuItem
          variant="create"
          disabled
          aria-label={`${t('bots.newChat.action', 'New chat')} · ${chatUnavailableLabel(ownAgentEntry.unavailable)}`}
        >
          <BotAgentAvatar bot={bot} agent={bot.agent} />
          <span className="min-w-0 flex-1 truncate">{t('bots.newChat.action', 'New chat')}</span>
          <span className="font-normal text-muted-foreground">
            {chatUnavailableLabel(ownAgentEntry.unavailable)}
          </span>
        </DropdownMenuItem>
      ) : (
        <DropdownMenuItem
          variant="create"
          onSelect={() => startSideChat(bot.agent)}
          onKeyDown={sendTypingToSearch}
        >
          <BotAgentAvatar bot={bot} agent={bot.agent} />
          <span className="min-w-0 flex-1 truncate">{t('bots.newChat.action', 'New chat')}</span>
        </DropdownMenuItem>
      )}
      {extraAgentEntries.map(({ agent, unavailable }) => {
        const label = t('bots.newAgentChatSentence', 'New {{agent}} chat', {
          agent: botAgentLabel(agent)
        })
        const fullLabel = t('bots.newChatWithAgent', 'New chat with {{name}} · {{agent}}', {
          name: bot.name,
          agent: botAgentLabel(agent)
        })
        return unavailable ? (
          <DropdownMenuItem
            key={agent}
            variant="create"
            disabled
            aria-label={`${fullLabel} · ${chatUnavailableLabel(unavailable)}`}
            title={fullLabel}
          >
            <BotAgentAvatar bot={bot} agent={agent} />
            <span className="min-w-0 flex-1 truncate">{label}</span>
            <span className="font-normal text-muted-foreground">
              {chatUnavailableLabel(unavailable)}
            </span>
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
            key={agent}
            variant="create"
            onSelect={() => startSideChat(agent)}
            onKeyDown={sendTypingToSearch}
            aria-label={fullLabel}
            title={fullLabel}
          >
            <BotAgentAvatar bot={bot} agent={agent} />
            <span className="min-w-0 flex-1 truncate">{label}</span>
          </DropdownMenuItem>
        )
      })}
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="create" onSelect={() => void newHomeChat()}>
        <BotAgentAvatar bot={bot} agent={bot.agent} />
        <span className="min-w-0 flex-1 truncate">{t('bots.resetChat.action', 'Reset chat')}</span>
        <span className="font-normal text-muted-foreground">
          {t('bots.newHomeChat.hint', 'starts fresh')}
        </span>
      </DropdownMenuItem>
    </>
  )
}

/** Shown in the + menu when viewing a non-Bot repo/worker checkout (Diff/Files/Terminal): routes all
 *  new AI chats through the owning or default Bot without offering standalone folder-bound workspace chats. */
export function BotGlobalNewChatMenuItems({
  worktreeId
}: {
  worktreeId: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const { targetBot, bots } = useOwningOrDefaultBot(worktreeId)
  if (!targetBot) {
    return null
  }
  return (
    <>
      <DropdownMenuItem
        variant="create"
        data-bot-global-new-chat={targetBot.id}
        onSelect={() => launchBotTopicOrHomeChat(targetBot, 'topic')}
        onKeyDown={sendTypingToSearch}
      >
        <BotAvatar bot={targetBot} className="size-4 rounded-[4px] text-2xs" />
        <span className="min-w-0 flex-1 truncate">
          {t('bots.globalNewChatWith', 'New chat with {{name}}', { name: targetBot.name })}
        </span>
      </DropdownMenuItem>
      {bots.length > 1 ? (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <BotIcon className="size-4 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">
              {t('bots.chooseBotSubmenu', 'Choose bot…')}
            </span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-56">
            {bots.map((candidate) => (
              <DropdownMenuItem
                key={botRefKey(candidate)}
                variant="create"
                onSelect={() => launchBotTopicOrHomeChat(candidate, 'topic')}
              >
                <BotAvatar bot={candidate} className="size-4 rounded-[4px] text-2xs" />
                <span className="min-w-0 flex-1 truncate">{candidate.name}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      ) : null}
      <DropdownMenuSeparator />
    </>
  )
}

/** Typing still searches: the keystroke goes to the menu's search field, not the menu's typeahead. */
function sendTypingToSearch(event: React.KeyboardEvent<HTMLDivElement>): void {
  const search = event.currentTarget.closest('[role="menu"]')?.querySelector('input')
  if (
    search &&
    event.key.length === 1 &&
    event.key !== ' ' &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey
  ) {
    event.stopPropagation()
    search.focus()
  }
}
