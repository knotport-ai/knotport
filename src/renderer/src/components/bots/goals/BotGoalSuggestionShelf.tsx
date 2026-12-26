// Goals the bot could take on, each waiting for its owner's yes. Nothing listed here is running, and
// nothing is made up: with no suggestion there is no example in its place.
import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { DuotoneListChecks } from '@/components/icons/duotone-icons'
import { useTranslate } from '@/i18n/use-translate'
import { useStableBotRef } from '@/lib/bot-hosts'
import type { Bot } from '../../../../../shared/bot-types'
import { GOAL_LIMITS, type GoalSuggestion } from '../../../../../shared/bots/bot-goals'
import { createBotStoredRecord } from '../bot-stored-record'
import {
  askForGoalSuggestions,
  dismissSuggestedGoal,
  enableSuggestedGoal
} from './bot-goal-actions'

const askedOnce = createBotStoredRecord<boolean>(
  'knotport.bots.goalSuggestionsAsked',
  (value): value is boolean => value === true
)

/** What the owner asked for leads what the bot offers. */
const askedFor = (entry: GoalSuggestion): boolean =>
  entry.origin === 'chat' || entry.origin === 'item'

function SuggestionRow({
  bot,
  suggestion,
  offline
}: {
  bot: Bot
  suggestion: GoalSuggestion
  offline: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [sending, setSending] = useState(false)
  const send = (work: (bot: Bot, id: string) => Promise<boolean>): void => {
    setSending(true)
    void work(bot, suggestion.id).then((sent) => {
      if (!sent) {
        setSending(false)
      }
    })
  }
  const about = suggestion.preview || suggestion.intent
  return (
    <li className="flex min-w-0 items-start gap-2 rounded-md px-2 py-1.5 hover:bg-accent/50">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm leading-[18px] font-medium" title={suggestion.title}>
          {suggestion.title}
        </p>
        <p className="line-clamp-2 text-xs leading-[18px] text-muted-foreground" title={about}>
          {about}
        </p>
      </div>
      <Button
        variant="secondary-pill"
        size="xs"
        disabled={sending || offline}
        onClick={() => send(enableSuggestedGoal)}
      >
        {suggestion.draft.kind === 'change'
          ? t('bots.goals.applyChange', 'Apply')
          : t('bots.goals.enable', 'Enable')}
      </Button>
      <Button
        variant="ghost-muted"
        size="icon-xs"
        className="-mr-1.5"
        disabled={sending || offline}
        aria-label={t('bots.goals.dismissSuggestion', 'Dismiss {{title}}', {
          title: suggestion.title
        })}
        onClick={() => send(dismissSuggestedGoal)}
      >
        <X />
      </Button>
    </li>
  )
}

export function BotGoalSuggestionShelf({
  bot,
  suggestions,
  hasGoals,
  offline
}: {
  bot: Bot
  suggestions: readonly GoalSuggestion[]
  /** The bot already watches something its owner asked for. */
  hasGoals: boolean
  offline: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const [asked, setAsked] = useState(false)
  const ref = useStableBotRef(bot)
  const empty = suggestions.length === 0
  useEffect(() => {
    if (!empty || hasGoals || offline || askedOnce.read(ref.id)) {
      return
    }
    // Once for good when a run begins; a computer with no room for one is asked again another time.
    void askForGoalSuggestions(ref).then((started) => {
      if (started) {
        askedOnce.write(ref.id, true)
        setAsked(true)
      }
    })
  }, [ref, empty, hasGoals, offline])
  if (empty) {
    return hasGoals ? null : (
      <EmptyState
        size="card"
        kind="first-use"
        picture={<DuotoneListChecks size={32} />}
        title={t('emptyState.goals.noneTitle', 'No goals yet')}
        description={`${t(
          'bots.goals.empty',
          'Tell {{bot}} in Home Chat, in one line, what to keep an eye on, and it will ask you to confirm a goal.',
          { bot: bot.name }
        )}${
          asked
            ? ` ${t('bots.goals.suggesting', 'It is also looking for something it could take on.')}`
            : ''
        }`}
        className="px-2 py-2"
      />
    )
  }
  const shown = [
    ...suggestions.filter(askedFor),
    ...suggestions.filter((entry) => !askedFor(entry))
  ].slice(0, GOAL_LIMITS.shelfSuggestions)
  return (
    <section className="flex flex-col gap-0.5">
      <h3 className="px-2 text-xs font-medium text-muted-foreground">
        {shown.every(askedFor)
          ? t('bots.goals.waitingTitle', 'Waiting for your yes')
          : t('bots.goals.shelfTitle', 'Can hand to {{bot}}', { bot: bot.name })}
      </h3>
      <ul>
        {shown.map((suggestion) => (
          <SuggestionRow key={suggestion.id} bot={bot} suggestion={suggestion} offline={offline} />
        ))}
      </ul>
    </section>
  )
}
