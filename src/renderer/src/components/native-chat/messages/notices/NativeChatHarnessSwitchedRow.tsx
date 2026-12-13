import { IDLE_PROVIDER_SWITCH_DIVIDER_PREFIX } from '../../../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import { agentJournalSubmissionKey } from '../../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { ArrowRight } from 'lucide-react'
import { AgentVariantIcon } from '@/components/agent/icons/AgentVariantIcon'
import { useTranslate } from '@/i18n/use-translate'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { isTuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent-config'
import type { NativeChatNoticeLook } from '../../../../../../shared/native-chat/transcript/notices/native-chat-notice'
import { NativeChatDividerRow } from '../../NativeChatDividerRow'

const IDLE_DIVIDER_ITEM_PREFIX = agentJournalSubmissionKey(IDLE_PROVIDER_SWITCH_DIVIDER_PREFIX)

type HarnessSwitchedLook = Extract<NativeChatNoticeLook, { kind: 'harness-switched' }>

function HarnessBadge({ agent, strong }: { agent: string; strong?: boolean }): React.JSX.Element {
  const label = structuredAgentLabel(agent)
  return (
    <span
      className={
        strong
          ? 'inline-flex items-center gap-1 font-medium text-chat-foreground'
          : 'inline-flex items-center gap-1'
      }
    >
      {isTuiAgent(agent) ? <AgentVariantIcon agent={agent} size={12} /> : null}
      <span>{label}</span>
    </span>
  )
}

/** A quiet inline divider showing where the chat switched from one harness to another. */
export function NativeChatHarnessSwitchedRow({
  look,
  messageId,
  failoverReason
}: {
  look: HarnessSwitchedLook
  messageId?: string
  /** Optional usage-limit failover reason folded from an immediately following failover notice. */
  failoverReason?: string
}): React.JSX.Element {
  const t = useTranslate()
  const fromLabel = structuredAgentLabel(look.fromAgent)
  const toLabel = structuredAgentLabel(look.toAgent)
  const label = t(
    'components.native-chat.notices.harnessSwitched',
    'Switched from {{from}} to {{to}}',
    { from: fromLabel, to: toLabel }
  )
  const contextLabel = failoverReason
    ? failoverReason
    : messageId?.startsWith(IDLE_DIVIDER_ITEM_PREFIX)
      ? t(
          'components.native-chat.harnessSwitch.dividerContext',
          'Continues this chat with recent context'
        )
      : null
  return (
    <NativeChatDividerRow label={contextLabel ? `${label}. ${contextLabel}` : label}>
      <span data-native-chat-harness-switched="true" className="inline-flex items-center gap-1.5">
        <HarnessBadge agent={look.fromAgent} />
        <ArrowRight aria-hidden="true" className="size-3 shrink-0 opacity-60" />
        <HarnessBadge agent={look.toAgent} strong />
        {contextLabel ? <span>· {contextLabel}</span> : null}
      </span>
    </NativeChatDividerRow>
  )
}
