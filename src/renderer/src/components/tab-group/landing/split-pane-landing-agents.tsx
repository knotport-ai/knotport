import { MessageSquarePlus } from 'lucide-react'
import { useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { CommandItem } from '@/components/ui/command'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { useBotForWorkspace } from '@/components/bots/bot-workspace'
import { useBotNewChatLaunch } from '@/components/bots/use-bot-new-chat-launch'
import { useOwningOrDefaultBot } from '@/components/bots/use-worktree-bot'
import { LandingItemShortcut, landingQueryMatches } from './split-pane-landing-item'

export function useNewTabOpensDefaultChat(worktreeId: string): boolean {
  return useBotForWorkspace(worktreeId) !== null
}

/** Bot-only chat action inside an empty split pane:
 *  - On a Bot workspace: starts a new topic chat with that Bot.
 *  - On a non-Bot repo/worker checkout: offers a single 'Ask {{bot.name}}…' jump to the owning/default Bot. */
export function LandingBotChatItem({
  worktreeId,
  query
}: {
  worktreeId: string
  query: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const botWorkspace = useBotForWorkspace(worktreeId)
  const { targetBot } = useOwningOrDefaultBot(botWorkspace ? null : worktreeId)
  const newAgentShortcut = useOptionalShortcutLabel('tab.newAgent')

  if (botWorkspace) {
    return (
      <BotWorkspaceTopicChatItem
        bot={botWorkspace}
        worktreeId={worktreeId}
        query={query}
        shortcut={newAgentShortcut}
      />
    )
  }

  if (!targetBot) {
    return null
  }
  const label = t('components.tabGroup.splitPaneLanding.askBot', 'Ask {{name}}…', {
    name: targetBot.name
  })
  if (!landingQueryMatches(label, query) && !landingQueryMatches(targetBot.name, query)) {
    return null
  }
  return (
    <CommandItem
      value="ask-bot"
      selection="palette"
      onSelect={() => void openBotHomeTab(targetBot)}
    >
      <BotAvatar bot={targetBot} className="size-4 rounded-[4px] text-2xs" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <LandingItemShortcut label={newAgentShortcut} />
    </CommandItem>
  )
}

function BotWorkspaceTopicChatItem({
  bot,
  worktreeId,
  query,
  shortcut
}: {
  bot: NonNullable<ReturnType<typeof useBotForWorkspace>>
  worktreeId: string
  query: string
  shortcut: string | null
}): React.JSX.Element | null {
  const t = useTranslate()
  const { startSideChat } = useBotNewChatLaunch(bot, worktreeId)
  const label = t(
    'components.tabGroup.splitPaneLanding.newTopicChatWith',
    'New topic chat with {{name}}',
    { name: bot.name }
  )
  if (!landingQueryMatches(label, query) && !landingQueryMatches(bot.name, query)) {
    return null
  }
  return (
    <CommandItem
      value="bot-topic-chat"
      selection="palette"
      onSelect={() => startSideChat(bot.agent)}
    >
      <MessageSquarePlus className="text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <LandingItemShortcut label={shortcut} />
    </CommandItem>
  )
}
