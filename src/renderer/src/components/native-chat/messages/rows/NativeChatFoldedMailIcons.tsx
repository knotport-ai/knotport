import { Terminal } from 'lucide-react'
import { AgentTypeIcon } from '@/components/agent/icons/agent-type-icon'
import { BotAvatar, CarriedBotAvatar } from '@/components/bots/BotAvatar'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { AgentMessageSender } from '../../../../../../shared/agent-session/journal/agent-session-message-source'
import { isSelfNamedScriptSender } from '../../../../../../shared/agent-session/view/messages/folded-mail-card'
import { useAgentMessageSenderBot } from '../agent-senders/native-chat-agent-message-sender-label'
import { useAgentMessageSenderView } from '../agent-senders/native-chat-agent-message-sender-view'
import { NativeChatIconStack } from './NativeChatIconStack'

const BOT_STACK_TILE = 'size-[18px] rounded-full border-0 text-3xs'

/** Stacked distinct sender icons (max 5) plus an optional "+N" chip. */
export function FoldedMailIconStack({
  senders,
  overflow,
  worktreeId,
  target
}: {
  senders: readonly AgentMessageSender[]
  overflow: number
  worktreeId: string | null
  target?: RuntimeClientTarget
}): React.JSX.Element {
  return (
    <NativeChatIconStack markClassName="bg-chat-pane" testId="folded-mail-icon-stack">
      {senders.map((sender) => (
        <FoldedMailSenderGlyph
          key={sender.party.address}
          sender={sender}
          worktreeId={worktreeId}
          target={target}
          size={14}
          botTileClassName={BOT_STACK_TILE}
        />
      ))}
      {overflow > 0 ? (
        <span
          data-testid="folded-mail-icon-overflow"
          className="flex size-full items-center justify-center rounded-full bg-muted text-3xs font-semibold tabular-nums text-chat-foreground-faint"
        >
          +{overflow}
        </span>
      ) : null}
    </NativeChatIconStack>
  )
}

export function FoldedMailSenderGlyph({
  sender,
  worktreeId,
  target,
  size,
  botTileClassName
}: {
  sender: AgentMessageSender
  worktreeId: string | null
  target?: RuntimeClientTarget
  size: number
  botTileClassName: string
}): React.JSX.Element {
  const bot = useAgentMessageSenderBot(sender, worktreeId, target)
  const view = useAgentMessageSenderView(sender, worktreeId, target)
  if (bot) {
    return <BotAvatar bot={bot} className={botTileClassName} />
  }
  if (sender.bot) {
    return <CarriedBotAvatar name={sender.name ?? ''} className={botTileClassName} />
  }
  if (!view.agentType && isSelfNamedScriptSender(sender)) {
    const iconSize = Math.max(10, size - 4)
    return (
      <span
        className="flex items-center justify-center rounded-[4px] bg-muted text-chat-foreground-faint"
        style={{ width: size + 2, height: size + 2 }}
      >
        <Terminal style={{ width: iconSize, height: iconSize }} aria-hidden />
      </span>
    )
  }
  return <AgentTypeIcon agentType={view.agentType} size={size} />
}
