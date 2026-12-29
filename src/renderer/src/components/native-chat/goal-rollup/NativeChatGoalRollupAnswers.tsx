// The owner's answers to one briefed proposal. Each goes to the bot that made it, and starts nothing
// but that bot's own work.
import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import type { GoalProposalResponse } from '../../../../../shared/bots/bot-goals'
import { proposalSnoozedUntil } from '../../../../../shared/bots/bot-goal-rollup-row'
import type { GoalProposalView } from '../../../../../shared/bots/bot-goal-views'
import {
  canSnoozeProposal,
  proposalSnoozeUntil,
  respondToProposal,
  snoozeProposal
} from '../../bots/goals/bot-goal-actions'
import { BotProposalMoreMenu, type ProposalTaker } from '../../bots/goals/BotProposalMoreMenu'
import { useBotGoals } from '../../bots/goals/use-bot-goals'
import { formatBotItemSnoozeTime } from '../../bots/items/bot-item-snooze-time'

// Choosing it in the menu takes the answers away, and focus with them.
const focusOnMount = (node: HTMLElement | null): void => node?.focus({ preventScroll: true })

export function NativeChatGoalRollupAnswers({
  bot,
  proposal,
  rollupId,
  covers,
  takers,
  unsure,
  now
}: {
  bot: Bot
  proposal: GoalProposalView
  /** The briefing these are on. */
  rollupId: string
  /** The others the row names, which its answer goes to as well. */
  covers: readonly string[]
  takers: readonly ProposalTaker[]
  /** How these stand can't be told now, so none is answered. */
  unsure: boolean
  now: number
}): React.JSX.Element {
  const t = useTranslate()
  const [sending, setSending] = useState(false)
  const [confirming, setConfirming] = useState(false)
  // Set at once, where `sending` waits for a render: a second press in between sends nothing.
  const inFlight = useRef(false)
  const more = useRef<HTMLButtonElement>(null)
  const { goals } = useBotGoals(bot)
  const autonomy = goals?.goals.find(({ id }) => id === proposal.goalId)?.autonomy ?? null
  const snoozeUntil = proposalSnoozeUntil(now)
  const disabled = sending || unsure
  const send = (work: () => Promise<boolean>, settles: boolean): void => {
    if (inFlight.current || unsure) {
      return
    }
    inFlight.current = true
    setSending(true)
    void work().then((sent) => {
      // Once answered, the host's own change replaces these buttons.
      if (!sent || !settles) {
        inFlight.current = false
        setSending(false)
      }
    })
  }
  const answer = (response: GoalProposalResponse, allowDrafts = false): void =>
    send(
      () => respondToProposal(bot, proposal.id, response, { allowDrafts, covers, rollupId }),
      true
    )
  const backToAnswers = (): void => {
    // The menu it was chosen in is drawn again first, so focus has somewhere to return to.
    flushSync(() => setConfirming(false))
    more.current?.focus({ preventScroll: true })
  }
  if (confirming) {
    const question = t(
      'bots.goals.draftsConfirm',
      'Start this one, and let this goal prepare drafts in a separate worktree from now on?'
    )
    return (
      <div
        ref={focusOnMount}
        role="group"
        aria-label={question}
        tabIndex={-1}
        className="mt-1 flex flex-col gap-1.5 outline-none"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            event.stopPropagation()
            backToAnswers()
          }
        }}
      >
        <p className="text-xs leading-[max(18px,1.5em)]">{question}</p>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            size="xs-answer"
            disabled={disabled}
            onClick={() => answer('auto_draft_next', true)}
          >
            {t('bots.goals.draftsAllow', 'Go ahead and allow drafts')}
          </Button>
          <Button variant="ghost-muted" size="xs-answer" onClick={backToAnswers}>
            {t('bots.goals.back', 'Back')}
          </Button>
        </div>
      </div>
    )
  }
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-0.5 gap-y-1">
      <Button
        size="xs-answer"
        className="mr-1"
        disabled={disabled}
        onClick={() => answer('accept')}
      >
        {t('bots.goals.goAhead', 'Go ahead')}
      </Button>
      <Button
        variant="ghost-muted"
        size="xs-answer"
        disabled={disabled}
        onClick={() => answer('not_now')}
      >
        {t('bots.goals.notNow', 'Not now')}
      </Button>
      {snoozeUntil !== undefined &&
      canSnoozeProposal(proposal) &&
      proposalSnoozedUntil(proposal, now) === null ? (
        <Button
          variant="ghost-muted"
          size="xs-answer"
          disabled={disabled}
          title={t('bots.goals.snoozeUntil', 'Snooze until {{when}}', {
            when: formatBotItemSnoozeTime(snoozeUntil, now)
          })}
          onClick={() => send(() => snoozeProposal(bot, proposal, { covers, rollupId }), false)}
        >
          {t('bots.items.snooze.menu', 'Snooze')}
        </Button>
      ) : null}
      <BotProposalMoreMenu
        ref={more}
        disabled={disabled}
        takers={takers}
        onDraftNextTime={() =>
          autonomy === null || autonomy === 'observe'
            ? setConfirming(true)
            : answer('auto_draft_next')
        }
        onLessLikeThis={() => answer('less_like_this')}
      />
    </div>
  )
}
