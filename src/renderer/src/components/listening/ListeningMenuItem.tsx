import { translate } from '@/i18n/i18n'
import { ArrowUpRight, AudioLines } from 'lucide-react'
import { ContextMenuItem } from '@/components/ui/context-menu'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { startBotSession, useBots } from '@/lib/bot-catalog'
import { renameKnotportBotChat } from '@/lib/agent-session/naming/knotport-chat-rename'
import type { Bot } from '../../../../shared/bot-types'
import { openBotChatTab, openBotSession } from '../bots/bot-session-open'
import { pickDefaultBot } from '../bots/use-worktree-bot'
import { useListening } from './listening-store'
import { useStartListening } from './use-start-listening'

async function createListeningChat(owner: Bot): Promise<string> {
  const id = await startBotSession(owner, { fresh: true })
  const number = useListening.getState().sequence + 1
  await renameKnotportBotChat({
    hostId: owner.hostId,
    folderWorkspaceId: owner.folderWorkspaceId,
    sessionId: id,
    name: number === 1 ? 'Listening' : `Listening ${number}`
  })
  if (!(await openBotChatTab(owner, id))) {
    throw new Error('Unable to start Listening')
  }
  return id
}

export function ListeningMenuItem({ bot }: { bot?: Bot }): React.JSX.Element | null {
  if (
    !window.api?.speech?.listening ||
    (bot && (bot.hostId !== 'local' || bot.shareViewer || bot.paused))
  ) {
    return null
  }
  return <LocalListeningItem bot={bot} />
}

function LocalListeningItem({ bot }: { bot?: Bot }): React.JSX.Element | null {
  const bots = useBots(!bot)
  const active = useListening((s) => s.active)
  const target =
    bot ??
    active?.bot ??
    pickDefaultBot(bots.filter((b) => b.hostId === 'local' && !b.shareViewer && !b.paused))
  const launch = useStartListening()
  if (!target) {
    return null
  }
  const Item = bot ? ContextMenuItem : DropdownMenuItem
  return (
    <>
      <Item
        onSelect={() => void launch({ bot: target, createChat: () => createListeningChat(target) })}
      >
        <span className="flex min-h-5 items-center gap-2">
          <AudioLines className="size-3.5" />
          {translate('listeningCopilot.create', 'New Listening Copilot')}
        </span>
      </Item>
      {active && active.bot.id === target.id && (
        <Item onSelect={() => openBotSession(active.bot, active.id)}>
          <span className="flex min-h-5 items-center gap-2">
            <ArrowUpRight className="size-3.5" />
            {translate('listeningCopilot.open', 'Open Listening Copilot')}
          </span>
        </Item>
      )}
    </>
  )
}
