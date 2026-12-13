// Renders the 14px sender avatar on `NativeChatAgentMessageCard` for person, Bot, or CLI agent senders.
import { SquareTerminal } from 'lucide-react'
import { AgentTypeIcon } from '@/components/agent/icons/agent-type-icon'
import { BotAvatar, CarriedBotAvatar } from '@/components/bots/BotAvatar'
import { personFaceOf } from '@/components/bots/BotGroupMosaic'
import { PersonAvatar } from '@/components/people/PersonAvatar'
import type { AgentMessageSource } from '../../../../../../shared/agent-session/journal/agent-session-message-source'
import { agentMessageSenderIsSelfNamed } from '../../../../../../shared/agent-session/view/messages/agent-message-presentation'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { useAgentMessageSenderBot } from '../agent-senders/native-chat-agent-message-sender-label'
import type { useAgentMessageSenderView } from '../agent-senders/native-chat-agent-message-sender-view'

const BOT_TILE = 'size-3.5 rounded-sm border-0 text-3xs'

export function AgentMessageAvatar({
  dispatchId,
  sender,
  agentType,
  worktreeId,
  target
}: {
  dispatchId?: string
  sender: AgentMessageSource['senders'][number] | undefined
  agentType: ReturnType<typeof useAgentMessageSenderView>['agentType']
  worktreeId: string | null
  target?: RuntimeClientTarget
}): React.JSX.Element {
  const bot = useAgentMessageSenderBot(sender, worktreeId, target, dispatchId)
  if (sender?.person) {
    return (
      <PersonAvatar
        face={personFaceOf(sender.person.accountId, sender.person.avatarUrl ?? null)}
        name={sender.name ?? sender.person.accountId}
        className="size-3.5 rounded-[2.5px] border-0 text-3xs"
      />
    )
  }
  return bot ? (
    <BotAvatar bot={bot} className={BOT_TILE} />
  ) : sender?.bot && sender.host ? (
    <CarriedBotAvatar name={sender.name ?? ''} className={BOT_TILE} />
  ) : !agentType && agentMessageSenderIsSelfNamed(sender) ? (
    <SquareTerminal className="size-3.5 text-muted-foreground" aria-hidden />
  ) : (
    <AgentTypeIcon agentType={agentType} size={14} />
  )
}
