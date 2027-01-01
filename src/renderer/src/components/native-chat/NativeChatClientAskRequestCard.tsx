// The bot-request card for an ask to an agent on a computer paired to the chat's host: the same row,
// naming that computer, its state read from the chat's host as its mail lands.
import { useTranslate } from '@/i18n/use-translate'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { usePairedServerHosts } from '@/components/bots/use-paired-server-client-mentions'
import { useBotHostLabel } from '@/components/bots/use-bot-host-label'
import { useBots } from '@/lib/bot-catalog'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { useHeldPairedServerAsk } from '@/components/bots/use-paired-server-asks'
import { BotMentionHostText } from '@/components/bots/BotMentionHostBadge'
import { useNativeChatVisualOwner } from './media/visuals/native-chat-visual-owner'
import { clientAskCardTarget } from './client-ask-card-target'
import { NativeChatAgentMessageBody } from './messages/rows/NativeChatAgentMessageBody'
import { NativeChatEventRow } from './messages/events/NativeChatEventRow'
import { REQUEST_ICON } from './messages/events/NativeChatSentSessionRequest'
import {
  NATIVE_CHAT_INLINE_NAME,
  NATIVE_CHAT_ROW_SHARE
} from './messages/events/native-chat-inline-chip'
import type { BotRequestCard } from '../../../../shared/bots/bot-request-card'
import {
  botRequestDisclosureKey,
  useClientAskReading,
  useShowsBotRequestReply
} from './use-bot-request-reading'

export function NativeChatClientAskRequestCard({
  card,
  client,
  cardId,
  timestamp
}: {
  card: BotRequestCard
  client: NonNullable<BotRequestCard['client']>
  cardId: string
  timestamp: number | null
}): React.JSX.Element {
  const t = useTranslate()
  const reading = useClientAskReading(card.messageId, timestamp)
  useShowsBotRequestReply(card.messageId, reading.reply, reading.opens)
  const chatTarget = useNativeChatVisualOwner()?.target ?? null
  const { hostId, name, sameComputer } = clientAskCardTarget({
    card,
    client,
    reading,
    reads: usePairedServerHosts(true),
    chatHostId: chatTarget ? getRuntimeTargetHostId(chatTarget) : null,
    bots: useBots()
  })
  const here = hostId !== null
  const hostLabel = useBotHostLabel(hostId ?? LOCAL_EXECUTION_HOST_ID)
  // Relative to the computer the asking chat runs on, not to the window showing it.
  const computer = sameComputer
    ? t('bots.groups.thisComputer', 'This computer')
    : hostLabel ||
      client.computer.trim() ||
      t('components.native-chat.clientAsk.pairedComputer', 'Paired computer')
  const sent = Boolean(card.messageId)
  const held = useHeldPairedServerAsk(card.messageId, reading.outcome === null ? hostId : null)
  const heading = !sent
    ? t('components.native-chat.botRequest.notSentTo', 'Not sent to')
    : card.purpose === 'question'
      ? t('components.native-chat.botRequest.asked', 'Asked')
      : t('components.native-chat.botRequest.handedTo', 'Handed to')
  const state = !sent
    ? t('components.native-chat.clientAsk.notConnected', 'Wasn’t connected')
    : reading.outcome === 'dropped'
      ? // A notice that it went unanswered shows as its details instead.
        reading.answer
        ? null
        : t('components.native-chat.clientAsk.declined', 'Declined')
      : reading.outcome === null
        ? here
          ? held
            ? t('components.native-chat.clientAsk.waitingForYou', 'Waiting for you')
            : null
          : t(
              'components.native-chat.clientAsk.waitingOn',
              'Waiting for approval on {{computer}}',
              // The name with its fallback, so a nameless computer never reads "on ".
              { computer }
            )
        : null
  return (
    <NativeChatEventRow
      icon={REQUEST_ICON}
      badge={!sent || reading.outcome === 'dropped' ? 'failed' : reading.outcome ? null : 'running'}
      label={[`${heading} ${name}`, card.subject, state].filter(Boolean).join(' · ')}
      timestamp={timestamp}
      disclosureKey={botRequestDisclosureKey(cardId, reading)}
      defaultOpen={reading.opens}
      details={
        reading.answer ? (
          <NativeChatAgentMessageBody rowKey={cardId} content={reading.answer} />
        ) : card.subject ? (
          <p className="text-chat-foreground-faint">{card.subject}</p>
        ) : null
      }
    >
      <span className="shrink-0">{heading}</span>
      <span className={NATIVE_CHAT_INLINE_NAME} title={name}>
        {name}
      </span>
      <BotMentionHostText label={computer} />
      {card.subject ? (
        <span className={NATIVE_CHAT_ROW_SHARE} title={card.subject}>
          · {card.subject}
        </span>
      ) : null}
      {state ? <span className="shrink-0 text-chat-foreground-faint">· {state}</span> : null}
    </NativeChatEventRow>
  )
}
