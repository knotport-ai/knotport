// What a briefing's row and a plan's line both say: how a proposal stands and where its work is, what
// else the same answer goes to, and what keeps a card from being answered.
import { Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import { proposalItemAt } from '../../../../../shared/bots/bot-goal-rollup-row'
import type { GoalProposalView } from '../../../../../shared/bots/bot-goal-views'
import { proposalStarted } from '../../bots/goals/bot-goal-copy'
import { BotProposalItemLink } from '../../bots/goals/BotProposalItemLink'

const QUIET = 'text-xs leading-[max(18px,1.5em)] text-muted-foreground'

/** "Started · Open ↗". Only one whose item is there has the way to it, and only its own the mark. */
export function NativeChatGoalStanding({
  text,
  proposal,
  botId,
  botOf,
  superagentId
}: {
  text: string
  proposal: GoalProposalView | undefined
  /** The bot that proposed it. */
  botId: string
  botOf: (id: string) => Bot | undefined
  /** The Superagent whose chat this is: its own items open beside it. */
  superagentId: string
}): React.JSX.Element {
  const started = proposal !== undefined && proposalStarted(proposal)
  const at = proposal && proposalItemAt(proposal, botId)
  const bot = at ? botOf(at.botId) : undefined
  return (
    <span className="flex shrink-0 items-baseline gap-1 tabular-nums">
      {started ? <Check className="size-3 self-center" aria-hidden /> : null}
      <span>{text}</span>
      {at && bot ? (
        <>
          {' · '}
          <BotProposalItemLink bot={bot} itemUid={at.itemUid} besideBotId={superagentId} />
        </>
      ) : null}
    </span>
  )
}

export type GoalMate = {
  id: string
  title: string
  botName: string
  /** How it ended by itself, or where it waits now; null for one the same answer goes to. */
  outcome: string | null
}

/** The other bots' proposals a row or a line stands for, each by its own name, so an answer never
 *  reaches one its owner did not see. */
export function NativeChatGoalMates({ mates }: { mates: readonly GoalMate[] }): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      {mates.map(({ id, title, botName, outcome }) => (
        <p key={id} data-bot-proposal-mate={id} className={`${QUIET} [overflow-wrap:anywhere]`}>
          {outcome === null
            ? t('bots.goals.rollup.together', 'Answered together: {{title}} · {{bot}}', {
                title,
                bot: botName
              })
            : `${title} · ${botName} · ${outcome}`}
        </p>
      ))}
    </>
  )
}

/** Why nothing on a card can be answered just now; nothing while it can. */
export function NativeChatGoalUnread({
  botName,
  offline,
  failed,
  onRetry
}: {
  botName: string
  offline: boolean
  failed: boolean
  onRetry: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (offline) {
    return (
      <p role="status" className={QUIET}>
        {t('bots.upNext.hostOffline', '{{bot}}’s computer is offline', { bot: botName })}
      </p>
    )
  }
  return failed ? (
    <div role="status" className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1">
      <p className={QUIET}>
        {t('bots.goals.rollup.unread', 'Could not check how these stand now.')}
      </p>
      <Button variant="ghost-muted" size="xs-answer" onClick={onRetry}>
        {t('bots.goals.rollup.retry', 'Try again')}
      </Button>
    </div>
  ) : null
}
