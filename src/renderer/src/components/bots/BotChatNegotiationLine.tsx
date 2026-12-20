// A negotiation's line under its chat's title: who is on the other side, and where it stands.
import { AgentWorkingSpinner } from '@/components/agent/status/AgentWorkingSpinner'
import { ConnectorAvatar } from '@/components/ConnectorAvatar'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import {
  negotiationStand,
  negotiationStandText,
  type NegotiationStand
} from '../../../../shared/bots/bot-chat-tasks'
import { CHAT_TASK_ROW_CLASS } from './bot-chat-task-row'
import { BotItemStatusGlyph } from './items/BotItemStatusGlyph'
import {
  BOT_SIDEBAR_ROW_INSET_CLASS,
  BOT_SIDEBAR_STATUS_SLOT_CLASS
} from './bot-sidebar-row-layout'

function NegotiationStandGlyph({ stand }: { stand: NegotiationStand }): React.JSX.Element {
  switch (stand) {
    case 'waiting-on-you':
      return <BotItemStatusGlyph status="needs_you" />
    case 'replying':
      return (
        <span aria-hidden data-live-generating="true" className="flex justify-center">
          <AgentWorkingSpinner quiet />
        </span>
      )
    case 'answered':
      return <BotItemStatusGlyph status="done" />
  }
}

/** A negotiation's line: who is on the other side, and where it stands. */
export function NegotiationLine({ chat }: { chat: BotChatTreeChat }): React.JSX.Element | null {
  const t = useTranslate()
  const party = chat.negotiation
  if (!party) {
    return null
  }
  const stand = negotiationStand(chat)
  const who = party.kind === 'person' ? party.name : party.place
  return (
    <span className={cn(CHAT_TASK_ROW_CLASS, BOT_SIDEBAR_ROW_INSET_CLASS)}>
      <span className={BOT_SIDEBAR_STATUS_SLOT_CLASS}>
        <NegotiationStandGlyph stand={stand} />
      </span>
      <span className="min-w-0 truncate">
        {[who, negotiationStandText(t, stand)].filter(Boolean).join(' · ')}
      </span>
      {party.kind === 'person' ? (
        <ConnectorAvatar avatarUrl={null} name={party.name} className="size-3.5" />
      ) : null}
    </span>
  )
}
