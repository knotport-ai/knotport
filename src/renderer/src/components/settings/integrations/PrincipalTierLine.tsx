import { Bot as BotIcon } from 'lucide-react'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { useBots } from '@/lib/bot-catalog'
import { cn } from '@/lib/class-names'
import { isTuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent-config'

export const agentForIcon = (agent: string | undefined) => (isTuiAgent(agent) ? agent : null)

/** A bot's face when this window lists it; a bot of another computer keeps a plain mark. */
export function ConnectionBotIcon({ botId }: { botId: string }): React.JSX.Element {
  const bot = useBots().find((entry) => entry.id === botId)
  return bot ? (
    <BotAvatar bot={bot} className="size-5 shrink-0" />
  ) : (
    <BotIcon className="size-5 shrink-0 p-0.5 text-muted-foreground" aria-hidden />
  )
}

export function ConnectionAgentIcon({ agent }: { agent: string | undefined }): React.JSX.Element {
  return (
    <span className="inline-flex size-5 shrink-0 items-center justify-center" aria-hidden>
      <AgentIcon agent={agentForIcon(agent)} size={16} />
    </span>
  )
}

/** One bot, agent or tool group with its access, inside an expanded row. Lines are set apart by space. */
export function PrincipalTierLine({
  label,
  icon,
  name,
  access,
  note,
  wide = false,
  children
}: {
  /** Read out for the line: its name and access. */
  label: string
  icon?: React.ReactNode
  name: string
  /** The access menu; three of them, one per service, when `wide`. */
  access: React.ReactNode
  note?: React.ReactNode
  wide?: boolean
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <li aria-label={label} className="py-1.5">
      <div
        className={cn(
          'grid min-h-8 items-center gap-x-3 gap-y-1',
          wide
            ? '@xl/usage:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]'
            : 'grid-cols-[minmax(0,1fr)_auto] @md/usage:grid-cols-[minmax(0,1fr)_minmax(0,auto)_minmax(8.5rem,auto)]'
        )}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {icon}
          <span className="min-w-0">
            <span className="block truncate text-sm text-foreground" title={name}>
              {name}
            </span>
            {wide && note ? (
              <span className="block text-xs text-muted-foreground wrap-anywhere">{note}</span>
            ) : null}
          </span>
        </div>
        {wide ? (
          access
        ) : (
          <div className="col-start-2 justify-self-end @md/usage:col-start-3">{access}</div>
        )}
        {!wide && note ? (
          <div className="col-span-full min-w-0 pl-[30px] text-xs text-muted-foreground wrap-anywhere @md/usage:col-span-1 @md/usage:col-start-2 @md/usage:row-start-1 @md/usage:pl-0 @md/usage:text-right">
            {note}
          </div>
        ) : null}
      </div>
      {children}
    </li>
  )
}
