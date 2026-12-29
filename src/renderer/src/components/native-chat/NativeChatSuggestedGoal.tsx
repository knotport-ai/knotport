// What the cards for a goal waiting for a yes share: how it was answered is read from the host, so
// an answer given in the panel shows here too.
import { useState } from 'react'
import { Goal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import {
  dismissSuggestedGoal,
  enableSuggestedGoal,
  openBotGoals
} from '../bots/goals/bot-goal-actions'
import { goalDate } from '../bots/goals/bot-goal-copy'
import { useNamedSuggestion } from '../bots/goals/use-bot-goals'
import { NativeChatEventRow } from './messages/events/NativeChatEventRow'
import {
  NativeChatCardActions,
  NativeChatCardFrame,
  NativeChatCardStatus
} from './NativeChatCardFrame'
import { GOAL_CARD_HEADING_CLASS, GOAL_CARD_SCALE_CLASS } from './native-chat-goal-card-type'

type SuggestedGoalProps = {
  card: { botId: string; suggestionId: string; title: string }
  heading: string
  /** What it would do, as the bot put it; the goal's own words when null. */
  about: string | null
  accept: string
}

export function NativeChatSuggestedGoal({
  timestamp,
  fallback,
  ...props
}: SuggestedGoalProps & { timestamp: number | null; fallback: string }): React.JSX.Element {
  const bot = useBots().find((entry) => entry.id === props.card.botId)
  return bot ? (
    <KnownSuggestedGoal bot={bot} {...props} />
  ) : (
    <NativeChatEventRow icon={<Goal className="size-3.5" aria-hidden />} timestamp={timestamp}>
      {fallback}
    </NativeChatEventRow>
  )
}

function KnownSuggestedGoal({
  bot,
  card,
  heading,
  about,
  accept
}: SuggestedGoalProps & { bot: Bot }): React.JSX.Element {
  const t = useTranslate()
  const [sending, setSending] = useState(false)
  const read = useNamedSuggestion(bot, card.suggestionId)
  const suggestion = read?.suggestion
  const send = (work: (bot: Bot, id: string) => Promise<boolean>): void => {
    setSending(true)
    // Once sent, the host's own change replaces these buttons.
    void work(bot, card.suggestionId).then((sent) => {
      if (!sent) {
        setSending(false)
      }
    })
  }
  const state = read === undefined ? null : (suggestion?.state ?? 'gone')
  const line = about ?? (suggestion ? suggestion.preview || suggestion.intent : null)
  const changes = suggestion?.draft.kind === 'change'
  // A goal it started is shown as it stands: renamed, paused or ended since.
  const goal = state === 'enabled' && !changes ? read?.goal : null
  const title = goal?.title ?? card.title
  return (
    <NativeChatCardFrame
      connector
      label={title}
      heading={<span className={GOAL_CARD_HEADING_CLASS}>{heading}</span>}
      title={
        <p className={cn(GOAL_CARD_SCALE_CLASS, 'text-sm leading-[max(18px,1.44em)] font-medium')}>
          {title}
        </p>
      }
      status={
        goal?.status === 'paused' || goal?.status === 'archived' ? (
          <NativeChatCardStatus tone="muted">
            {goal.status === 'paused'
              ? t('bots.goals.paused', 'Paused')
              : t('bots.goals.card.ended', 'Ended')}
          </NativeChatCardStatus>
        ) : state === 'enabled' ? (
          <NativeChatCardStatus tone="success">
            {changes ? t('bots.goals.card.applied', 'Applied') : t('bots.goals.card.on', 'On')}
          </NativeChatCardStatus>
        ) : state === 'dismissed' ? (
          <NativeChatCardStatus tone="muted">
            {t('bots.goals.outcome.passed', 'Passed')}
          </NativeChatCardStatus>
        ) : state === 'gone' ? (
          <NativeChatCardStatus tone="muted">
            {t('bots.goals.outcome.withdrawn', 'No longer applies')}
          </NativeChatCardStatus>
        ) : undefined
      }
    >
      {line ? (
        <p className="text-xs leading-[max(18px,1.5em)] text-muted-foreground [overflow-wrap:anywhere]">
          {line}
        </p>
      ) : null}
      {state === 'open' ? (
        <>
          {changes ? null : (
            <p className="text-xs leading-[max(18px,1.5em)] text-muted-foreground">
              {t(
                'bots.goals.card.firstWeek',
                'For its first week it only watches and proposes. Nothing is merged or sent without you.'
              )}
            </p>
          )}
          <NativeChatCardActions compact stretchOnNarrow={false}>
            <Button
              variant="ghost"
              size="xs-answer"
              disabled={sending}
              onClick={() => send(dismissSuggestedGoal)}
            >
              {t('bots.goals.notNow', 'Not now')}
            </Button>
            <Button size="xs-answer" disabled={sending} onClick={() => send(enableSuggestedGoal)}>
              {accept}
            </Button>
          </NativeChatCardActions>
        </>
      ) : state === 'enabled' ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            {suggestion?.resolvedAt && goal?.status !== 'archived'
              ? t('bots.goals.card.since', 'Since {{date}}', {
                  date: goalDate(suggestion.resolvedAt)
                })
              : null}
          </p>
          <Button
            variant="ghost"
            size="xs-answer"
            className="-mr-2"
            onClick={() => openBotGoals(bot.id)}
          >
            {t('bots.goals.card.open', 'Open goals')}
          </Button>
        </div>
      ) : null}
    </NativeChatCardFrame>
  )
}
