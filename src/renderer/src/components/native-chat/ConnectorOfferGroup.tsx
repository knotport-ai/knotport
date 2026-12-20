import { useAppleReadiness } from './apple-access'
import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUp, LockKeyhole } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHostConnectorStatus } from '@/lib/bot-catalog'
import { botTarget } from '@/lib/bot-hosts'
import { useBotSlackSnapshot } from '@/lib/bot-slack-state'
import { useBotLinear } from '@/lib/bot-linear-state'
import { useBotGitHubRead } from '@/lib/bot-github-state'
import { useGoogleHost } from '../bots/google/google-connect-client'
import type { Bot } from '../../../../shared/bot-types'
import type { ConnectorOffer, ConnectorGroup } from '../../../../shared/bots/bot-connector-offer'
import { useNativeChatOffer } from './NativeChatOfferActions'
import { NativeChatBotKickoffContext } from './native-chat-bot-kickoff-view'
import { readyCount, verifyConnectorGroup } from './connector-offer-readiness'

export function ConnectorOfferGroup({
  bot,
  group,
  offer,
  fallback,
  renderCard
}: {
  bot: Bot
  group: ConnectorGroup
  offer: ConnectorOffer
  fallback: string
  renderCard: (offer: ConnectorOffer, onMcpReady: (ready: boolean) => void) => ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const chat = useContext(NativeChatBotKickoffContext)
  const destination = useRef(chat?.sessionId)
  useLayoutEffect(() => {
    destination.current = chat?.sessionId
    return () => {
      destination.current = null
    }
  }, [chat?.sessionId])
  const answer = useNativeChatOffer(bot.id, `connector-continuation:${group.offerGroupId}`)
  const ids = group.requiredConnectorIds
  const apple = useAppleReadiness(bot, ids)
  const cloud = useBotHostConnectorStatus(bot.hostId)
  const slack = useBotSlackSnapshot(ids.includes('slack') ? bot : null)
  const linear = useBotLinear(bot.hostId, ids.includes('linear'))
  const github = useBotGitHubRead(bot.hostId)
  const google = useGoogleHost(botTarget(bot), false)
  const [mcp, setMcp] = useState(false)
  if (!chat || chat.sessionId !== group.sessionId || chat.bot?.id !== bot.id) {
    return <p>{fallback}</p>
  }
  const count = readyCount(bot, offer, group, { cloud, slack, linear, github, google, mcp, apple })
  const locked = count !== ids.length
  const send = () =>
    answer.answer(
      async () =>
        (await verifyConnectorGroup(bot, offer, group)) &&
        destination.current === group.sessionId &&
        chat.send(group.continuationPrompt, 'continuation'),
      [group.offerGroupId]
    )
  const { group: _group, ...primary } = offer
  return (
    <div className="grid w-full max-w-[286px] gap-2.5">
      {ids.map((source) => (
        <div key={source}>
          {renderCard(source === offer.source ? primary : { source, botId: bot.id }, setMcp)}
        </div>
      ))}
      {!answer.sent && (
        <div className="mt-1 grid gap-1.5">
          <button
            type="button"
            disabled={locked}
            onClick={send}
            className="flex min-h-9 items-center justify-between gap-2 rounded-3xl bg-connector-action px-3 py-2 text-left text-sm font-semibold text-connector-action-foreground enabled:hover:bg-connector-action/90 disabled:bg-foreground/[0.055] disabled:text-muted-foreground dark:disabled:bg-white/[0.07] dark:disabled:text-muted-foreground"
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">{group.continuationLabel}</span>
            {locked ? (
              <LockKeyhole className="size-4 shrink-0" />
            ) : (
              <ArrowUp className="size-4 shrink-0" />
            )}
          </button>
          {group.continuationPrompt !== group.continuationLabel && (
            <p className="px-1 text-xs whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
              {group.continuationPrompt}
            </p>
          )}
          {locked && (
            <p className="px-1 text-xs text-muted-foreground">
              {t('connectorConsent.progress', '{{ready}} of {{total}} connectors ready', {
                ready: count,
                total: ids.length
              })}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
